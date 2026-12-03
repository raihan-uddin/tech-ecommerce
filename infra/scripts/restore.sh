#!/usr/bin/env bash
# Restore one database from an encrypted backup file (restore drill #28, or DB rollback).
#
#   infra/scripts/restore.sh <env-dir> <db: medusa|payload> <file.dump.age> <age-identity-file>
#
# Download the file from R2 first (read-only token, done by a person, not by the server's
# write-only backup token). The age identity (private key) is held by the owner; never store
# it on the server. This REPLACES the database contents, so it asks for confirmation.
# Stop the apps first: docker compose -p <project> ... stop medusa-server medusa-worker storefront
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ $# -eq 4 ] || { echo "usage: $0 <env-dir> <medusa|payload> <file.dump.age> <age-identity-file>" >&2; exit 2; }
ENV_DIR=$(cd "$1" && pwd)
DB=$2
FILE=$3
IDENTITY=$4
case "$DB" in medusa | payload) ;; *) echo "✖ db must be medusa or payload" >&2; exit 2 ;; esac
load_env "$ENV_DIR/.env"
: "${COMPOSE_PROJECT_NAME:?}"

PG=$(docker ps -qf "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
  -f "label=com.docker.compose.service=postgres")
[ -n "$PG" ] || { echo "✖ postgres of $COMPOSE_PROJECT_NAME is not running" >&2; exit 1; }

echo "This REPLACES database '$DB' of '$COMPOSE_PROJECT_NAME' with $FILE."
read -r -p "Type the project name ($COMPOSE_PROJECT_NAME) to continue: " answer
[ "$answer" = "$COMPOSE_PROJECT_NAME" ] || { echo "Cancelled."; exit 1; }

# --clean --if-exists drops objects before recreating them; --no-owner keeps the app role.
age -d -i "$IDENTITY" "$FILE" \
  | docker exec -i "$PG" pg_restore -U postgres -d "$DB" --clean --if-exists --no-owner --role "$DB" --exit-on-error
echo "✔ restored $DB from $FILE. Start the apps again and run the smoke test."
