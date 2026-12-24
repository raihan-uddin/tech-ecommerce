#!/usr/bin/env bash
# Keeps the container logs of ONE installation for 7 days (#31). Docker keeps them by size only
# (10 MB x 5 per container) and drops them with the container, so every release would start empty.
#
#   infra/scripts/keep-logs.sh <env-dir>     (disk-alert.sh runs it every 15 minutes, deploy.sh
#                                             just before it replaces the containers)
#
# Appends what is new since the last run to <env-dir>/container-logs/<service>.<date>.log, each
# line with its time. Earlier days are compressed; files older than 7 days are deleted. The folder
# stays under KEEP_LOGS_MB (default 1000): over it the oldest files go first, and
# if today's files alone are over it, nothing is added until the next day. Only the deploy user can
# read it: Caddy's log has visitors' IP addresses (docs/runbooks/maintenance.md).
# Search all days: zgrep -h <text> <env-dir>/container-logs/caddy.*
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ $# -eq 1 ] || { echo "usage: $0 <env-dir>" >&2; exit 2; }
ENV_DIR=$(cd "$1" && pwd)
load_env "$ENV_DIR/.env"
: "${COMPOSE_PROJECT_NAME:?}"
MAX_MB=${KEEP_LOGS_MB:-1000}
[[ $MAX_MB =~ ^[1-9][0-9]*$ ]] || die "KEEP_LOGS_MB must be a whole number above 0"
DIR="$ENV_DIR/container-logs"

umask 077
mkdir -p "$DIR"
# One run at a time (cron and a deploy): two would write the same lines twice.
exec 9< "$DIR"
flock -w 60 9 || die "another run is still going"

today=$(date +%F)
find "$DIR" -maxdepth 1 -type f -name '*.log*' -mtime +7 -delete
find "$DIR" -maxdepth 1 -type f -name '*.log' ! -name "*.$today.log" -exec gzip -f {} +

over() { [ "$(du -sk "$DIR" | cut -f1)" -gt $((MAX_MB * 1024)) ]; }
if over; then
  while over && oldest=$(find "$DIR" -maxdepth 1 -type f -name '*.log.gz' -printf '%T@ %p\n' \
    | sort -n | head -n 1 | cut -d' ' -f2-) && [ -n "$oldest" ]; do rm -f "$oldest"; done
  if over; then
    echo "$(date -u +%FT%TZ) container logs of today are over $MAX_MB MB: nothing added"
    exit 0
  fi
fi

now=$(date -u +%FT%TZ)
since=()
if [ -s "$DIR/since" ]; then since=(--since "$(cat "$DIR/since")"); fi
docker ps -a --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
  --format '{{.ID}} {{.Label "com.docker.compose.service"}}' > "$DIR/containers"
while read -r id service; do
  [ -n "$service" ] || continue
  # A container removed in between has no log any more: go on with the others.
  docker logs --timestamps ${since[@]+"${since[@]}"} --until "$now" "$id" \
    >> "$DIR/$service.$today.log" 2>&1 < /dev/null || true
done < "$DIR/containers"
echo "$now" > "$DIR/since"
