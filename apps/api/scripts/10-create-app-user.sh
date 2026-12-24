#!/usr/bin/env bash
set -euo pipefail

if [[ ! "${MONGO_APP_PASSWORD:-}" =~ ^[a-f0-9]{64}$ ]]; then
  echo "MONGO_APP_PASSWORD must be a 64-character lowercase hex value." >&2
  exit 1
fi

mongosh --quiet <<EOF
db.getSiblingDB('hackhub').createUser({
  user: 'hackhub_app',
  pwd: '${MONGO_APP_PASSWORD}',
  roles: [{ role: 'readWrite', db: 'hackhub' }],
});
EOF
