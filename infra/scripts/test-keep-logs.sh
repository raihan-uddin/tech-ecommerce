#!/usr/bin/env bash
# Self-test for keep-logs.sh (#31), run by the guardrails workflow: `docker` is a stand-in on PATH
# that serves $FAKE/<container id>.log line by line, each line starting with its time.
#   bash infra/scripts/test-keep-logs.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir "$T/bin" "$T/env" "$T/fake"

cat > "$T/bin/docker" <<'EOS'
#!/usr/bin/env bash
cmd=$1; shift
if [ "$cmd" = ps ]; then cat "$FAKE/ps"; exit; fi
since=""; until="~"
while [ $# -gt 1 ]; do
  case $1 in --since) since=$2; shift ;; --until) until=$2; shift ;; esac
  shift
done
[ -e "$FAKE/$1.log" ] || { echo "Error: No such container: $1" >&2; exit 1; }
awk -v s="$since" -v u="$until" '$1 >= s && $1 < u' "$FAKE/$1.log"
EOS
chmod +x "$T/bin/docker"
export PATH="$T/bin:$PATH" FAKE="$T/fake"
printf 'COMPOSE_PROJECT_NAME=shop-test\nKEEP_LOGS_MB=2\n' > "$T/env/.env"
chmod 600 "$T/env/.env"

LOGS="$T/env/container-logs"
TODAY=$(date +%F)
fail() { echo "✖ $*" >&2; exit 1; }
run() { bash "$HERE/keep-logs.sh" "$T/env" > "$T/out" 2>&1 || fail "script failed: $(cat "$T/out")"; }
line() { echo "$(date -u +%FT%TZ) $2" >> "$FAKE/$1.log"; }

printf 'aaa medusa-server\nbbb caddy\n' > "$FAKE/ps"
line aaa "first release"
line bbb "a request"
sleep 1.1
run
grep -q "first release" "$LOGS/medusa-server.$TODAY.log" || fail "the backend's line is missing"
grep -q "a request" "$LOGS/caddy.$TODAY.log" || fail "Caddy's line is missing"
[ "$(stat -c %a "$LOGS")" = 700 ] || fail "the folder is readable by others"
[ "$(stat -c %a "$LOGS/caddy.$TODAY.log")" = 600 ] || fail "a log is readable by others"
echo "✔ one file per service, for the deploy user only"

# A release: the old containers and their logs are gone, and one container has no log yet.
rm "${FAKE:?}/aaa.log" "${FAKE:?}/bbb.log"
printf 'ddd caddy\nccc medusa-server\n' > "$FAKE/ps"
line ccc "second release"
sleep 1.1
run
run
[ "$(grep -c "release" "$LOGS/medusa-server.$TODAY.log")" = 2 ] \
  || fail "expected each release's line once: $(cat "$LOGS/medusa-server.$TODAY.log")"
echo "✔ kept across a release, nothing twice; a container without a log stops nothing"

# Seven days, earlier ones compressed.
echo "yesterday" > "$LOGS/caddy.2020-01-02.log"
echo "too old" > "$LOGS/caddy.2020-01-01.log.gz"
touch -d '9 days ago' "$LOGS/caddy.2020-01-01.log.gz"
run
[ "$(zcat "$LOGS/caddy.2020-01-02.log.gz")" = yesterday ] || fail "an earlier day was not compressed"
[ ! -e "$LOGS/caddy.2020-01-01.log.gz" ] || fail "a log older than 7 days was kept"
echo "✔ earlier days are compressed, older than 7 days deleted"

# The limit (2 MB here): the oldest day goes, the newer one stays.
head -c 1500000 /dev/urandom > "$LOGS/caddy.2020-01-03.log.gz"
touch -d '5 days ago' "$LOGS/caddy.2020-01-03.log.gz"
head -c 1500000 /dev/urandom > "$LOGS/caddy.2020-01-04.log.gz"
touch -d '4 days ago' "$LOGS/caddy.2020-01-04.log.gz"
run
[ ! -e "$LOGS/caddy.2020-01-03.log.gz" ] || fail "over the limit the oldest day must go"
[ -e "$LOGS/caddy.2020-01-04.log.gz" ] || fail "only the oldest day should have gone"
# A flood today: nothing more is added.
head -c 3000000 /dev/urandom > "$LOGS/caddy.$TODAY.log"
line ccc "after the flood"
sleep 1.1
run
! grep -q "after the flood" "$LOGS/medusa-server.$TODAY.log" || fail "added to a folder over its limit"
grep -q "nothing added" "$T/out" || fail "it must say that nothing was added"
echo "✔ the folder stays under its limit"

echo "keep-logs.sh: all checks passed"
