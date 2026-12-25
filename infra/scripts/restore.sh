#!/usr/bin/env bash
# Restore one database from an encrypted backup file (restore drill #28, or DB rollback).
#
#   infra/scripts/restore.sh <env-dir> <db: medusa|payload> <file.dump.age> <age-identity-file>
#
# Download the file from R2 first (read-only token, done by a person, not by the server's
# write-only backup token). The age identity (private key) is held by the owner; never store
# it on the server. Stop the apps first (docs/runbooks/restore.md).
#
# The backup goes into a NEW database beside the live one. Only when it is complete and checked do
# the two change names, in one transaction. Until then the live database is not touched, however
# this script ends; after it the old data stays under a dated name until somebody deletes it.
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

LOG="$ENV_DIR/deploy.log"
# Also to the file: after a lost connection nobody sees the screen.
say() { echo "$*" || true; echo "$(date -u +%FT%TZ) restore: $*" >> "$LOG" || true; }
fail() { say "✖ $1"; exit 1; }

exec 9> "$ENV_DIR/deploy.lock"
flock -n 9 || { echo "✖ a deploy or a restore of $ENV_DIR is still running. Nothing was changed" >&2; exit 1; }

PG=$(docker ps -qf "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
  -f "label=com.docker.compose.service=postgres")
[ -n "$PG" ] || { echo "✖ postgres of $COMPOSE_PROJECT_NAME is not running" >&2; exit 1; }

# Every answer that counts is read from the database or as a word on the output, never from an exit
# code alone: `docker exec` ends with 0 when Ctrl+C interrupts it, and the program inside goes on.
sql() { # <database> <sql>
  docker exec -e PGAPPNAME=restore.sh -e PGOPTIONS="-c search_path=pg_catalog" "$PG" psql -U postgres -d "$1" -v ON_ERROR_STOP=1 -AtqX -c "$2"
}
# The commands this script prints are for later: a release gives Postgres a new container.
LATER="docker exec \"\$(docker ps -qf label=com.docker.compose.project=$COMPOSE_PROJECT_NAME -f label=com.docker.compose.service=postgres)\" psql -U postgres"
oid_of() { sql postgres "select oid from pg_database where datname = '$1'"; }

# What writes to this database. Orders placed during the restore would be lost.
apps_running() {
  local writers='medusa-server|medusa-worker'
  [ "$DB" = medusa ] || writers='storefront-cms'
  docker ps -f "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
    --format '{{.Label "com.docker.compose.service"}}' | grep -xE "$writers" | sort -u | paste -sd ' ' - || true
}
stopped_first() {
  local apps
  apps=$(apps_running)
  [ -z "$apps" ] || fail "still running: $apps. Stop the apps first (docs/runbooks/restore.md, step 3)"
}
stopped_first

STAMP=$(date -u +%Y%m%dt%H%M%S)
NEW="${DB}_restore_$STAMP"
OLD="${DB}_before_$STAMP"
OLD_OID=$(oid_of "$DB")
[[ $OLD_OID =~ ^[0-9]+$ ]] || { echo "✖ there is no database '$DB' in $COMPOSE_PROJECT_NAME" >&2; exit 1; }

# What earlier restores left: named, never deleted by itself.
while IFS='|' read -r name size; do
  [ -z "$name" ] || echo "⚠ left by an earlier restore: '$name' ($size). It holds customer data. If nobody needs it: $LATER -c 'DROP DATABASE \"$name\"'"
done <<< "$(sql postgres "select datname, pg_size_pretty(pg_database_size(oid)) from pg_database where datname ~ '^(medusa|payload)_(before|restore)_' order by datname")"

echo "This REPLACES database '$DB' of '$COMPOSE_PROJECT_NAME' with $FILE."
echo "The data of now stays beside it, as '$OLD'."
read -r -p "Type the project name ($COMPOSE_PROJECT_NAME) to continue: " answer
[ "$answer" = "$COMPOSE_PROJECT_NAME" ] || { echo "Cancelled."; exit 1; }

# none = no audit log in it; ok = the app's role cannot change or drop it (#669); open = it can.
audit_state() { # <database>
  sql "$1" "select case when to_regclass('public.audit_entry') is null then 'none'
    when (select not pg_has_role('$APP_ROLE', c.relowner, 'MEMBER') from pg_class c where c.oid = to_regclass('public.audit_entry'))
     and (select not pg_has_role('$APP_ROLE', d.datdba, 'MEMBER') from pg_database d where d.datname = current_database())
     and (select count(*) from pg_event_trigger where evtname in ('technova_audit_no_drop', 'technova_no_schema_ddl') and evtenabled = 'O') = 2
    then 'ok' else 'open' end"
}

# On any exit: say which data the shop has now, by asking the database, and what to do next.
DONE=false
NEW_OID=none
on_exit() {
  local now next
  trap '' INT TERM HUP PIPE
  set +e
  if [ "$DONE" != true ]; then
    # What was interrupted may still run in the container: end it before looking at the names.
    sleep 1
    sql postgres "select count(pg_terminate_backend(pid, 10000)) from pg_stat_activity where application_name in ('restore.sh', 'pg_restore') and pid <> pg_backend_pid()" > /dev/null
  fi
  docker exec "$PG" rm -f /tmp/restore.dump /tmp/restore.toc
  now=$(oid_of "$DB")
  next="Next: delete the key and the backup file from this server, then start the shop: $(cd "$(dirname "$0")" && pwd)/deploy.sh $ENV_DIR $(cat "$ENV_DIR/current-release" 2> /dev/null || echo '<version>')"
  if [ "$now" = "$OLD_OID" ]; then
    sql postgres "drop database if exists \"$NEW\" with (force)" > /dev/null
    say "✖ NOT restored: '$DB' was not touched and has the data from before. Read the lines above. $next"
  elif [ "$now" = "$NEW_OID" ]; then
    [ "$DONE" = true ] || say "⚠ stopped after the data was replaced: '$DB' has the data of the backup, but the last steps are missing. The next deploy does them"
    say "✔ restored $DB from $FILE"
    say "  $next"
    say "  The data from before is in the database '$OLD'. Wrong backup? With the apps stopped, this puts it back: $LATER -c 'ALTER DATABASE \"$DB\" RENAME TO \"$NEW\"; ALTER DATABASE \"$OLD\" RENAME TO \"$DB\"; ALTER DATABASE \"$DB\" ALLOW_CONNECTIONS true'"
    say "  It holds customer data, also of customers who are erased later. Delete it when all is checked, after a few days at the latest: $LATER -c 'DROP DATABASE \"$OLD\"'"
  else
    say "⚠⚠⚠ Postgres does not say which data '$DB' has. Do not start the shop. Look: $LATER -l   ('$DB' = live, '$OLD' = the data from before, '$NEW' = an unfinished copy)"
    exit 1
  fi
  if [ "$DB" = medusa ]; then
    case "$(audit_state "$DB")" in
      ok) say "✔ the audit log is protected from the app's role" ;;
      none) ;;
      *) say "⚠⚠⚠ the audit log is NOT protected. The next deploy protects it; if that fails: docs/runbooks/audit-db-role.md" ;;
    esac
  fi
  [ "$DONE" = true ] || exit 1
}
if [ "$DB" = medusa ]; then APP_ROLE=$(db_app_role); fi
trap on_exit EXIT
trap 'exit 130' INT TERM HUP

# Room for a second database beside the live one, the decrypted file, and what Postgres writes on
# the way. A dump is packed about 1 to 16.
need=$(($(sql postgres "select pg_database_size('$DB') / 1048576") * 2 + $(stat -c %s "$FILE") * 20 / 1048576 + 1024))
free=$(docker exec "$PG" sh -c 'df -Pm "$PGDATA"' | awk 'NR == 2 { print $4 }')
[ "${free:-0}" -ge "$need" ] || fail "not enough free disk: ${free:-0} MB, $need MB needed"

# The dump is read twice (its table of contents, then the data), so it is decrypted into a file
# inside the Postgres container (pg_restore needs to seek in it), removed on exit.
set +e
age -d -i "$IDENTITY" "$FILE" | docker exec -i "$PG" sh -c 'umask 077 && rm -f /tmp/restore.dump /tmp/restore.toc && cat > /tmp/restore.dump'
ended=("${PIPESTATUS[@]}")
set -e
[ "${ended[1]}" = 0 ] || fail "the decrypted backup could not be written in the Postgres container (the reason is above: a full disk?)"
[ "${ended[0]}" = 0 ] || fail "the backup could not be decrypted: wrong key, or a damaged file"
# Leave out what only a superuser may create (the audit log's drop guard, #669): pg_restore runs
# as the app role. audit-owner.sql creates it afterwards.
docker exec "$PG" sh -c "umask 077 && pg_restore -l /tmp/restore.dump \
  | grep -v -e ' EVENT TRIGGER ' -e ' technova_guard ' > /tmp/restore.toc" || fail "this file is not a backup that this Postgres can read"
names=$(docker exec "$PG" awk '$4 == "TABLE" && $5 != "DATA" { print $5 "." $6 }' /tmp/restore.toc)
[ -n "$names" ] || fail "there are no tables in this backup"
tables=$(wc -l <<< "$names")
# The right application's backup? Each has its own table of migrations.
if [ "$DB" = medusa ]; then own=mikro_orm_migrations other=payload_migrations; else own=payload_migrations other=mikro_orm_migrations; fi
! grep -qx "public.$other" <<< "$names" || fail "this is a backup of the other database ($([ "$DB" = medusa ] && echo payload || echo medusa)), not of '$DB'"
if ! grep -qx "public.$own" <<< "$names"; then
  [ "$(sql "$DB" "select to_regclass('public.$own') is null")" = t ] \
    || fail "this backup has no table '$own', and the live '$DB' has one: it is not a backup of this shop's '$DB'"
fi

say "restoring $FILE into the new database $NEW ($tables tables)"
sql postgres "create database \"$NEW\" owner \"$DB\"" > /dev/null
sql postgres "revoke all on database \"$NEW\" from public" > /dev/null
NEW_OID=$(oid_of "$NEW")
[[ $NEW_OID =~ ^[0-9]+$ ]] || fail "the new database was not made"
# --no-owner keeps the app role; --no-privileges: the app role owns what it restores (the audit
# grants are set below). synchronous_commit=off: much faster, and safe
# here: the change of names below is what counts.
word=$(docker exec -e PGOPTIONS="-c synchronous_commit=off" "$PG" sh -c 'pg_restore -U postgres -d "$1" --no-owner \
  --no-privileges --role "$2" --exit-on-error -L /tmp/restore.toc /tmp/restore.dump && echo complete' sh "$NEW" "$DB") || true
[ "$word" = complete ] || fail "the backup could not be restored completely"
found=$(sql "$NEW" "select count(*) from pg_tables where schemaname not in ('pg_catalog', 'information_schema')")
[ "$found" = "$tables" ] || fail "the new database has ${found:-no} tables, the backup has $tables"
sql "$NEW" "analyze" > /dev/null
newest() { # <database>: its newest migration
  local at=executed_at
  [ "$DB" = medusa ] || at=created_at
  [ "$(sql "$1" "select to_regclass('public.$own') is not null")" = t ] || { echo none; return; }
  sql "$1" "select coalesce((select name from public.$own order by $at desc, id desc limit 1), 'none')"
}
say "  newest migration: $(newest "$NEW") (the live database: $(newest "$DB")). Do they differ? Then the version to start must fit the backup"

if [ "$DB" = medusa ]; then
  # On the new database, before it is live: the live audit log never loses its protection. A
  # superuser's psql with search_path=pg_catalog: nothing the app role created can stand in for a built-in.
  docker exec -i -e PGOPTIONS="-c technova.audit_app_role=$APP_ROLE -c search_path=pg_catalog" \
    "$PG" psql -U postgres -d "$NEW" -v ON_ERROR_STOP=1 --single-transaction -q -f - < "$SQL_DIR/audit-owner.sql" || true
  # A backup from before a later audit migration cannot be protected yet: the deploy migrates it first.
  [ "$(audit_state "$NEW")" != open ] || say "  ⚠ the audit log of this backup cannot be protected yet; the deploy that follows does it"
fi

stopped_first
say "changing the names: '$DB' becomes '$OLD', the restored data becomes '$DB'"
for _ in 1 2 3 4 5; do
  # One transaction, and its commit waits until everything before it is on the disk, the restored
  # data too. Whoever is still connected (a report, a psql) is disconnected first.
  why=$(sql postgres "select count(pg_terminate_backend(pid)) from pg_stat_activity where datname in ('$DB', '$NEW');
    alter database \"$DB\" rename to \"$OLD\";
    alter database \"$NEW\" rename to \"$DB\";
    alter database \"$OLD\" allow_connections false" 2>&1 > /dev/null) || true
  [ "$(oid_of "$DB")" != "$NEW_OID" ] || break
  sleep 1
done
[ "$(oid_of "$DB")" = "$NEW_OID" ] || fail "the names could not be changed. Postgres says: ${why:-nothing}"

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

DONE=true
