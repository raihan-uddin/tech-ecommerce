#!/usr/bin/env bash
# Log watch for ONE installation (#29, #25): emails the owner when the backend logs
#   - any line containing "[audit] ALERT": a lost activity log row. Each one is reported, at most
#     one email an hour: later lines wait in <env-dir>/log-alerts.audit-held,
#   - any line containing "[jobs] ALERT": an event whose subscribers still failed after the last
#     retry (each one is reported; the line has names and record ids only),
#   - "Scheduled job <name> failed" (Medusa's own line; only the job names are reported, because
#     the rest of that line is the error's message), or
#   - RBAC deny errors in bulk (ALERT_RBAC_THRESHOLD or more in one run; default 20).
#
#   infra/scripts/log-alerts.sh <env-dir>        (cron, every 5 minutes; deploy.sh installs it)
#
# Reads medusa-server and medusa-worker logs since the previous run (state in
# <env-dir>/log-alerts.since). Mail goes out over SMTP with curl, so any free SMTP account works
# (e.g. the transactional email provider's free tier; send_alert_mail in lib.sh). Free tools only;
# nothing to install.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ $# -eq 1 ] || { echo "usage: $0 <env-dir>" >&2; exit 2; }
ENV_DIR=$(cd "$1" && pwd)
load_env "$ENV_DIR/.env"
: "${COMPOSE_PROJECT_NAME:?}" "${ALERT_EMAIL_TO:?}" "${ALERT_EMAIL_FROM:?}"
: "${ALERT_SMTP_URL:?}" "${ALERT_SMTP_USER:?}" "${ALERT_SMTP_PASSWORD:?}"
THRESHOLD=${ALERT_RBAC_THRESHOLD:-20}
STATE="$ENV_DIR/log-alerts.since"
AUDIT_HELD="$ENV_DIR/log-alerts.audit-held"
AUDIT_SENT="$ENV_DIR/log-alerts.audit-sent" # its age = time since the last email with audit lines

NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
SINCE=$(cat "$STATE" 2>/dev/null || date -u -d '-5 min' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo 5m)

umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

for service in medusa-server medusa-worker; do
  for id in $(docker ps -aqf "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
      -f "label=com.docker.compose.service=$service"); do
    docker logs --since "$SINCE" --until "$NOW" "$id" 2>&1 | sed "s/^/[$service] /" >> "$WORK/logs" || true
  done
done
touch "$WORK/logs"

{ cat "$AUDIT_HELD" 2>/dev/null; grep -F '[audit] ALERT' "$WORK/logs"; } > "$WORK/audit" || true
: > "$WORK/audit-held"
if [ -n "$(find "$AUDIT_SENT" -mmin -60 2>/dev/null)" ]; then
  mv "$WORK/audit" "$WORK/audit-held"
  : > "$WORK/audit"
fi
# TODO once #659 (RBAC) is merged: the backend logs one "[rbac] denied" line per deny; match
# exactly that: grep -F '[rbac] denied'.
grep -Ei 'rbac' "$WORK/logs" | grep -Ei 'den(y|ied)|forbidden' > "$WORK/rbac" || true
grep -F '[jobs] ALERT' "$WORK/logs" > "$WORK/jobs" || true
{ grep -oE 'Scheduled job [A-Za-z0-9_.-]+ failed' "$WORK/logs" || true; } \
  | sort | uniq -c > "$WORK/scheduled"
audit=$(wc -l < "$WORK/audit" | tr -d ' ')
rbac=$(wc -l < "$WORK/rbac" | tr -d ' ')
jobs=$(($(wc -l < "$WORK/jobs") + $(wc -l < "$WORK/scheduled")))

if [ "$audit" -gt 0 ] || [ "$jobs" -gt 0 ] || [ "$rbac" -ge "$THRESHOLD" ]; then
  subject="[$COMPOSE_PROJECT_NAME] $audit audit alert(s), $jobs failed job(s), $rbac RBAC denies ($SINCE → $NOW)"
  {
    echo "Installation: $COMPOSE_PROJECT_NAME   Window: $SINCE → $NOW (UTC)"
    echo
    echo "== [audit] ALERT lines ($audit) =="
    head -50 "$WORK/audit"
    echo
    echo "== Events whose subscribers failed after the last retry =="
    head -50 "$WORK/jobs"
    echo
    echo "== Scheduled jobs that failed (times, job) =="
    head -50 "$WORK/scheduled"
    echo
    echo "== RBAC deny lines ($rbac; alert threshold $THRESHOLD) =="
    head -50 "$WORK/rbac"
    echo
    echo "Full logs: docker logs on the host, or the audit log in the admin."
  } > "$WORK/body.txt"
  send_alert_mail "$subject" "$WORK/body.txt" "$WORK"
  echo "$(date -u +%FT%TZ) alert sent: $subject"
  if [ "$audit" -gt 0 ]; then touch "$AUDIT_SENT"; fi
fi
if [ -s "$WORK/audit-held" ]; then cat "$WORK/audit-held" > "$AUDIT_HELD"; else rm -f "$AUDIT_HELD"; fi

# Only advance the window after a successful run, so a failed send is retried next time.
echo "$NOW" > "$STATE"
