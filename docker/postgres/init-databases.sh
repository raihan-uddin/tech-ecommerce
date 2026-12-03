#!/usr/bin/env bash
# Runs once, on the first start of an empty postgres volume.
# Creates every database named in POSTGRES_EXTRA_DBS (comma-separated), owned by POSTGRES_USER.
set -euo pipefail
IFS=',' read -ra dbs <<< "${POSTGRES_EXTRA_DBS:-}"
for db in "${dbs[@]}"; do
  db="$(echo "$db" | tr -d ' ')"
  [ -n "$db" ] || continue
  echo "Creating database $db"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -c "CREATE DATABASE \"$db\" OWNER \"$POSTGRES_USER\";"
done
