#!/bin/zsh
# Start the local demo set up by tools/local-demo/setup.sh. Logs go to tools/local-demo/.logs/.
set -euo pipefail
export PATH=/opt/homebrew/bin:$PATH

ROOT=${0:A:h:h:h}
cd "$ROOT"
CLIENT=${CLIENT:-tmebd}
BACKEND_PORT=${DEMO_BACKEND_PORT:-9200}
STORE_PORT=${DEMO_STORE_PORT:-3200}
LOGS="$ROOT/tools/local-demo/.logs"
mkdir -p "$LOGS"

echo "== backend + admin on :$BACKEND_PORT"
(cd apps/backend && nohup pnpm dev > "$LOGS/backend.log" 2>&1 &)
for _ in {1..60}; do
  curl -s -o /dev/null -m 3 "http://localhost:$BACKEND_PORT/health" && break
  sleep 3
done
curl -sf -o /dev/null "http://localhost:$BACKEND_PORT/health" || { echo "backend did not start, see $LOGS/backend.log"; exit 1; }

echo "== storefront on :$STORE_PORT"
# `next start` like CI (the standalone server.js is for Docker).
(cd apps/storefront && CLIENT=$CLIENT nohup pnpm exec next start -p "$STORE_PORT" > "$LOGS/storefront.log" 2>&1 &)
for _ in {1..30}; do
  [[ $(curl -s -o /dev/null -w '%{http_code}' -m 10 "http://localhost:$STORE_PORT/") == 200 ]] && break
  sleep 2
done

for p in / /cctv-camera /bn /about /account/login; do
  printf '%-16s %s\n' "$p" "$(curl -s -o /dev/null -w '%{http_code}' -m 30 "http://localhost:$STORE_PORT$p")"
done
echo
echo "Storefront: http://localhost:$STORE_PORT   (Bangla: /bn)"
echo "Admin:      http://localhost:$BACKEND_PORT/app"
echo "Stop with:  tools/local-demo/stop.sh"
echo "Note: storefront.log starts with a warning that \"next start\" does not work with"
echo "\"output: standalone\". It can be ignored: the build is served (CI starts it the same way);"
echo "the standalone server is only for the Docker image."
