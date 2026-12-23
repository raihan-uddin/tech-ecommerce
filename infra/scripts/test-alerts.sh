#!/usr/bin/env bash
# Self-test of backup-freshness.sh (#27) and of the mail path it shares with log-alerts.sh, in a
# throwaway installation folder. `curl` and `docker` are stand-ins on PATH: nothing is sent and
# no container is touched. Run: bash infra/scripts/test-alerts.sh
set -u
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d) && trap 'rm -rf "$tmp"' EXIT
env_dir="$tmp/srv" bin="$tmp/bin"
mkdir -p "$env_dir" "$bin"
# Made at run time, so no password-looking literal sits in git (the repository is public).
smtp_pw="t$$x$(date +%s)"
cat > "$env_dir/.env" <<ENV
COMPOSE_PROJECT_NAME=acme-prod
ALERT_EMAIL_TO=owner@example.com,second@example.com
ALERT_EMAIL_FROM=alerts@example.com
ALERT_SMTP_URL=smtps://smtp.example.com:465
ALERT_SMTP_USER=smtp-user
ALERT_SMTP_PASSWORD=$smtp_pw
ENV
chmod 600 "$env_dir/.env"

# curl: records its arguments and keeps a copy of the mail and of the config file it was given.
cat > "$bin/curl" <<'SH'
#!/usr/bin/env bash
[ -n "${FAKE_CURL_FAIL:-}" ] && exit 22
echo "$*" >> "$FAKE_OUT/curl.args"
while [ $# -gt 0 ]; do
  case "$1" in
    -K) cp "$2" "$FAKE_OUT/curl.conf"; shift ;;
    --upload-file) cp "$2" "$FAKE_OUT/mail.txt"; shift ;;
  esac
  shift
done
SH
# docker: one backend container whose log holds one audit alert.
cat > "$bin/docker" <<'SH'
#!/usr/bin/env bash
case "$1" in
  ps) echo c1 ;;
  logs) echo 'warn: [audit] ALERT price changed by more than 50%' ;;
esac
SH
chmod +x "$bin/curl" "$bin/docker"
export PATH="$bin:$PATH" FAKE_OUT="$tmp/out"

fail=0
ok() { echo "✓ $1"; }
bad() { echo "✖ $1"; fail=1; }
mails() { [ -f "$FAKE_OUT/curl.args" ] && wc -l < "$FAKE_OUT/curl.args" | tr -d ' ' || echo 0; }
reset() { rm -rf "$FAKE_OUT" && mkdir -p "$FAKE_OUT"; }
# run <expected exit> <expected mails> <what>
run() {
  reset
  bash "$here/backup-freshness.sh" "$env_dir" > "$tmp/run.log" 2>&1
  local got=$? sent
  sent=$(mails)
  if [ "$got" = "$1" ] && [ "$sent" = "$2" ]; then ok "$3 (exit $got, $sent mail)"
  else bad "$3: expected exit $1 and $2 mail, got exit $got and $sent mail"; cat "$tmp/run.log"; fi
}
aged() { touch -d "$1" "$2"; } # aged "27 hours ago" <file>

# --- backup-freshness.sh ---
run 0 0 "new installation, first run: no backup yet, nothing reported"
[ -f "$env_dir/backup-freshness.since" ] && ok "first run started the clock" || bad "no backup-freshness.since"
aged "27 hours ago" "$env_dir/backup-freshness.since"
run 1 1 "no backup 27 h after the check started: alert"
rm -f "$env_dir/backup-freshness.alerted"

echo "20260101T020500Z daily" > "$env_dir/backup.last-success"
run 0 0 "fresh backup"
aged "25 hours ago" "$env_dir/backup.last-success"
run 0 0 "backup 25 h old: still fresh"
aged "27 hours ago" "$env_dir/backup.last-success"
run 1 1 "backup 27 h old: alert"
grep -q '^Subject: \[acme-prod\] no successful backup for 27 h' "$FAKE_OUT/mail.txt" \
  && ok "mail subject names the installation and the age" || { bad "mail subject"; cat "$FAKE_OUT/mail.txt"; }
grep -q -- '--mail-rcpt owner@example.com --mail-rcpt second@example.com' "$FAKE_OUT/curl.args" \
  && ok "every recipient gets it" || { bad "recipients"; cat "$FAKE_OUT/curl.args"; }
if grep -qF "$smtp_pw" "$FAKE_OUT/curl.args"; then bad "SMTP password on the command line"
else ok "SMTP password is not on the command line"; fi
grep -qF "user = \"smtp-user:$smtp_pw\"" "$FAKE_OUT/curl.conf" \
  && ok "SMTP login reaches curl through its config file" || bad "curl config file"
run 1 0 "still stale an hour later: no second mail"
aged "25 hours ago" "$env_dir/backup-freshness.alerted"
run 1 1 "still stale a day later: reminder"
touch "$env_dir/backup.last-success"
run 0 0 "backup ran again: recovered"
[ ! -e "$env_dir/backup-freshness.alerted" ] && ok "recovery clears the alert state" || bad "alert state left behind"

aged "27 hours ago" "$env_dir/backup.last-success"
reset
FAKE_CURL_FAIL=1 bash "$here/backup-freshness.sh" "$env_dir" > "$tmp/run.log" 2>&1
[ $? -ne 0 ] && [ ! -e "$env_dir/backup-freshness.alerted" ] \
  && ok "a failed send is not recorded as sent" || { bad "failed send"; cat "$tmp/run.log"; }
run 1 1 "the next run sends it"

echo "BACKUP_MAX_AGE_HOURS=48" >> "$env_dir/.env"
run 0 0 "BACKUP_MAX_AGE_HOURS=48: 27 h is fresh"

# --- log-alerts.sh: same mail path ---
reset
bash "$here/log-alerts.sh" "$env_dir" > "$tmp/run.log" 2>&1
if [ $? -eq 0 ] && [ "$(mails)" = 1 ] && grep -q '^Subject: \[acme-prod\] 2 audit alert' "$FAKE_OUT/mail.txt" \
  && grep -q 'ALERT price changed' "$FAKE_OUT/mail.txt"; then ok "log-alerts.sh mails an audit alert"
else bad "log-alerts.sh"; cat "$tmp/run.log"; fi

exit $fail
