#!/bin/zsh
# Stop the local demo servers started by tools/local-demo/start.sh. Data (DB, index) is kept.
BACKEND_PORT=${DEMO_BACKEND_PORT:-9200}
STORE_PORT=${DEMO_STORE_PORT:-3200}
for port in $BACKEND_PORT $STORE_PORT; do
  pids=$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)
  [[ -n "$pids" ]] && kill $pids && echo "stopped :$port"
done
true
