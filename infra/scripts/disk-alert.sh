#!/usr/bin/env bash
# Disk watch for ONE installation (#31): emails the owner when a filesystem this installation
# writes to is fuller than ALERT_DISK_PERCENT (default 80), and once more when it is back under.
#
#   infra/scripts/disk-alert.sh <env-dir>        (cron, every 15 minutes; deploy.sh installs it)
#
# Checks the filesystems of /, Docker's data directory (the Postgres, Redis and Meilisearch
# volumes, images and container logs) and the env dir (deploy and cron logs, release files).
# ALERT_DISK_PATHS (comma-separated) replaces that list, e.g. for a separate data disk.
# Quiet while nothing changes: the filesystems over the limit are remembered in
# <env-dir>/disk-alert.state, and an email goes out only when that list changes. Same SMTP
# settings as log-alerts.sh.
#
# It also keeps the cron logs in the env dir (backup.log, log-alerts.log, disk-alert.log and
# backup-freshness.log) to 7 days: once a day each is set aside as <name>.log.<date>, and dated
# copies older than 7 days are deleted. deploy.log is the record of releases and is kept whole.
# keep-logs.sh does the same for the container logs.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ $# -eq 1 ] || { echo "usage: $0 <env-dir>" >&2; exit 2; }
ENV_DIR=$(cd "$1" && pwd)
load_env "$ENV_DIR/.env"
: "${COMPOSE_PROJECT_NAME:?}"
LIMIT=${ALERT_DISK_PERCENT:-80}
[[ $LIMIT =~ ^[0-9]+$ ]] || die "ALERT_DISK_PERCENT must be a whole number"
STATE="$ENV_DIR/disk-alert.state"

today=$(date +%F)
for name in backup log-alerts disk-alert backup-freshness; do
  log="$ENV_DIR/$name.log"
  if [ -s "$log" ] && [ ! -e "$log.$today" ]; then mv "$log" "$log.$today"; fi
  find "$ENV_DIR" -maxdepth 1 -type f -name "$name.log.*" -mtime +7 -delete
done

# At most 5 minutes: a Docker that hangs must not keep the warning below from being sent.
timeout -k 5 300 "$(dirname "$0")/keep-logs.sh" "$ENV_DIR" || echo "$(date -u +%FT%TZ) container logs not saved"

docker_root=$(timeout -k 5 20 docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)
paths=()
IFS=',' read -ra wanted <<< "${ALERT_DISK_PATHS:-/,${docker_root:-/var/lib/docker},$ENV_DIR}"
for p in "${wanted[@]}"; do
  if [ -e "$p" ]; then paths+=("$p"); fi
done
[ ${#paths[@]} -gt 0 ] || die "none of the paths to check exist"

umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# One line per filesystem: "<mount point> <used %>" (several paths can be on the same one).
df -P "${paths[@]}" | awk 'NR > 1 { sub("%", "", $5); print $6, $5 }' | sort -u > "$WORK/usage"
[ -s "$WORK/usage" ] || die "df gave no usage figures"
awk -v limit="$LIMIT" '$2 + 0 > limit { print $1 }' "$WORK/usage" > "$WORK/over"

# Nothing changed since the last run (or nothing was ever over the limit): say nothing.
if cmp -s "$WORK/over" "$STATE" || { [ ! -e "$STATE" ] && [ ! -s "$WORK/over" ]; }; then
  exit 0
fi

if [ -s "$WORK/over" ]; then
  subject="[$COMPOSE_PROJECT_NAME] disk over $LIMIT%: $(awk -v limit="$LIMIT" \
    '$2 + 0 > limit { printf "%s%s %s%%", sep, $1, $2; sep = ", " }' "$WORK/usage")"
else
  subject="[$COMPOSE_PROJECT_NAME] disk back under $LIMIT%"
fi
{
  echo "Installation: $COMPOSE_PROJECT_NAME   Limit: $LIMIT% used"
  echo
  echo "== Filesystems checked (mount point, % used) =="
  cat "$WORK/usage"
  echo
  echo "To see what uses the space: docker system df; du -xh --max-depth=2 / | sort -h | tail -20"
  echo "The next email comes when this list changes (docs/runbooks/monitoring.md)."
} > "$WORK/body.txt"
send_alert_mail "$subject" "$WORK/body.txt" "$WORK"
echo "$(date -u +%FT%TZ) alert sent: $subject"

# Only remember the new state after a successful send, so a failed send is retried next time.
cp "$WORK/over" "$STATE"
