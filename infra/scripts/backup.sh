#!/usr/bin/env bash
# Encrypted Postgres backup to R2 for ONE installation (environments.md §5).
#
#   infra/scripts/backup.sh <env-dir> [nightly|predeploy-<version>|manual]
#
# - pg_dump -Fc of every app database (medusa, payload), encrypted with age to the owner's
#   public key, uploaded to R2 with a write-only token: <project>/db/<kind>/<timestamp>/...
# - The env file is backed up separately (also age-encrypted): <project>/env/<timestamp>.env.age
# - New audit_entry rows since the last run (JSON lines, age-encrypted) go to the append-only
#   <project>/audit/<yyyy>/<mm>/ prefix, protected by an R2 bucket lock (#663 review).
# - nightly runs go to db/daily|weekly|monthly; R2 lifecycle rules on those prefixes do the
#   retention (7 days / 28 days / 180 days), because a write-only token cannot delete.
# A backup is only real once a restore has been tested (infra/scripts/restore.sh, #28).
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ $# -ge 1 ] || { echo "usage: $0 <env-dir> [nightly|predeploy-<version>|manual]" >&2; exit 2; }
ENV_DIR=$(cd "$1" && pwd)
KIND=${2:-manual}
ENV_FILE="$ENV_DIR/.env"
load_env "$ENV_FILE"
: "${COMPOSE_PROJECT_NAME:?}" "${BACKUP_AGE_RECIPIENT:?}" "${BACKUP_R2_BUCKET:?}"
: "${BACKUP_R2_ENDPOINT:?}" "${BACKUP_R2_ACCESS_KEY_ID:?}" "${BACKUP_R2_SECRET_ACCESS_KEY:?}"
RCLONE_IMAGE=rclone/rclone:1.75.2@sha256:2687085f718d3c628f7fdfb77c52a1d344332aed543110bb88088f2c70d43eb5

if [ "$KIND" = nightly ]; then
  if [ "$(date +%d)" = 01 ]; then KIND=monthly
  elif [ "$(date +%u)" = 7 ]; then KIND=weekly
  else KIND=daily; fi
fi

umask 077
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
# Ctrl+C or a lost connection ends it here: `docker exec` answers 0 when it is interrupted, and half a
# backup must never be uploaded as a whole one.
trap 'exit 130' INT TERM HUP
mkdir -p "$WORK/db" "$WORK/env"

PG=$(docker ps -qf "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
  -f "label=com.docker.compose.service=postgres")
[ -n "$PG" ] || die "postgres of $COMPOSE_PROJECT_NAME is not running"
# BACKUP_VERIFY=yes (upgrade-postgres.sh): the encrypted files are also locked for a key that exists
# only during this run, opened with it and read to the end. The owner's key opens them as always.
RECIPIENTS=(-r "$BACKUP_AGE_RECIPIENT")
if [ "${BACKUP_VERIFY:-}" = yes ]; then
  age-keygen -o "$WORK/verify.key" 2> /dev/null
  RECIPIENTS+=(-r "$(age-keygen -y "$WORK/verify.key")")
fi
for db in medusa payload; do
  # The dump streams straight into age, so plaintext never touches the disk.
  docker exec -i "$PG" pg_dump -U postgres -Fc "$db" \
    | age "${RECIPIENTS[@]}" > "$WORK/db/$db.dump.age"
  [ -s "$WORK/db/$db.dump.age" ] || die "empty dump for $db"
  if [ "${BACKUP_VERIFY:-}" = yes ]; then
    # As SQL: every table must be in it, to its last row ("\\." ends the rows of a table).
    tables=$(docker exec "$PG" psql -U postgres -d "$db" -Atqc \
      "select count(*) from pg_catalog.pg_class c where c.relkind = 'r' and c.relnamespace not in ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)")
    found=$(age -d -i "$WORK/verify.key" "$WORK/db/$db.dump.age" | docker exec -i "$PG" pg_restore -f - \
      | awk '/^COPY .* FROM stdin;$/ { open = 1 } /^\\\.$/ && open { open = 0; n++ } END { print n + 0 }')
    [ "$found" = "$tables" ] || die "the backup of $db holds $found of $tables tables"
    echo "  ✔ backup of $db opened and read to the end: $found tables"
  fi
done
age -r "$BACKUP_AGE_RECIPIENT" < "$ENV_FILE" > "$WORK/env/$STAMP.env.age"

# Audit log: new audit_entry rows since the last export, as JSON lines, to the append-only
# <project>/audit/ prefix (R2 bucket lock), so a compromised server cannot erase history that
# already left it. The upper bound trails now() by 5 minutes so rows from transactions still
# open at export time are picked up next run. Skipped until the audit table exists.
AUDIT_STATE="$ENV_DIR/audit-export.since"
# search_path=pg_catalog: nothing the app role created can stand in for a built-in (#669 review).
psql_q() { docker exec -i -e PGOPTIONS="-c search_path=pg_catalog" "$PG" psql -U postgres -d medusa -v ON_ERROR_STOP=1 -Atq "$@"; }
mkdir -p "$WORK/audit"
AUDIT_UNTIL=""
if [ "$(psql_q -c "select to_regclass('public.audit_entry') is not null")" = t ]; then
  AUDIT_SINCE=$(cat "$AUDIT_STATE" 2>/dev/null || echo 1970-01-01T00:00:00.000000Z)
  [[ $AUDIT_SINCE =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$ ]] \
    || die "$AUDIT_STATE does not hold a timestamp"
  AUDIT_UNTIL=$(psql_q -c "select to_char((now() - interval '5 minutes') at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')")
  psql_q -c "copy (select row_to_json(a) from public.audit_entry a
                   where a.created_at > '$AUDIT_SINCE'::timestamptz and a.created_at <= '$AUDIT_UNTIL'::timestamptz
                   order by a.created_at, a.id) to stdout" \
    | age -r "$BACKUP_AGE_RECIPIENT" > "$WORK/audit/$STAMP.jsonl.age"
  # The newest link of the hash chain (#669) beside the export, in plain text (a hash and a
  # number, nothing personal), so the chain on the server can be checked against what already
  # left it (docs/runbooks/audit-db-role.md). "none" before the chain migration.
  AUDIT_HEAD=$(psql_q -c "select coalesce((select 'seq=' || a.chain_seq || ' hash=' || a.hash from public.audit_entry a where a.chain_seq is not null order by a.chain_seq desc limit 1), 'none')" 2>/dev/null || echo none)
  echo "$STAMP $AUDIT_HEAD" > "$WORK/audit/$STAMP.head"
  echo "$(date -u +%FT%TZ) audit chain head: $AUDIT_HEAD"
fi

# R2 credentials go to rclone through a mode-600 env file, never on the command line.
RCLONE_ENV="$WORK/rclone.env"
cat > "$RCLONE_ENV" <<EOF
RCLONE_CONFIG_R2_TYPE=s3
RCLONE_CONFIG_R2_PROVIDER=Cloudflare
RCLONE_CONFIG_R2_ENDPOINT=$BACKUP_R2_ENDPOINT
RCLONE_CONFIG_R2_ACCESS_KEY_ID=$BACKUP_R2_ACCESS_KEY_ID
RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=$BACKUP_R2_SECRET_ACCESS_KEY
RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
EOF
chmod 600 "$RCLONE_ENV"

upload() { # <local dir> <remote path>
  docker run --rm --user "$(id -u):$(id -g)" --env-file "$RCLONE_ENV" -v "$1:/data:ro" \
    --security-opt no-new-privileges:true --cap-drop ALL \
    "$RCLONE_IMAGE" copy /data "r2:$BACKUP_R2_BUCKET/$2" --s3-no-head --retries 5
}
upload "$WORK/db" "$COMPOSE_PROJECT_NAME/db/$KIND/$STAMP"
upload "$WORK/env" "$COMPOSE_PROJECT_NAME/env"
if [ -n "$AUDIT_UNTIL" ]; then
  upload "$WORK/audit" "$COMPOSE_PROJECT_NAME/audit/$(date -u +%Y/%m)"
  echo "$AUDIT_UNTIL" > "$AUDIT_STATE" # advance only after a successful upload
fi

echo "$(date -u +%FT%TZ) ✔ backup $COMPOSE_PROJECT_NAME/db/$KIND/$STAMP"
# What backup-freshness.sh checks (#27). Nightly runs only: a pre-deploy or manual backup must not
# hide a nightly job that has stopped.
case "$KIND" in daily | weekly | monthly) echo "$STAMP $KIND" > "$ENV_DIR/backup.last-success" ;; esac
if [ -n "${HEARTBEAT_URL:-}" ]; then curl -fsS -m 10 --retry 3 "$HEARTBEAT_URL" >/dev/null || true; fi
