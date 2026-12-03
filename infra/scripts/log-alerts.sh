#!/usr/bin/env bash
# Log watch for ONE installation (#29): emails the owner when the backend logs
#   - any line containing "[audit] ALERT" (each one is reported), or
#   - RBAC deny errors in bulk (ALERT_RBAC_THRESHOLD or more in one run; default 20).
#
#   infra/scripts/log-alerts.sh <env-dir>        (cron, every 5 minutes; deploy.sh installs it)
#
# Reads medusa-server and medusa-worker logs since the previous run (state in
# <env-dir>/log-alerts.since). Mail goes out over SMTP with curl, so any free SMTP account works
# (e.g. the transactional email provider's free tier). The SMTP password reaches curl through a
# mode-600 config file, never the command line. Free tools only; nothing to install.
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

grep -F '[audit] ALERT' "$WORK/logs" > "$WORK/audit" || true
# TODO once #659 (RBAC) is merged: the backend logs one "[rbac] denied" line per deny; match
# exactly that: grep -F '[rbac] denied'.
grep -Ei 'rbac' "$WORK/logs" | grep -Ei 'den(y|ied)|forbidden' > "$WORK/rbac" || true
audit=$(wc -l < "$WORK/audit" | tr -d ' ')
rbac=$(wc -l < "$WORK/rbac" | tr -d ' ')

if [ "$audit" -gt 0 ] || [ "$rbac" -ge "$THRESHOLD" ]; then
  subject="[$COMPOSE_PROJECT_NAME] $audit audit alert(s), $rbac RBAC denies ($SINCE → $NOW)"
  {
    printf 'From: %s\r\nTo: %s\r\nSubject: %s\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n' \
      "$ALERT_EMAIL_FROM" "$ALERT_EMAIL_TO" "$subject"
    echo "Installation: $COMPOSE_PROJECT_NAME   Window: $SINCE → $NOW (UTC)"
    echo
    echo "== [audit] ALERT lines ($audit) =="
    head -50 "$WORK/audit"
    echo
    echo "== RBAC deny lines ($rbac; alert threshold $THRESHOLD) =="
    head -50 "$WORK/rbac"
    echo
    echo "Full logs: docker logs on the host, or the audit log in the admin."
  } > "$WORK/mail.txt"
  cat > "$WORK/curl.conf" <<EOF
url = "$ALERT_SMTP_URL"
user = "$ALERT_SMTP_USER:$ALERT_SMTP_PASSWORD"
EOF
  # Each recipient is one --mail-rcpt (comma-separated list in ALERT_EMAIL_TO).
  rcpts=()
  IFS=',' read -ra to <<< "$ALERT_EMAIL_TO"
  for r in "${to[@]}"; do rcpts+=(--mail-rcpt "$r"); done
  curl -fsS --ssl-reqd -K "$WORK/curl.conf" --mail-from "$ALERT_EMAIL_FROM" "${rcpts[@]}" \
    --upload-file "$WORK/mail.txt"
  echo "$(date -u +%FT%TZ) alert sent: $subject"
fi

# Only advance the window after a successful run, so a failed send is retried next time.
echo "$NOW" > "$STATE"
