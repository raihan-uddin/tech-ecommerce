#!/usr/bin/env bash
# Self-test for check.sh (issue 1872), run by the guardrails workflow: `curl` and `openssl` are
# stand-ins on PATH, so nothing is asked over the network.
#   bash tools/uptime/test-check.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir "$T/bin"
# Answers `<code> <seconds>` for the address it is asked, from the file's first matching line.
cat > "$T/bin/curl" <<'EOF'
#!/usr/bin/env bash
url=${!#}
while read -r end code secs; do
  case $url in *"$end") echo "$code $secs"; exit 0;; esac
done < "$FAKE_ANSWERS"
echo "200 0.1"
EOF
cat > "$T/bin/openssl" <<'EOF'
#!/usr/bin/env bash
cat > /dev/null
[ "$1" != x509 ] || echo "notAfter=Jan  1 00:00:00 2090 GMT"
EOF
# Today is $FAKE_DAY; every other question goes to the real `date`.
cat > "$T/bin/date" <<EOF
#!/usr/bin/env bash
if [ "\$*" = "-u +%Y%m%d" ]; then echo "\$FAKE_DAY"; else exec $(command -v date) "\$@"; fi
EOF
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" FAKE_ANSWERS="$T/answers" FAKE_DAY=20270131

run() { # what, wanted exit code, wanted "name result code" of the shop check, answers…
  local what=$1 want=$2 line=$3 code=0; shift 3
  printf '%s\n' "$@" > "$T/answers"
  bash "$HERE/check.sh" shop.example > "$T/out" || code=$?
  if [ "$code" = "$want" ] && [ "$(wc -l < "$T/out")" = 5 ] &&
    [ "$(sed -n 2p "$T/out" | cut -f1-3 | tr '\t' ' ')" = "$line" ]; then echo "ok   $what"
  else echo "FAIL $what (exit $code)"; cat "$T/out"; exit 1; fi
}

run "all well" 0 "shop-status ok 200" "/api/status 200 0.1"
run "a part behind the shop is down" 1 "shop-status fail 503" "/api/status 503 2.1"
run "the shop does not answer" 1 "shop-status fail 000" "/api/status 000 15"
run "the answer is too slow" 1 "shop-status fail 200" "/api/status 200 9.5"
run "an older release without the address" 0 "cart-summary ok 200" "/api/status 404 0.1"
run "an older release that is down" 1 "cart-summary fail 503" \
  "/api/status 404 0.1" "/api/cart/summary 503 0.2"
FAKE_DAY=20270201
run "after the last day of the fallback" 1 "shop-status fail 404" "/api/status 404 0.1"
run "all well after that day" 0 "shop-status ok 200" "/api/status 200 0.1"
