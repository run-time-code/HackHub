#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

: "${MONGODB_URI:?Set MONGODB_URI to the source database}"
: "${RESTORE_MONGODB_URI:?Set RESTORE_MONGODB_URI to an isolated restore database}"
: "${MONGO_PRODUCTION_URI:?Set MONGO_PRODUCTION_URI to the production endpoint for safety checks}"
: "${RESTORE_ENDPOINT_ALLOWLIST:?Set RESTORE_ENDPOINT_ALLOWLIST to an approved non-production endpoint}"
: "${RESTORE_TARGET_CONFIRMATION:?Set RESTORE_TARGET_CONFIRMATION=isolated-non-production}"

for command in node mongodump mongorestore mongosh sha256sum; do
  command -v "$command" >/dev/null || { echo "Missing required command: $command" >&2; exit 1; }
done

node "$script_dir/backup-restore-verification.js" validate

uri_endpoint() {
  local uri="$1"
  local scheme="${uri%%://*}"
  local rest="${uri#*://}"
  local authority="${rest%%/*}"
  local endpoint="${authority##*@}"
  endpoint="${endpoint%%\?*}"
  printf '%s://%s' "$scheme" "$endpoint"
}

backup_dir="${BACKUP_DIR:-/tmp/hackhub-backups}"
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"
archive="$backup_dir/hackhub-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
source_db="$(mongosh "$MONGODB_URI" --quiet --eval 'db.getName()')"
restore_db="$(mongosh "$RESTORE_MONGODB_URI" --quiet --eval 'db.getName()')"

# mongorestore treats a database path in --uri as an implicit --db, and
# --db + --nsFrom/--nsTo filters every collection out: the restore then
# "succeeds" while writing 0 documents. --nsTo already renames the target,
# so hand mongorestore a host-only URI.
host_uri() {
    local uri="$1"
    local scheme="${uri%%://*}"
    local rest="${uri#*://}"
    local authority="${rest%%/*}"
    if [[ "$rest" == "$authority" ]]; then
        printf '%s' "$uri"
        return
    fi
    local after="${rest#*/}"
    if [[ "$after" == *"?"* ]]; then
        printf '%s://%s/?%s' "$scheme" "$authority" "${after#*\?}"
    else
        printf '%s://%s' "$scheme" "$authority"
    fi
}
if [[ "$source_db" == "$restore_db" ]]; then
  echo "Refusing restore: use a distinct restore database name." >&2
  exit 1
fi

inventory() {
  mongosh "$1" --quiet --eval '
    const names = db.getCollectionNames().filter((name) => !name.startsWith("system.")).sort();
    const counts = names.map((name) => [name, db.getCollection(name).countDocuments()]);
    print(JSON.stringify(counts));
  '
}

export_records() {
  mongosh "$1" --quiet --eval '
    const names = db.getCollectionNames().filter((name) => !name.startsWith("system.")).sort();
    for (const name of names) {
      print(JSON.stringify({ kind: "collection", name }));
      db.getCollection(name).find({}).sort({ _id: 1 }).forEach((document) => {
        print(JSON.stringify({
          kind: "document",
          name,
          document: JSON.parse(EJSON.stringify(document, { relaxed: false }))
        }));
      });
    }
  '
}

before="$(inventory "$MONGODB_URI")"
mongodump --uri="$MONGODB_URI" --archive="$archive" --gzip
chmod 600 "$archive"
archive_sha="$(sha256sum "$archive" | awk '{print $1}')"
mongorestore --uri="$(host_uri "$RESTORE_MONGODB_URI")" --archive="$archive" --gzip --drop \
  --nsFrom="${source_db}.*" --nsTo="${restore_db}.*"
after="$(inventory "$RESTORE_MONGODB_URI")"

if [[ "$before" != "$after" ]]; then
  echo "Restore verification failed: collection inventories differ from the source." >&2
  echo "Source:  $before" >&2
  echo "Restore: $after" >&2
  exit 1
fi

verification_dir="$(mktemp -d "$backup_dir/.restore-verify.XXXXXX")"
chmod 700 "$verification_dir"
trap 'rm -rf -- "$verification_dir"' EXIT
export_records "$MONGODB_URI" > "$verification_dir/source.ndjson"
export_records "$RESTORE_MONGODB_URI" > "$verification_dir/restore.ndjson"
chmod 600 "$verification_dir/source.ndjson" "$verification_dir/restore.ndjson"

if verification_output="$(node "$script_dir/backup-restore-verification.js" compare \
  "$verification_dir/source.ndjson" "$verification_dir/restore.ndjson")"; then
  :
else
  printf '%s\n' "$verification_output" >&2
  echo "Restore verification failed: deterministic document checksums differ." >&2
  exit 1
fi

evidence_dir="$backup_dir/evidence"
mkdir -p "$evidence_dir"
chmod 700 "$evidence_dir"
evidence="$evidence_dir/$(basename "$archive" .archive.gz)-manifest.txt"
printf 'completed_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$evidence"
printf 'source_endpoint=%s\n' "$(uri_endpoint "$MONGODB_URI")" >> "$evidence"
printf 'restore_endpoint=%s\n' "$(uri_endpoint "$RESTORE_MONGODB_URI")" >> "$evidence"
printf 'source_database=%s\n' "$source_db" >> "$evidence"
printf 'restore_database=%s\n' "$restore_db" >> "$evidence"
printf 'archive_sha256=%s\n' "$archive_sha" >> "$evidence"
printf 'source_inventory=%s\n' "$before" >> "$evidence"
printf 'restore_inventory=%s\n' "$after" >> "$evidence"
printf '%s\n' "$verification_output" >> "$evidence"
printf 'result=verified\n' >> "$evidence"
chmod 600 "$evidence"

echo "Backup and isolated restore verified"
echo "Archive SHA-256: $archive_sha"
echo "Evidence manifest: $evidence"