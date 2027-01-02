#!/usr/bin/env bash
# Log watch for ONE installation (#29, #25): emails the owner when the backend logs
#   - any line containing "[audit] ALERT": a lost activity log row. Each one is reported, at most
#     one email an hour with up to 500 lines: the rest wait in <env-dir>/log-alerts.audit-held,
#   - any line containing "[jobs] ALERT": an event whose subscribers still failed after the last
#     retry, or a product the search index has refused for about an hour (each one is reported;
#     the line has names and record ids only),
#   - "Scheduled job <name> failed" (Medusa's own line; only the job names are reported, because
#     the rest of that line is the error's message),
#   - a job that catches its own error and logs it (own_failures below; the email has our own words
#     only, never the log line, and each one at most once an hour); the same for a request that
#     has waited more than 5 s for a database connection (src/lib/connection-wait.ts), or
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
AUDIT_MAX=500 # audit lines in one email
OWN_SENT="$ENV_DIR/log-alerts.own-sent" # "<time> <failure>" of the last hour's emails

# The jobs that log their own error (apps/backend/src/jobs), as words of ours. A new line there
# belongs here or in the expected ones of test-log-alerts.sh, which compares both.
own_failures() {
  LC_ALL=C sed -nE '
    s/.*\[contact tickets\] retention erase failed.*/erase-old-contact-tickets: contact tickets/p
    s/.*\[builder leads\] retention erase failed.*/erase-old-contact-tickets: builder leads/p
    s/.*\[pickup hold\] expiry failed.*/expire-pickup-holds: the whole run/p
    s/.*\[pickup hold\] order [^ ]+ not cancelled.*/expire-pickup-holds: an order was not cancelled/p
    s/.*\[flash-deal\] cap check of [^ ]+ failed.*/flash-deal-boundaries: quantities of a deal/p
    s/.*\[flash-deal\] refresh of [^ ]+ failed.*/flash-deal-boundaries: pages of a deal/p
    s/.*\[demand\] product request email failed.*/staff-request-alerts: the email about new product requests/p
    s/.*\[sign-up\] clean-up of unfinished sign-ups failed.*/prune-unfinished-signups/p
    s/.*\[email change\] prune failed.*/prune-email-change-tokens/p
    s/.*\[private files\] the run failed.*/delete-private-files/p
    s/.*\[404 log\] prune failed.*/prune-not-found-log/p
    s/.*\[settings\] email before the change not sent.*/settings-notice: the email before a change to the email service/p
    s/.*\[settings\] email about changed settings failed.*/settings-notice: the email about changed settings/p
    s/.*\[email\] staff-(settings-changed|order-alerts-stopped|owner-access-ended) .*not sent yet.*/settings-notice: an email was not sent yet, it is tried again/p
    s/.*\[shared packages\] prune failed.*/prune-shared-packages/p
    s/.*\[staff login\] prune of [^ ]+ failed.*/prune-staff-login-locks/p
    s/.*\[stock\] reorder point cleanup failed:.*/reorder-report: points of deleted variants/p
    s/.*\[stock\] reorder list failed.*/reorder-report: the list/p
    s/.*\[support access\] end for user=[^ ]+ failed.*/end-support-access: a support access was not closed/p
    s/.*\[payments\] coupon repair failed.*/repair-kept-discounts/p
    s/.*\[payments\] order [^ ]+: the use of a coupon is not counted yet.*/repair-kept-discounts: a coupon is not counted yet/p
    s/.*\[search\] nightly reindex failed.*/search-reindex/p
    s/.*\[search\] settings rebuild failed.*/search-settings: the rebuild after an update/p
    s/.*\[search\] the index settings still differ after a rebuild.*/search-settings: the settings still differ after a rebuild/p
    s/.*\[seo\] issues report failed.*/seo-issues/p
    s/.*\[seo\] metrics refresh failed.*/seo-metrics/p
    s/.*\[unfinished orders\] run failed.*/unfinished-orders/p
    s/.*\[database\] a request has waited more than .*/database: requests wait long for a connection/p
  '
}

# One run at a time: a second one would send the same lines again. The lock is on the folder itself
# (no lock file) and ends with this process. Without a working flock the script runs unlocked.
if command -v flock > /dev/null && exec 9< "$ENV_DIR"; then
  locked=0
  flock -n 9 || locked=$?
  if [ "$locked" -eq 1 ]; then
    echo "$(date -u +%FT%TZ) the previous run is still going: skipped"
    exit 0
  fi
fi

NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
SINCE=$(cat "$STATE" 2>/dev/null || date -u -d '-5 min' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo 5m)

umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK" "$AUDIT_HELD.tmp" "$STATE.tmp" "$OWN_SENT.tmp"' EXIT

# save <file>: writes stdin to <file> in one step, so a full disk leaves the old file as it was.
save() { cat > "$1.tmp" && mv "$1.tmp" "$1"; }

for service in medusa-server medusa-worker; do
  for id in $(docker ps -aqf "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
      -f "label=com.docker.compose.service=$service"); do
    docker logs --since "$SINCE" --until "$NOW" "$id" 2>&1 | sed "s/^/[$service] /" >> "$WORK/logs" || true
  done
done
touch "$WORK/logs"

# Oldest first: the lines still waiting, then the new ones. A failed read or write stops the run
# here, before the waiting lines are replaced (grep's 1 only means "no such line").
if [ -e "$AUDIT_HELD" ]; then cat "$AUDIT_HELD" > "$WORK/audit-all"; fi
grep -F '[audit] ALERT' "$WORK/logs" >> "$WORK/audit-all" || [ $? -eq 1 ]
send=$AUDIT_MAX
if [ -n "$(find "$AUDIT_SENT" -mmin -60 2>/dev/null)" ]; then send=0; fi
head -n "$send" "$WORK/audit-all" > "$WORK/audit"
tail -n "+$((send + 1))" "$WORK/audit-all" > "$WORK/audit-held"
# TODO once #659 (RBAC) is merged: the backend logs one "[rbac] denied" line per deny; match
# exactly that: grep -F '[rbac] denied'.
grep -Ei 'rbac' "$WORK/logs" | grep -Ei 'den(y|ied)|forbidden' > "$WORK/rbac" || true
grep -F '[jobs] ALERT' "$WORK/logs" > "$WORK/jobs" || true
{ grep -oE 'Scheduled job [A-Za-z0-9_.-]+ failed' "$WORK/logs" || true; } \
  | sort | uniq -c > "$WORK/scheduled"
# Own errors that were not emailed in the last hour.
now_s=$(date +%s)
touch "$WORK/own-recent"
if [ -e "$OWN_SENT" ]; then
  while read -r at name; do
    if [ $((now_s - at)) -lt 3600 ]; then echo "$at $name"; fi
  done < "$OWN_SENT" > "$WORK/own-recent"
fi
own_failures < "$WORK/logs" | sort | uniq | while read -r name; do
  grep -qE "^[0-9]+ $name\$" "$WORK/own-recent" || echo "$name"
done > "$WORK/own"
audit=$(wc -l < "$WORK/audit" | tr -d ' ')
waiting=$(wc -l < "$WORK/audit-held" | tr -d ' ')
rbac=$(wc -l < "$WORK/rbac" | tr -d ' ')
jobs=$(($(wc -l < "$WORK/jobs") + $(wc -l < "$WORK/scheduled") + $(wc -l < "$WORK/own")))

if [ "$audit" -gt 0 ] || [ "$jobs" -gt 0 ] || [ "$rbac" -ge "$THRESHOLD" ]; then
  subject="[$COMPOSE_PROJECT_NAME] $audit audit alert(s), $jobs failed job(s), $rbac RBAC denies ($SINCE → $NOW)"
  {
    echo "Installation: $COMPOSE_PROJECT_NAME   Window: $SINCE → $NOW (UTC)"
    echo
    echo "== [audit] ALERT lines ($audit) =="
    cat "$WORK/audit"
    if [ "$waiting" -gt 0 ]; then echo "($waiting more wait for a later email, at most one an hour)"; fi
    echo
    echo "== Events whose subscribers failed after the last retry =="
    head -50 "$WORK/jobs"
    echo
    echo "== Scheduled jobs that failed (times, job) =="
    head -50 "$WORK/scheduled"
    echo
    echo "== Jobs and checks that logged an error of their own (each at most once an hour) =="
    cat "$WORK/own"
    echo
    echo "== RBAC deny lines ($rbac; alert threshold $THRESHOLD) =="
    head -50 "$WORK/rbac"
    echo
    echo "Full logs: docker logs on the host, or the audit log in the admin."
  } > "$WORK/body.txt"
  send_alert_mail "$subject" "$WORK/body.txt" "$WORK"
  echo "$(date -u +%FT%TZ) alert sent: $subject"
  if [ "$audit" -gt 0 ]; then touch "$AUDIT_SENT"; fi
  { cat "$WORK/own-recent"; sed "s/^/$now_s /" "$WORK/own"; } | save "$OWN_SENT"
fi
# Only reached when no email was due or the email was sent (a failed send ends the script above).
if [ "$waiting" -gt 0 ]; then save "$AUDIT_HELD" < "$WORK/audit-held"; else rm -f "$AUDIT_HELD"; fi

# Only advance the window after a successful run, so a failed send is retried next time.
echo "$NOW" | save "$STATE"
