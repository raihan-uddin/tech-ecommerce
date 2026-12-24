#!/usr/bin/env bash
# Missing-backup alert for ONE installation (#27): emails the owner when the last successful
# nightly backup is older than BACKUP_MAX_AGE_HOURS (default 26).
#
#   infra/scripts/backup-freshness.sh <env-dir>     (cron, hourly; deploy.sh installs it)
#
# backup.sh writes <env-dir>/backup.last-success after every nightly run that uploaded (the
# server's R2 token is write-only, so the bucket itself cannot be listed from here). Its age is
# what is checked. Until the first nightly run there is no such file: the clock then starts at
# this script's first run (<env-dir>/backup-freshness.since), so a new installation is not
# reported before its first night has passed.
# One email per 24 hours while it stays stale (<env-dir>/backup-freshness.alerted); a failed send
# is tried again on the next run. Same delivery as log-alerts.sh (send_alert_mail in lib.sh).
# Exit 0 = fresh, 1 = stale. It only runs while the host and cron are up: a host that is down is
# caught from outside (HEARTBEAT_URL, docs/runbooks/monitoring.md).
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ $# -eq 1 ] || { echo "usage: $0 <env-dir>" >&2; exit 2; }
ENV_DIR=$(cd "$1" && pwd)
load_env "$ENV_DIR/.env"
: "${COMPOSE_PROJECT_NAME:?}"
MAX_HOURS=${BACKUP_MAX_AGE_HOURS:-26}
[[ $MAX_HOURS =~ ^[1-9][0-9]*$ ]] || die "BACKUP_MAX_AGE_HOURS must be a whole number of hours"
MARKER="$ENV_DIR/backup.last-success"
SINCE="$ENV_DIR/backup-freshness.since"
ALERTED="$ENV_DIR/backup-freshness.alerted"

mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1"; }
hours_old() { echo $(( ($(date +%s) - $(mtime "$1")) / 3600 )); }

if [ -f "$MARKER" ]; then
  ref=$MARKER what="the last successful nightly backup finished"
else
  [ -f "$SINCE" ] || touch "$SINCE"
  ref=$SINCE what="no nightly backup has succeeded since this check started"
fi
age=$(hours_old "$ref")

if [ "$age" -lt "$MAX_HOURS" ]; then
  if [ -f "$ALERTED" ]; then
    rm -f "$ALERTED"
    echo "$(date -u +%FT%TZ) recovered: last successful backup ${age} h ago"
  fi
  exit 0
fi

if [ ! -f "$ALERTED" ] || [ "$(hours_old "$ALERTED")" -ge 24 ]; then
  umask 077
  WORK=$(mktemp -d)
  trap 'rm -rf "$WORK"' EXIT
  subject="[$COMPOSE_PROJECT_NAME] no successful backup for ${age} h"
  {
    echo "Installation: $COMPOSE_PROJECT_NAME"
    echo "Checked:      $(date -u +%FT%TZ)"
    echo "Finding:      $what ${age} h ago (limit ${MAX_HOURS} h)."
    echo
    echo "On the host: tail -50 $ENV_DIR/backup.log, then docs/runbooks/backups.md."
  } > "$WORK/body.txt"
  send_alert_mail "$subject" "$WORK/body.txt" "$WORK"
  touch "$ALERTED"
  echo "$(date -u +%FT%TZ) alert sent: $subject"
fi
exit 1
