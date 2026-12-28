// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

describe("DOM and stored-text XSS safety", () => {
  it("renders stored HTML-like payloads as inert text", () => {
    const payload = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';
    const markup = renderToStaticMarkup(
      React.createElement("p", null, payload),
    );

    expect(markup).not.toContain("<img");
    expect(markup).not.toContain("<script");
    expect(markup).toContain("&lt;img");
  });

  it("has no dangerous HTML sinks in application source", () => {
    const sourceRoot = path.resolve(".", "src");
    const offenders = [];
    const sinkPattern =
      /dangerouslySetInnerHTML|innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML|document\.write\s*\(|eval\s*\(/i;

    function scan(directory) {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          scan(entryPath);
        } else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
          if (/\.test\.(js|jsx|ts|tsx)$/.test(entry.name)) continue;
          const source = fs.readFileSync(entryPath, "utf8");
          if (sinkPattern.test(source)) offenders.push(path.relative(sourceRoot, entryPath));
        }
      }
    }

    scan(sourceRoot);
    expect(offenders).toEqual([]);
  });
});
