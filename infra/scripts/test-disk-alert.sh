#!/usr/bin/env bash
# Self-test for disk-alert.sh (#31), run by the guardrails workflow: `df`, `docker` and `curl`
# are stand-ins on PATH, so nothing is measured and nothing is sent.
#   bash infra/scripts/test-disk-alert.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir "$T/bin" "$T/env" "$T/sent"

cat > "$T/bin/df" <<'EOF'
#!/usr/bin/env bash
cat "$FAKE_DF"
EOF
cat > "$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo /var/lib/docker
EOF
# Keeps the message it is asked to upload, or fails like an SMTP server that is down.
cat > "$T/bin/curl" <<'EOF'
#!/usr/bin/env bash
[ -z "${FAKE_SMTP_DOWN:-}" ] || exit 7
echo "$*" >> "$FAKE_SENT/args"
while [ $# -gt 0 ]; do
  if [ "$1" = --upload-file ]; then cp "$2" "$FAKE_SENT/mail.$(ls "$FAKE_SENT" | grep -c '^mail')"; fi
  shift
done
EOF
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" FAKE_DF="$T/df.txt" FAKE_SENT="$T/sent"

# Dummy SMTP values for the stand-in curl: nothing here is a real account.
smtp_pw="test-$RANDOM-$RANDOM"
cat > "$T/env/.env" <<EOF
COMPOSE_PROJECT_NAME=shop-test
ALERT_EMAIL_TO=owner@example.test,second@example.test
ALERT_EMAIL_FROM=alerts@example.test
ALERT_SMTP_URL=smtps://smtp.example.test:465
ALERT_SMTP_USER=alerts
ALERT_SMTP_PASSWORD=$smtp_pw
EOF
chmod 600 "$T/env/.env"

# usage <root %> <data %>: what df would print; / is listed twice (two paths on one filesystem).
usage() {
  {
    echo "Filesystem     1024-blocks     Used Available Capacity Mounted on"
    echo "/dev/vda1         50000000 10000000  40000000      $1% /"
    echo "/dev/vda1         50000000 10000000  40000000      $1% /"
    echo "/dev/vdb1         20000000 10000000  10000000      $2% /srv"
  } > "$FAKE_DF"
}
mails() { ls "$T/sent" | grep -c '^mail' || true; }
fail() { echo "✖ $*" >&2; exit 1; }
# run <mails expected in total> <what is tested> [VAR=value …]
run() {
  local want=$1 what=$2
  shift 2
  env "$@" bash "$HERE/disk-alert.sh" "$T/env" > "$T/out" 2>&1 || fail "$what: script failed: $(cat "$T/out")"
  [ "$(mails)" = "$want" ] || fail "$what: $(mails) email(s) so far, expected $want"
  echo "✔ $what"
}
subject() { grep -m1 '^Subject:' "$T/sent/mail.$1" | tr -d '\r'; }

usage 50 40
run 0 "all fine: quiet"
[ ! -s "$T/out" ] || fail "all fine: the script printed something: $(cat "$T/out")"

usage 91 40
run 1 "over the limit: one alert"
[ "$(subject 0)" = "Subject: [shop-test] disk over 80%: / 91%" ] || fail "subject was: $(subject 0)"
grep -q -- '--mail-rcpt owner@example.test --mail-rcpt second@example.test' "$T/sent/args" \
  || fail "not sent to every recipient"
! grep -qF "$smtp_pw" "$T/sent/args" || fail "the SMTP password was on curl's command line"

usage 93 40
run 1 "still over the limit: no second alert"

usage 93 85
run 2 "a second filesystem goes over: one more alert"
[ "$(subject 1)" = "Subject: [shop-test] disk over 80%: / 93%, /srv 85%" ] || fail "subject was: $(subject 1)"

usage 60 40
run 3 "back under the limit: one recovery email"
[ "$(subject 2)" = "Subject: [shop-test] disk back under 80%" ] || fail "subject was: $(subject 2)"
run 3 "still fine: quiet again"

usage 80 40
run 3 "exactly at the limit is not over it"

usage 70 40
run 4 "ALERT_DISK_PERCENT sets the limit" ALERT_DISK_PERCENT=60
[ "$(subject 3)" = "Subject: [shop-test] disk over 60%: / 70%" ] || fail "subject was: $(subject 3)"
run 5 "…and the default applies again without it"

usage 95 40
if FAKE_SMTP_DOWN=1 bash "$HERE/disk-alert.sh" "$T/env" > "$T/out" 2>&1; then
  fail "a failed send must fail the run"
fi
run 6 "a failed send is tried again on the next run"

# Cron logs: 7 days are kept, deploy.log is left alone.
echo "old" > "$T/env/backup.log.2020-01-01"
touch -d '9 days ago' "$T/env/backup.log.2020-01-01"
echo "recent" > "$T/env/backup.log.recent"
touch -d '3 days ago' "$T/env/backup.log.recent"
echo "a line" > "$T/env/log-alerts.log"
echo "a deploy" > "$T/env/deploy.log"
touch -d '30 days ago' "$T/env/deploy.log"
run 6 "log clean-up run"
[ ! -e "$T/env/backup.log.2020-01-01" ] || fail "a cron log older than 7 days was kept"
[ -e "$T/env/backup.log.recent" ] || fail "a cron log younger than 7 days was deleted"
[ -e "$T/env/log-alerts.log.$(date +%F)" ] || fail "today's cron log was not set aside"
[ -e "$T/env/deploy.log" ] || fail "deploy.log must be kept"
echo "✔ cron logs: 7 days kept, deploy.log untouched"

# A Docker that does not answer (the time limits are one second here): the warning still goes out.
cat > "$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
sleep 30
EOF
cat > "$T/bin/timeout" <<'EOF'
#!/usr/bin/env bash
while [[ $1 == -* ]]; do if [ "$1" = -k ]; then shift; fi; shift; done
shift
exec /usr/bin/timeout -k 1 1 "$@"
EOF
chmod +x "$T/bin/docker" "$T/bin/timeout"
usage 50 40
run 7 "back to normal"
usage 97 40
from=$SECONDS
run 8 "Docker hangs: the warning is still sent"
[ $((SECONDS - from)) -lt 15 ] || fail "it waited for Docker"

echo "disk-alert.sh: all checks passed"
