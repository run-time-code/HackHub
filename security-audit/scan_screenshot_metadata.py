#!/usr/bin/env python3
"""Generate a reproducible PNG metadata and screenshot-hash inventory."""

import hashlib
import json
import struct
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).parent
SCREENSHOTS = ROOT / "screenshots"
INDEX = SCREENSHOTS / "index.json"
OUTPUT = SCREENSHOTS / "privacy-review.json"
METADATA_CHUNKS = {b"eXIf", b"tEXt", b"zTXt", b"iTXt", b"tIME"}


def inspect_png(path):
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"{path.name} is not a PNG file")

    offset = 8
    dimensions = None
    metadata_chunks = []
    while offset + 12 <= len(data):
        length = struct.unpack(">I", data[offset:offset + 4])[0]
        chunk_type = data[offset + 4:offset + 8]
        end = offset + 12 + length
        if end > len(data):
            raise ValueError(f"{path.name} contains a truncated PNG chunk")
        if chunk_type == b"IHDR":
            dimensions = struct.unpack(">II", data[offset + 8:offset + 16])
        if chunk_type in METADATA_CHUNKS:
            metadata_chunks.append(chunk_type.decode("ascii"))
        offset = end
        if chunk_type == b"IEND":
            break
    else:
        raise ValueError(f"{path.name} is missing the PNG IEND chunk")

    if dimensions is None:
        raise ValueError(f"{path.name} is missing the PNG IHDR chunk")
    return {
        "file": path.name,
        "sha256": hashlib.sha256(data).hexdigest(),
        "width": dimensions[0],
        "height": dimensions[1],
        "metadataChunks": metadata_chunks,
    }


def main():
    index = json.loads(INDEX.read_text(encoding="utf-8"))
    filenames = [item["file"] for item in index]
    for filename in filenames:
        relative = Path(filename)
        if relative.is_absolute() or len(relative.parts) != 1 or relative.suffix.lower() != ".png":
            raise ValueError(f"Invalid screenshot path in index: {filename}")

    actual_pngs = {path.name for path in SCREENSHOTS.glob("*.png")}
    if set(filenames) != actual_pngs:
        raise ValueError("Screenshot index does not match the PNG files in its directory")

    files = [inspect_png(SCREENSHOTS / filename) for filename in filenames]
    seed = json.loads((ROOT / "evidence" / "seed.json").read_text(encoding="utf-8"))
    fixture_domains = sorted({
        user["email"].rsplit("@", 1)[1].lower()
        for user in seed.get("users", {}).values()
        if isinstance(user.get("email"), str) and "@" in user["email"]
    })
    report = {
        "scanner": "security-audit/scan_screenshot_metadata.py",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "pngCount": len(files),
        "allPngsValid": True,
        "pngMetadataClean": all(not item["metadataChunks"] for item in files),
        "absolutePathsInIndex": [],
        "syntheticFixtureDomains": fixture_domains,
        "visualContentReview": "required; this scanner checks PNG metadata, not visible text",
        "screenshots": files,
    }
    OUTPUT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "output": str(OUTPUT.relative_to(ROOT.parent)),
        "pngCount": len(files),
        "pngMetadataClean": report["pngMetadataClean"],
        "absolutePathsInIndex": 0,
    }))
    if not report["pngMetadataClean"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
