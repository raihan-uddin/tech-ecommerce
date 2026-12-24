#!/usr/bin/env bash
# Self-test for log-alerts.sh (#25, #29), run by the guardrails workflow: `docker` and `curl` are
# stand-ins on PATH, so no container is read and nothing is sent.
#   bash infra/scripts/test-log-alerts.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir "$T/bin" "$T/env" "$T/sent"

# One worker container whose log is the file in FAKE_LOG; no server container.
cat > "$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
case "$1 $*" in
  ps*service=medusa-worker*) echo worker1 ;;
  logs*) cat "$FAKE_LOG" ;;
esac
EOF
cat > "$T/bin/curl" <<'EOF'
#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  if [ "$1" = --upload-file ]; then cp "$2" "$FAKE_SENT/mail.$(ls "$FAKE_SENT" | grep -c '^mail')"; fi
  shift
done
EOF
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" FAKE_LOG="$T/log.txt" FAKE_SENT="$T/sent"

# Dummy SMTP values for the stand-in curl: nothing here is a real account.
cat > "$T/env/.env" <<EOF
COMPOSE_PROJECT_NAME=shop-test
ALERT_EMAIL_TO=owner@example.test
ALERT_EMAIL_FROM=alerts@example.test
ALERT_SMTP_URL=smtps://smtp.example.test:465
ALERT_SMTP_USER=alerts
ALERT_SMTP_PASSWORD=test-$RANDOM-$RANDOM
EOF
chmod 600 "$T/env/.env"

mails() { ls "$T/sent" | grep -c '^mail' || true; }
fail() { echo "✖ $*" >&2; exit 1; }
run() { # <mails expected in total> <what is tested>
  bash "$HERE/log-alerts.sh" "$T/env" > "$T/out" 2>&1 || fail "$2: script failed: $(cat "$T/out")"
  [ "$(mails)" = "$1" ] || fail "$2: $(mails) email(s) so far, expected $1"
  echo "✔ $2"
}

cat > "$FAKE_LOG" <<'EOF'
{"level":"info","message":"Processing order.placed which has 3 subscribers"}
{"level":"warn","message":"One or more subscribers of order.placed failed. Retrying..."}
{"level":"http","message":"GET /store/products 200"}
EOF
run 0 "ordinary log lines, also a failed attempt that is retried: quiet"

# The two lines the backend writes for failed background work (apps/backend/src/lib/job-alerts.ts
# and Medusa's job loader; integration-tests/http/event-retries.spec.ts pins both).
cat > "$FAKE_LOG" <<'EOF'
{"level":"error","message":"[jobs] ALERT subscriber failed after 5 attempt(s): event=order.placed subscribers=order-placed-email ids=order_01TEST"}
{"level":"error","message":"Scheduled job courier-status failed with error: no answer for someone@example.test"}
{"level":"error","message":"Scheduled job courier-status failed with error: no answer for someone@example.test"}
{"level":"error","message":"Scheduled job seo-metrics failed with error: timeout"}
EOF
run 1 "a failed event and failed scheduled jobs: one email"
mail="$T/sent/mail.0"
grep -q '^Subject: \[shop-test\] 0 audit alert(s), 3 failed job(s), 0 RBAC denies' "$mail" \
  || fail "subject was: $(grep -m1 '^Subject:' "$mail")"
grep -qF 'event=order.placed subscribers=order-placed-email ids=order_01TEST' "$mail" \
  || fail "the failed event is not in the email"
grep -qE '^ +2 Scheduled job courier-status failed$' "$mail" || fail "courier-status (2 times) is not in the email"
grep -qE '^ +1 Scheduled job seo-metrics failed$' "$mail" || fail "seo-metrics is not in the email"
! grep -q 'someone@example.test' "$mail" || fail "an error message (personal data) reached the email"
echo "✔ names and record ids only: the scheduled jobs' error messages stay out"

cat > "$FAKE_LOG" <<'EOF'
{"level":"error","message":"[audit] ALERT: entry lost after 5 attempts: action=price.update"}
EOF
run 2 "an [audit] ALERT line is still reported"

echo "log-alerts.sh: all checks passed"
