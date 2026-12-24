#!/usr/bin/env bash
# Keeps the container logs of ONE installation for 7 days (#31). Docker keeps them by size only
# (10 MB x 5 per container) and drops them with the container, so every release would start empty.
#
#   infra/scripts/keep-logs.sh <env-dir>     (disk-alert.sh runs it every 15 minutes, deploy.sh
#                                             just before it replaces the containers)
#
# Appends what is new since the last run to <env-dir>/container-logs/<service>.<date>.log, each
# line with its time. Earlier days are compressed; files older than 7 days are deleted. The folder
# stays under KEEP_LOGS_MB (default 1000), and Caddy's logs under half of it, so that a flood of
# visits does not push out the others: over it the oldest files go first, and if today's files alone
# are over it, nothing is added until the next day. Nothing is added either with less than 1 GB free.
# Only the deploy user can read it: Caddy's log has visitors' IP addresses
# (docs/runbooks/maintenance.md).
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
find "$DIR" -maxdepth 1 -type f \( -name '*.log*' -o -name 'since.*' \) -mtime +6 -delete
find "$DIR" -maxdepth 1 -type f -name '*.log' ! -name "*.$today.log" -exec gzip -f {} +

# room <MB> <name pattern>: deletes the oldest compressed files until these files are under <MB>.
# Fails when today's files alone are over it.
room() {
  local size oldest
  while :; do
    size=$(find "$DIR" -maxdepth 1 -type f -name "$2" -printf '%k\n' | awk '{ n += $1 } END { print n + 0 }')
    [ "$size" -gt $(($1 * 1024)) ] || return 0
    oldest=$(find "$DIR" -maxdepth 1 -type f -name "$2.gz" -printf '%T@ %p\n' | sort -n | awk 'NR == 1 { $1 = ""; print substr($0, 2) }')
    [ -n "$oldest" ] || return 1
    rm -f "$oldest"
  done
}
say() { echo "$(date -u +%FT%TZ) $*"; }

caddy=yes
room $((MAX_MB / 2)) 'caddy.*' || { caddy=no; say "today's Caddy log is over $((MAX_MB / 2)) MB: nothing added to it"; }
room "$MAX_MB" '*' || { say "container logs of today are over $MAX_MB MB: nothing added"; exit 0; }
# One run copies some hundred MB at most (Docker keeps 50 MB per container).
if [ "$(df -Pk "$DIR" | awk 'NR == 2 { print $4 }')" -lt 1048576 ]; then
  say "less than 1 GB free: container logs not saved"
  exit 0
fi

# Each container has its own "since", moved on only when its lines are in the file: an interrupted
# or failed run neither loses nor repeats lines. A Docker that does not answer is given up on.
# --foreground: a caller's own time limit then ends `docker logs` too.
failed=0
containers=$(timeout --foreground -k 5 20 docker ps -a \
  --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
  --format '{{.ID}} {{.Label "com.docker.compose.service"}}')
while read -r id service; do
  [ -n "$service" ] || continue
  if [ "$service" = caddy ] && [ "$caddy" = no ]; then continue; fi
  now=$(date -u +%FT%TZ)
  since=()
  if [ -s "$DIR/since.$id" ]; then since=(--since "$(cat "$DIR/since.$id")"); fi
  if timeout --foreground -k 5 60 docker logs --timestamps ${since[@]+"${since[@]}"} --until "$now" "$id" \
    > "$DIR/part" 2>&1 < /dev/null; then
    cat "$DIR/part" >> "$DIR/$service.$today.log"
    echo "$now" > "$DIR/since.$id"
  else
    # Removed in between, or no answer: go on with the others; the next run tries again.
    say "the log of $service could not be read"
    failed=1
  fi
done <<< "$containers"
rm -f "$DIR/part"
exit "$failed"
