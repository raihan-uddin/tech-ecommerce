#!/usr/bin/env bash
# Encrypted Postgres backup to R2 for ONE installation (environments.md §5).
#
#   infra/scripts/backup.sh <env-dir> [nightly|predeploy-<version>|manual]
#
# - pg_dump -Fc of every app database (medusa, payload), encrypted with age to the owner's
#   public key, uploaded to R2 with a write-only token: <project>/db/<kind>/<timestamp>/...
# - The env file is backed up separately (also age-encrypted): <project>/env/<timestamp>.env.age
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
mkdir -p "$WORK/db" "$WORK/env"

PG=$(docker ps -qf "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
  -f "label=com.docker.compose.service=postgres")
[ -n "$PG" ] || die "postgres of $COMPOSE_PROJECT_NAME is not running"
for db in medusa payload; do
  # The dump streams straight into age, so plaintext never touches the disk.
  docker exec -i "$PG" pg_dump -U postgres -Fc "$db" \
    | age -r "$BACKUP_AGE_RECIPIENT" > "$WORK/db/$db.dump.age"
  [ -s "$WORK/db/$db.dump.age" ] || die "empty dump for $db"
done
age -r "$BACKUP_AGE_RECIPIENT" < "$ENV_FILE" > "$WORK/env/$STAMP.env.age"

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

echo "$(date -u +%FT%TZ) ✔ backup $COMPOSE_PROJECT_NAME/db/$KIND/$STAMP"
if [ -n "${HEARTBEAT_URL:-}" ]; then curl -fsS -m 10 --retry 3 "$HEARTBEAT_URL" >/dev/null || true; fi
