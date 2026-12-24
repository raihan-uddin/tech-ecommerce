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
[ ! -e "$FAKE/hangs" ] || sleep 30
[ -e "$FAKE/$1.log" ] || { echo "Error: No such container: $1" >&2; exit 1; }
awk -v s="$since" -v u="$until" '$1 >= s && $1 < u' "$FAKE/$1.log"
# Broken off after the lines were sent.
[ ! -e "$FAKE/breaks" ] || exit 1
EOS
# As many free KB as $FAKE/free says.
cat > "$T/bin/df" <<'EOS'
#!/usr/bin/env bash
echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
echo "fake 9 9 $(cat "$FAKE/free") 9% /"
EOS
chmod +x "$T/bin/docker" "$T/bin/df"
echo 50000000 > "$T/fake/free"
export PATH="$T/bin:$PATH" FAKE="$T/fake"
printf 'COMPOSE_PROJECT_NAME=shop-test\nKEEP_LOGS_MB=2\n' > "$T/env/.env"
chmod 600 "$T/env/.env"

LOGS="$T/env/container-logs"
TODAY=$(date +%F)
fail() { echo "✖ $*" >&2; exit 1; }
run() { bash "$HERE/keep-logs.sh" "$T/env" > "$T/out" 2>&1 || fail "script failed: $(cat "$T/out")"; }
fails() { ! bash "$HERE/keep-logs.sh" "$T/env" > "$T/out" 2>&1 || fail "it must report a failure"; }
count() { grep -c "$1" "$LOGS/$2.$TODAY.log" || true; }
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
fails
fails
[ "$(grep -c "release" "$LOGS/medusa-server.$TODAY.log")" = 2 ] \
  || fail "expected each release's line once: $(cat "$LOGS/medusa-server.$TODAY.log")"
echo "✔ kept across a release, nothing twice; a container without a log stops nothing"

line ddd "caddy is back"
line ccc "sent before the break"
sleep 1.1
touch "$FAKE/breaks"
fails
rm "${FAKE:?}/breaks"
[ "$(count "before the break" medusa-server)" = 0 ] || fail "half a copy was kept"
run
[ "$(count "before the break" medusa-server)" = 1 ] || fail "a line was lost or doubled after a failed copy"
[ "$(count "caddy is back" caddy)" = 1 ] || fail "a line was lost or doubled for the other container"
echo "✔ a failed copy loses nothing and doubles nothing"

line ccc "while the disk is full"
sleep 1.1
echo 1000 > "$FAKE/free"
run
[ "$(count "disk is full" medusa-server)" = 0 ] || fail "written although the disk is nearly full"
echo 50000000 > "$FAKE/free"
run
[ "$(count "disk is full" medusa-server)" = 1 ] || fail "the lines did not follow once there was room"
echo "✔ nothing is added with less than 1 GB free, and it follows later"

# A Docker that does not answer; the time limits are one second here.
cat > "$T/bin/timeout" <<'EOS'
#!/usr/bin/env bash
while [[ $1 == -* ]]; do if [ "$1" = -k ]; then shift; fi; shift; done
shift
exec /usr/bin/timeout --foreground -k 1 1 "$@"
EOS
chmod +x "$T/bin/timeout"
line ccc "said while Docker hangs"
sleep 1.1
touch "$FAKE/hangs"
from=$SECONDS
fails
[ $((SECONDS - from)) -lt 10 ] || fail "it waited for a Docker that hangs"
rm "${FAKE:?}/hangs" "$T/bin/timeout"
run
[ "$(count "Docker hangs" medusa-server)" = 1 ] || fail "a line was lost while Docker hung"
echo "✔ a Docker that hangs is given up on"

# Seven days, earlier ones compressed.
echo "yesterday" > "$LOGS/caddy.2020-01-02.log"
echo "too old" > "$LOGS/caddy.2020-01-01.log.gz"
touch -d '169 hours ago' "$LOGS/caddy.2020-01-01.log.gz"
run
[ "$(zcat "$LOGS/caddy.2020-01-02.log.gz")" = yesterday ] || fail "an earlier day was not compressed"
[ ! -e "$LOGS/caddy.2020-01-01.log.gz" ] || fail "a log older than 7 days was kept"
echo "✔ earlier days are compressed, older than 7 days deleted"

# The limit (2 MB here): the oldest day goes, the newer one stays.
head -c 1500000 /dev/urandom > "$LOGS/redis.2020-01-03.log.gz"
touch -d '5 days ago' "$LOGS/redis.2020-01-03.log.gz"
head -c 1500000 /dev/urandom > "$LOGS/redis.2020-01-04.log.gz"
touch -d '4 days ago' "$LOGS/redis.2020-01-04.log.gz"
run
[ ! -e "$LOGS/redis.2020-01-03.log.gz" ] || fail "over the limit the oldest day must go"
[ -e "$LOGS/redis.2020-01-04.log.gz" ] || fail "only the oldest day should have gone"
# A flood of visits today: Caddy's log stops at half, the others go on.
head -c 1200000 /dev/urandom > "$LOGS/caddy.$TODAY.log"
line ccc "during the visits"
line ddd "one visit more"
sleep 1.1
run
[ "$(count "during the visits" medusa-server)" = 1 ] || fail "Caddy's flood stopped the other logs"
! grep -aq "one visit more" "$LOGS/caddy.$TODAY.log" || fail "added to Caddy's log over its half"
# Over the whole limit: nothing more is added.
head -c 3000000 /dev/urandom > "$LOGS/storefront.$TODAY.log"
line ccc "after the flood"
sleep 1.1
run
! grep -q "after the flood" "$LOGS/medusa-server.$TODAY.log" || fail "added to a folder over its limit"
grep -q "nothing added" "$T/out" || fail "it must say that nothing was added"
echo "✔ the folder stays under its limit, Caddy under half of it"

echo "keep-logs.sh: all checks passed"
