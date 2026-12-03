#!/usr/bin/env bash
# Runs once, on the first start of an empty postgres volume (production/staging).
# One database and one login role per app, so Medusa and Payload cannot read each other's data.
set -euo pipefail
for app in medusa payload; do
  var="${app^^}_DB_PASSWORD"
  password="${!var:?$var is not set}"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -v app="$app" -v password="$password" <<'SQL'
CREATE ROLE :"app" LOGIN PASSWORD :'password';
CREATE DATABASE :"app" OWNER :"app";
REVOKE ALL ON DATABASE :"app" FROM PUBLIC;
SQL
done
