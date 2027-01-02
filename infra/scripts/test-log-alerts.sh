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
if [ -n "${FAKE_CURL_FAIL:-}" ]; then exit 28; fi
case " $* " in *" --max-time "*) ;; *) echo "no --max-time" >&2; exit 2 ;; esac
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
{"level":"error","message":"[audit] ALERT: entry lost after 5 attempts: action=price.update id=variant_01A entries=1"}
EOF
run 2 "an [audit] ALERT line is still reported"

sed -i 's/variant_01A/variant_01B/' "$FAKE_LOG"
run 2 "a second lost row within the hour: no email yet"
echo '{"level":"error","message":"Scheduled job seo-metrics failed with error: timeout"}' > "$FAKE_LOG"
run 3 "a failed job within that hour is still emailed at once"
! grep -qF 'variant_01' "$T/sent/mail.2" || fail "the held audit line went out before the hour"
: > "$FAKE_LOG"
touch -d '-61 min' "$T/env/log-alerts.audit-sent"
run 4 "after the hour the held row is emailed"
grep -qF 'action=price.update id=variant_01B' "$T/sent/mail.3" || fail "the held row is not in the email"
! grep -qF 'variant_01A' "$T/sent/mail.3" || fail "the first row was sent twice"
run 4 "each lost row is emailed once"

HELD="$T/env/log-alerts.audit-held"
rows() { # <first> <last>: one lost-row log line per number
  seq -f '{"level":"error","message":"[audit] ALERT: entry lost after 5 attempts: action=price.update id=row_%04g entries=1"}' "$1" "$2"
}
ids() { grep -ohE 'row_[0-9]+' "$@" || true; }
hour_later() { touch -d '-61 min' "$T/env/log-alerts.audit-sent"; }
fails() { # <what is tested>: the run must fail, send nothing and keep every waiting line
  local before
  before=$(mails) && cp "$HELD" "$T/held.before"
  ! bash "$HERE/log-alerts.sh" "$T/env" > "$T/out" 2>&1 || fail "$1: the script reported success"
  [ "$(mails)" = "$before" ] || fail "$1: an email went out"
  cmp -s "$HELD" "$T/held.before" || fail "$1: the waiting lines changed"
  echo "✔ $1"
}

rows 1 60 > "$FAKE_LOG"
run 4 "60 lost rows within the hour: all wait"
: > "$FAKE_LOG"
hour_later
FAKE_CURL_FAIL=1 fails "a mail that cannot be sent: the 60 rows keep waiting"
run 5 "60 waiting rows: one email"
[ "$(ids "$T/sent/mail.4")" = "$(rows 1 60 | ids)" ] || fail "the email does not list all 60 rows once"
[ ! -e "$HELD" ] || fail "sent rows are still waiting"

rows 1 1100 > "$FAKE_LOG"
hour_later
run 6 "1100 rows at once: one email"
: > "$FAKE_LOG"
run 6 "the rest waits for the hour"
hour_later
run 7 "the next 500 an hour later"
hour_later
run 8 "the last 100 an hour after that"
[ "$(ids "$T/sent/mail.5" | wc -l)" = 500 ] || fail "the first email does not have 500 rows"
grep -qF '(600 more wait for a later email' "$T/sent/mail.5" || fail "the first email does not name the rest"
[ "$(ids "$T/sent/mail.5" "$T/sent/mail.6" "$T/sent/mail.7")" = "$(rows 1 1100 | ids)" ] \
  || fail "the three emails do not list all 1100 rows once"
[ ! -e "$HELD" ] || fail "sent rows are still waiting"

rows 1 5 > "$FAKE_LOG"
run 8 "five rows wait"
rows 6 9 > "$FAKE_LOG"
if [ -e /dev/full ]; then # writing there fails with "No space left on device"
  since=$(cat "$T/env/log-alerts.since")
  ln -s /dev/full "$HELD.tmp"
  fails "a full disk leaves the waiting rows alone"
  [ "$(cat "$T/env/log-alerts.since")" = "$since" ] || fail "a full disk moved the log window on"
fi

if command -v flock > /dev/null; then
  cp "$HELD" "$T/held.before"
  exec 8< "$T/env" && flock -n 8
  run 8 "another run still going: this one does nothing"
  cmp -s "$HELD" "$T/held.before" || fail "a skipped run changed the waiting rows"
  exec 8<&-
fi
mkdir "$T/noflock"
for tool in bash cat chmod cp date dirname find grep head ls mktemp mv rm sed sort stat tail touch tr uniq wc; do
  ln -s "$(command -v "$tool")" "$T/noflock/$tool"
done
hour_later
PATH="$T/bin:$T/noflock" run 9 "a server without flock: the script still works"
[ "$(ids "$T/sent/mail.8")" = "$(rows 1 9 | ids)" ] || fail "the email does not list rows 1 to 9 once"

# Jobs that log their own error, and the watch on database connections: every such line in their
# source is taken from there, with
# personal data where the code puts a value.
own_lines() {
  perl -0777 -ne 'while (/\.(?:warn|error)\(\s*([`"])(.*?)\1/gs) {
    my $l = $2; $l =~ s/\$\{(?:[^{}]|\{[^{}]*\})*\}/someone\@example.test/g; print "$l\n" }' \
    "$HERE"/../../apps/backend/src/jobs/*.ts "$HERE"/../../apps/backend/src/lib/connection-wait.ts
}
# Expected in normal life, no email: the next run does the work, or staff get their own email.
EXPECTED='\[pickup hold\] order .* skipped: staff have a change open|\[demand\] .* claimed but never queued|\[unfinished orders\] .* not finished: staff are told'
own_lines | grep -E "$EXPECTED" > "$FAKE_LOG"
[ "$(wc -l < "$FAKE_LOG")" = 3 ] || fail "the expected lines are not in the jobs any more: $(cat "$FAKE_LOG")"
run 9 "lines that are expected in normal life: quiet"
own_lines | grep -vE "$EXPECTED" > "$T/own"
[ "$(wc -l < "$T/own")" -ge 15 ] || fail "the jobs' own error lines were not found"
while read -r line; do
  echo "$line" > "$FAKE_LOG"
  : > "$T/env/log-alerts.own-sent"
  before=$(mails)
  bash "$HERE/log-alerts.sh" "$T/env" > "$T/out" 2>&1 || fail "script failed: $(cat "$T/out")"
  [ "$(mails)" = $((before + 1)) ] \
    || fail "nobody hears of this line of a job (add it to own_failures in log-alerts.sh, or to EXPECTED here): $line"
  ! grep -q 'someone@example.test' "$T/sent/mail.$before" || fail "a value of the log line reached the email: $line"
done < "$T/own"
echo "✔ every own error of a job is emailed, without the text of the log line"
before=$(mails)
: > "$T/env/log-alerts.own-sent"
cat "$T/own" "$T/own" > "$FAKE_LOG"
run $((before + 1)) "all of them at once: one email"
run $((before + 1)) "the same ones again within the hour: quiet"
echo '[search] nightly reindex failed: x' > "$FAKE_LOG"
sed -i 's/^[0-9]* search-reindex$/1 search-reindex/' "$T/env/log-alerts.own-sent"
! FAKE_CURL_FAIL=1 bash "$HERE/log-alerts.sh" "$T/env" > /dev/null 2>&1 || fail "a failed send must fail the run"
run $((before + 2)) "after an hour it is emailed again, also when the first try could not be sent"
grep -qx 'search-reindex' "$T/sent/mail.$((before + 1))" || fail "the job's name is not in the email"

# The emails about settings and Owner access: a send that fails is logged by queueEmail
# (apps/backend/src/lib/email/order-emails.ts), not by the job.
SRC="$HERE/../../apps/backend/src/lib/email"
grep -qF 'not sent yet, will retry: ' "$SRC/order-emails.ts" || fail "queueEmail logs a failed send in other words now"
for template in staff-settings-changed staff-order-alerts-stopped staff-owner-access-ended; do
  grep -rqF "\"$template\"" "$SRC" || fail "the template $template has another name now"
  before=$(mails)
  : > "$T/env/log-alerts.own-sent"
  echo "{\"level\":\"warn\",\"message\":\"[email] $template noti_01TEST not sent yet, will retry: someone@example.test\"}" > "$FAKE_LOG"
  run $((before + 1)) "$template not sent: one email"
  ! grep -q 'someone@example.test' "$T/sent/mail.$before" || fail "a value of the log line reached the email"
done
before=$(mails)
echo '{"level":"warn","message":"[email] order-placed noti_01TEST not sent yet, will retry: x"}' > "$FAKE_LOG"
run "$before" "another email that is tried again: quiet"

# A product the search index refuses for about an hour (apps/backend/src/lib/search/gather.ts):
# one "[jobs] ALERT" line with its id, emailed like a failed event.
before=$(mails)
echo '{"level":"error","message":"[jobs] ALERT search: a product cannot be indexed after 7 tries: ids=prod_01TEST"}' > "$FAKE_LOG"
run $((before + 1)) "a product the search refuses for an hour: one email"
grep -qF 'search: a product cannot be indexed after 7 tries: ids=prod_01TEST' "$T/sent/mail.$before" \
  || fail "the refused product is not in the email"
echo '{"level":"warn","message":"[search] a product that cannot be indexed (try 3): prod_01TEST: someone@example.test"}' > "$FAKE_LOG"
run $((before + 1)) "its other tries are warnings: quiet"

echo "log-alerts.sh: all checks passed"
