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
# shellcheck source=cms-shop.sh
. "$(dirname "$0")/cms-shop.sh"

[ $# -eq 4 ] || { echo "usage: $0 <env-dir> <medusa|payload> <file.dump.age> <age-identity-file>" >&2; exit 2; }
ENV_DIR=$(cd "$1" && pwd)
DB=$2
FILE=$3
IDENTITY=$4
case "$DB" in medusa | payload) ;; *) echo "✖ db must be medusa or payload" >&2; exit 2 ;; esac
load_env "$ENV_DIR/.env"
: "${COMPOSE_PROJECT_NAME:?}"
SQL_DIR="$(cd "$(dirname "$0")/../postgres" && pwd)"

PG=$(docker ps -qf "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
  -f "label=com.docker.compose.service=postgres")
[ -n "$PG" ] || { echo "✖ postgres of $COMPOSE_PROJECT_NAME is not running" >&2; exit 1; }

echo "This REPLACES database '$DB' of '$COMPOSE_PROJECT_NAME' with $FILE."
read -r -p "Type the project name ($COMPOSE_PROJECT_NAME) to continue: " answer
[ "$answer" = "$COMPOSE_PROJECT_NAME" ] || { echo "Cancelled."; exit 1; }

# Superuser psql on the Medusa database, with the app role's name for the audit-owner scripts and
# search_path=pg_catalog (nothing the app role created can stand in for a built-in).
audit_sql() { # <file>
  docker exec -i -e PGOPTIONS="-c technova.audit_app_role=$APP_ROLE -c search_path=pg_catalog" \
    "$PG" psql -U postgres -d medusa -v ON_ERROR_STOP=1 --single-transaction -q -f - < "$1"
}

# On any exit: remove the decrypted dump from the container, and once the audit log was released
# (below), protect it again, whether the restore worked or not (#669 review L2).
RELEASED=false
on_exit() {
  docker exec "$PG" rm -f /tmp/restore.dump /tmp/restore.toc || true
  if [ "$RELEASED" = true ]; then
    if audit_sql "$SQL_DIR/audit-owner.sql"; then
      echo "✔ audit log owned by audit_owner again (the app role: INSERT and SELECT only)."
    else
      echo "⚠⚠⚠ the audit log is NOT protected: run audit-owner.sql by hand (docs/runbooks/audit-db-role.md)." >&2
    fi
  fi
}
trap on_exit EXIT

stop() { echo "✖ $1. Nothing was changed: '$DB' still has its data." >&2; exit 1; }

# The dump is read more than once, so it is decrypted into a file inside the Postgres container
# (pg_restore needs to seek in it), removed on exit.
age -d -i "$IDENTITY" "$FILE" | docker exec -i "$PG" sh -c 'umask 077 && cat > /tmp/restore.dump' \
  || stop "the backup could not be decrypted (wrong key, or a damaged file)"

# Can this backup be restored here? Everything we can know is checked before anything is replaced.
docker exec "$PG" pg_restore -f /dev/null /tmp/restore.dump || stop "the backup cannot be read to its end"
from=$(docker exec "$PG" pg_restore -l /tmp/restore.dump | sed -nE 's/^; +Dumped from database version: ([0-9]+).*/\1/p')
here=$(docker exec "$PG" psql -U postgres -d "$DB" -AtXc "select current_setting('server_version_num')::int / 10000") || here=""
[ -n "$from" ] && [ -n "$here" ] || stop "could not read the Postgres version of the backup or of the shop"
[ "$from" -le "$here" ] || stop "the backup is from Postgres $from, and this shop runs Postgres $here, which is older"
# pg_restore replaces the backup's extensions as the role $DB, and only their owner may drop them.
extensions=$(docker exec "$PG" pg_restore -l /tmp/restore.dump | sed -nE 's/^[0-9]+; 3079 [0-9]+ EXTENSION - ([a-z0-9_-]+) .*/\1/p' | paste -sd, -)
foreign=$(docker exec "$PG" psql -U postgres -d "$DB" -v ON_ERROR_STOP=1 -AtXc "select string_agg(extname, ', ' order by extname)
  from pg_extension where extname = any(string_to_array('$extensions', ',')) and not pg_has_role('$DB', extowner, 'USAGE')") \
  || stop "could not read who owns the extensions"
[ -z "$foreign" ] || stop "the role $DB does not own these extensions, so it could not replace them: $foreign"

if [ "$DB" = medusa ]; then
  APP_ROLE=$(db_app_role)
  # The audit log belongs to audit_owner (#669): give it back to the app role so pg_restore
  # --clean (run as the app role) can drop and recreate it; protected again on exit.
  RELEASED=true
  audit_sql "$SQL_DIR/audit-owner-release.sql"
fi

# Leave out what only a superuser may create (the audit log's drop guard, #669): pg_restore runs
# as the app role. audit-owner.sql recreates it afterwards.
docker exec "$PG" sh -c "umask 077 && pg_restore -l /tmp/restore.dump \
  | grep -v -e ' EVENT TRIGGER ' -e ' technova_guard ' > /tmp/restore.toc"

# --single-transaction: all of it or nothing. If anything fails, the old data is still there.
# --clean --if-exists drops objects before recreating them; --no-owner keeps the app role;
# --no-privileges: the app role owns what it restores (the audit grants are set again below).
docker exec "$PG" pg_restore -U postgres -d "$DB" --clean --if-exists --no-owner \
  --no-privileges --role "$DB" --single-transaction --exit-on-error -L /tmp/restore.toc /tmp/restore.dump \
  || stop "the restore failed and was undone"

# The restore leaves out every right: until this ran, the shop's read-only role (issue 586) can read
# nothing.
if [ "$DB" = payload ] && cms_on; then
  if cms_shop_sql "$SQL_DIR/payload-shop.sql" | docker exec -i -e PGOPTIONS="$CMS_SHOP_PGOPTIONS" \
    "$PG" psql -U postgres -d payload -v ON_ERROR_STOP=1 --single-transaction -q -f -; then
    echo "✔ the shop's read-only role in the CMS database is set up again."
  else
    echo "⚠⚠⚠ the shop CANNOT read the CMS: its database role was not set up. The next deploy tries it again (docs/runbooks/restore.md)." >&2
  fi
fi

echo "✔ restored $DB from $FILE. Start the apps again and run the smoke test."
