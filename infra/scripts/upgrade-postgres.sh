#!/usr/bin/env bash
# Move one installation's databases to the Postgres version of a release, on the server, as the
# deploy user. Runbook, with times and what can be lost: docs/runbooks/postgres-upgrade.md.
#
#   infra/scripts/upgrade-postgres.sh <env-dir> <version>         move the data and deploy <version>
#   infra/scripts/upgrade-postgres.sh <env-dir> --back            later: back to the old version
#   infra/scripts/upgrade-postgres.sh <env-dir> --remove-unused   delete a volume the shop left
#
# The data is copied (pg_dump | pg_restore) into a new volume. The old volume is only read and
# stays as it is: it is the way back. Until the new version is compared, started and tested the
# shop stays closed, without Medusa's worker and the CMS's jobs, so going back then loses nothing,
# and the script does that by itself. Once the shop was opened it never does.
# Production needs the owner's approval before this runs.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

usage() { echo "usage: $0 <env-dir> <version> | --back | --remove-unused" >&2; exit 2; }
[ $# -eq 2 ] || usage
ENV_DIR=$(cd "$1" && pwd)
ENV_FILE="$ENV_DIR/.env"
REPO_DIR=$(cd "$(dirname "$0")/../.." && pwd)
SCRIPTS="$REPO_DIR/infra/scripts"
LOG="$ENV_DIR/deploy.log"
DIE_LOG=$LOG
RECORD="$ENV_DIR/postgres-upgrade" # "<from release> <to release> <time the shop opened on it>"
load_env "$ENV_FILE"
P=${COMPOSE_PROJECT_NAME:?set in $ENV_FILE}
: "${DOMAIN:?set in $ENV_FILE}" "${POSTGRES_PASSWORD:?set in $ENV_FILE}"

log() { echo "$(date -u +%FT%TZ) $*" | tee -a "$LOG" || true; }
# After a lost connection the terminal is gone: the way back must not fail on writing to it.
keep_output() { echo 2> /dev/null || exec >> "$ENV_DIR/deploy-output.log" 2>&1; }

# As in deploy.sh.
release_dir() { echo "$ENV_DIR/releases/$1"; }
fetch_release() {
  local dir
  dir=$(release_dir "$1")
  [ -d "$dir/infra" ] && return 0
  git -C "$REPO_DIR" fetch --quiet --tags origin
  git -C "$REPO_DIR" rev-parse --verify --quiet "refs/tags/$1" > /dev/null || die "tag $1 not found"
  mkdir -p "$dir"
  git -C "$REPO_DIR" archive "refs/tags/$1" infra | tar -x -C "$dir"
}
compose() {
  local v=$1; shift
  RELEASE="$v" docker compose -p "$P" -f "$(release_dir "$v")/infra/compose.prod.yaml" --env-file "$ENV_FILE" "$@"
}

container() { docker ps -qf "label=com.docker.compose.project=$P" -f "label=com.docker.compose.service=postgres"; }
sql() { # <container> <database> <query>
  docker exec -e PGOPTIONS="-c search_path=pg_catalog" "$1" psql -U postgres -d "$2" -v ON_ERROR_STOP=1 -AtqX -c "$3"
}
set_state() { # <volume, without the project> <state>
  # Written beside it and renamed: a full disk must not leave an empty mark. One at a time, by name; one
  # that a crash left behind goes first. On the disk before this returns: the shop opens next, and a
  # power cut must not take back which database has its orders.
  docker rm -f "$P-postgres-mark" > /dev/null 2>&1 || true
  docker run --rm --name "$P-postgres-mark" --network none -v "${P}_$1:/files" --entrypoint sh "$IMAGE" \
    -c 'echo "$1" > /files/upgrade-state.new && sync /files/upgrade-state.new && mv /files/upgrade-state.new /files/upgrade-state && sync /files' sh "$2"
}
# After a power cut the newest files can be empty or gone, unless they were forced to the disk.
on_disk() { sync "$@" "$ENV_DIR" 2> /dev/null || log "  ⚠ could not be forced to the disk: $*"; } # <files in the env folder>
confirm() { # <what is asked for> <the answer that goes on>
  local answer
  read -r -p "$1: " answer || true
  [ "$answer" = "$2" ] || die "Cancelled. Nothing was changed."
}

# Of the shop's programs that run now. Not of a CMS that is switched off: cms-shop.sh stopped it.
restart_policy() { # <policy>
  local label=com.docker.compose service ids
  for service in medusa-server medusa-worker storefront storefront-cms cloudflared; do
    ids=$(docker ps -q -f "label=$label.project=$P" -f "label=$label.service=$service") || return 1
    [ -z "$ids" ] || xargs docker update --restart "$1" <<< "$ids" > /dev/null || return 1
  done
}
# After every start of the shop, whichever version: containers that Compose did not make new.
shop_restarts() {
  restart_policy always \
    || log "  ⚠ the shop's programs may not start again by themselves after Docker or the server restarts: docker update --restart always <container> (docker ps)"
}
# The shop's pages answer "back in a few minutes" (Caddy); everything that writes is stopped. api.
# and admin. answer an error meanwhile: payment companies and couriers send their messages again.
# They stay down when the server restarts meanwhile (compose.prod.yaml has `restart: always`): the old
# worker and server would write into the old database. shop_restarts puts it back.
close_shop() { # <version>
  restart_policy unless-stopped
  MAINTENANCE=on compose "$1" up -d --no-deps --wait caddy
  compose "$1" --profile storefront --profile cms stop -t 60 storefront storefront-cms medusa-worker medusa-server
}
# Both versions of Postgres have the same name for the shop's programs. One that is still alive, a
# migration after a lost connection above all, would go on in the old database once that starts. So
# before that nothing of the shop may be left but Postgres, Redis, Meilisearch and Caddy.
writers() {
  local label=com.docker.compose service
  docker ps -aq -f "label=$label.project=$P" -f "label=$label.oneoff=True" || return 1
  for service in medusa-server medusa-worker storefront storefront-cms; do
    docker ps -aq -f "label=$label.project=$P" -f "label=$label.service=$service" || return 1
  done
}
# Looks again after a moment: Docker may still be starting one that was asked for before the stop.
remove_writers() {
  local ids clean=0 _
  timeout -k 5 20 "$SCRIPTS/keep-logs.sh" "$ENV_DIR" >> "$LOG" 2>&1 || true
  for _ in $(seq 20); do
    if ! ids=$(writers); then clean=0
    elif [ -n "$ids" ]; then clean=0; sort -u <<< "$ids" | xargs docker rm -f > /dev/null 2>&1 || true
    else clean=$((clean + 1)); [ "$clean" -lt 2 ] || return 0; fi
    sleep "${WRITERS_WAIT:-2}"
  done
  log "✖ THE SHOP STAYS CLOSED: programs of the shop could not be removed, and they could write into the old database: $(writers | sort -u | tr '\n' ' ')"
  log "  First remove them (docker rm -f, then docker ps -a), only then: $SCRIPTS/deploy.sh $ENV_DIR $1"
  return 1
}
stop_postgres() { # <container>: time for a clean shutdown (Docker's own 10 s may be too short)
  docker stop -t 300 "$1" > /dev/null
  [ "$(docker inspect -f '{{.State.ExitCode}}' "$1")" = 0 ] || die "Postgres did not shut down cleanly"
}

VERSION=$2
CURRENT=$(cat "$ENV_DIR/current-release" 2> /dev/null) || die "no $ENV_DIR/current-release: nothing is installed here"
IMAGE=$(compose_postgres_image "$(release_dir "$CURRENT")/infra/compose.prod.yaml")
[ -n "$IMAGE" ] || die "cannot read the Postgres image of $CURRENT"
# The same lock as deploy.sh: never two of them at once.
exec 9> "$ENV_DIR/deploy.lock"
flock -n 9 || die "a deploy or an upgrade of $ENV_DIR is still running (tail -f $LOG). Nothing was changed"
LIVE=$(live_postgres "$IMAGE") || die "could not read the database files' versions"
[[ $LIVE =~ ^[0-9]+\ postgres-data ]] || die "cannot tell which Postgres volume the shop uses (${LIVE:-none found}): docs/runbooks/postgres-upgrade.md"
FROM_MAJOR=${LIVE%% *}
FROM_VOLUME=${LIVE#* }
# The record of the upgrade the shop's data went through last. The power can go between the mark
# `live` and $RECORD: then the line written before the mark counts, if it is about this Postgres.
SINCE_FILE=$RECORD
if ! cmp -s "$RECORD.next" "$RECORD" && { read -r _ to _ < "$RECORD.next"; } 2> /dev/null \
  && [ "$(postgres_major "$(compose_postgres_image "$(release_dir "$to")/infra/compose.prod.yaml" 2> /dev/null)")" = "$FROM_MAJOR" ]; then
  SINCE_FILE=$RECORD.next
fi

# --- Delete a volume the shop no longer uses ---
if [ "$VERSION" = --remove-unused ]; then
  mapfile -t unused < <(docker volume ls -q -f "name=^${P}_postgres-data" | grep -vxF "${P}_$FROM_VOLUME" || true)
  echo "The shop's data is in ${P}_$FROM_VOLUME (Postgres $FROM_MAJOR), since $(cut -d' ' -f3 "$SINCE_FILE" 2> /dev/null || echo "the installation")."
  [ "${#unused[@]}" -gt 0 ] || { echo "There is no other Postgres volume."; exit 0; }
  [ -n "$(container)" ] || die "Postgres is not running: check the shop first"
  docker inspect -f '{{range .Mounts}}{{.Name}} {{end}}' "$(container)" | grep -qF "${P}_$FROM_VOLUME " \
    || die "the running Postgres does not use ${P}_$FROM_VOLUME: check the shop first"
  printf 'Not used: %s\n' "${unused[@]}"
  echo "Deleting one cannot be undone. Without the volume of the older version there is no --back any more, only the backups."
  read -r -p "Type the full name of the volume to delete: " answer || true
  printf '%s\n' "${unused[@]}" | grep -qxF "${answer:-}" || die "Cancelled. Nothing was changed."
  docker volume rm "$answer" > /dev/null
  log "deleted the unused Postgres volume $answer"
  exit 0
fi

# --- Back to the older version, after the shop has been open on the new one ---
if [ "$VERSION" = --back ]; then
  { read -r BACK_TO MOVED_TO SINCE < "$SINCE_FILE"; } 2> /dev/null || die "no upgrade is recorded in $RECORD"
  old_image=$(compose_postgres_image "$(release_dir "$BACK_TO")/infra/compose.prod.yaml")
  [ "$(postgres_major "$old_image")" -lt "$FROM_MAJOR" ] || die "the shop's data is in Postgres $FROM_MAJOR already"
  # current-release can still name the old release (power cut or full disk right behind the mark). If
  # this stops half-way, the release that fits the shop's data is opened again, never the old one.
  [ "$(postgres_major "$IMAGE")" = "$FROM_MAJOR" ] || CURRENT=$MOVED_TO
  # A broken database may be the reason to go back: without an answer from it this goes on. Its
  # volume stays, so nothing in it is lost for good.
  PG=$(container)
  LOST="$ENV_DIR/orders-since-postgres-upgrade-$(date -u +%Y%m%dT%H%M%SZ).txt"
  orders="from public.\"order\" where created_at >= '$SINCE'::timestamptz"
  count=$([ -z "$PG" ] || sql "$PG" medusa "select count(*) $orders" 2> /dev/null) || true
  cat << EOF
This starts $BACK_TO again with the data from before the upgrade ($SINCE).
LOST for the shop: everything since then. ${count:-An unknown number of} orders, and every payment, customer account,
stock and price change, setting, review and CMS text made since. A backup of it is made first if the database answers, and
the volume ${P}_$FROM_VOLUME stays, but nothing of it comes back into the shop by itself.
The numbers of those orders go to $LOST
EOF
  confirm "Type the project name ($P) to continue" "$P"
  log "going back from $CURRENT (Postgres $FROM_MAJOR) to $BACK_TO"
  STAGE=before
  on_exit_back() {
    [ "$STAGE" != done ] || return 0
    trap '' INT TERM HUP
    set +e
    keep_output
    if [ "$STAGE" = before ]; then
      log "✖ stopped before anything was changed: opening $CURRENT again"
      clear_half_made
      compose "$CURRENT" up -d --wait --wait-timeout 300 || log "✖ it did not start: $SCRIPTS/deploy.sh $ENV_DIR $CURRENT"
      shop_restarts
    elif [ "$STAGE" = marking ]; then
      log "✖ THE SHOP STAYS CLOSED: ${P}_$FROM_VOLUME could not be marked as left, and two databases must not both count as the shop's. Is the disk full? Repair it, then run this again: $0 $ENV_DIR --back. If that says the data is in Postgres $(postgres_major "$old_image") already, the mark was written: $SCRIPTS/deploy.sh $ENV_DIR $BACK_TO"
    elif [ "$STAGE" = after ]; then
      log "✖ $BACK_TO is not running yet. Its data is untouched. Next: $SCRIPTS/deploy.sh $ENV_DIR $BACK_TO"
    fi
    exit 1
  }
  trap on_exit_back EXIT
  trap 'exit 130' INT TERM HUP
  close_shop "$CURRENT"
  if [ -n "$count" ]; then (umask 077; sql "$PG" medusa "select 'order ' || coalesce(display_id::text, '-') || ' ' || id || ' ' || to_char(created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' $orders order by created_at" > "$LOST")
  else log "  ⚠ the database does not answer: look for the orders since $SINCE in the staff order emails"; LOST="(none written)"; fi
  if [ -z "$PG" ] || ! BACKUP_VERIFY=yes "$SCRIPTS/backup.sh" "$ENV_DIR" "predeploy-back-to-$BACK_TO" | tee -a "$LOG"; then
    log "  ⚠ no backup of the newer data: it is only in the volume ${P}_$FROM_VOLUME. Do not delete that one"
  fi
  if [ -n "$PG" ]; then (stop_postgres "$PG") || log "  ⚠ Postgres $FROM_MAJOR did not shut down cleanly"; fi
  STAGE=marking
  set_state "$FROM_VOLUME" left
  STAGE=after
  echo "$BACK_TO" > "$ENV_DIR/current-release"
  echo "$CURRENT" > "$ENV_DIR/previous-release"
  mv "$SINCE_FILE" "$RECORD.undone"
  rm -f "$RECORD.next"
  on_disk "$ENV_DIR/current-release" "$ENV_DIR/previous-release"
  remove_writers "$BACK_TO" || { STAGE=said; exit 1; }
  clear_half_made
  compose "$BACK_TO" up -d --wait --wait-timeout 300 --remove-orphans
  STAGE=done
  shop_restarts
  check_outside 200 || log "  ✖ the shop does not answer from outside: check the tunnel"
  log "✔ $BACK_TO is live again with the data of $SINCE. Rebuild search now (docs/runbooks/search-reindex.md); orders to enter again: $LOST"
  exit 0
fi

# --- The upgrade ---
case "$VERSION" in -*) usage ;; esac
fetch_release "$VERSION"
compose "$VERSION" config --quiet
IMAGE=$(compose_postgres_image "$(release_dir "$VERSION")/infra/compose.prod.yaml")
TO_MAJOR=$(postgres_major "$IMAGE")
TO_VOLUME="postgres-data-$TO_MAJOR"
NEW="$P-postgres-upgrade" # the container that fills the new volume; the shop never reaches it
[ "$TO_MAJOR" -gt "$FROM_MAJOR" ] || die "the shop's data is in Postgres $FROM_MAJOR and $VERSION brings $TO_MAJOR: nothing to move. Use deploy.sh"
grep -qE "^ +- $TO_VOLUME:/var/lib/postgresql\$" "$(release_dir "$VERSION")/infra/compose.prod.yaml" \
  || die "$VERSION does not keep its data in $TO_VOLUME"

# deploy.sh stops at this too, but then the shop is already closed.
problem=$(docker_version_problem "$(docker compose version --short 2> /dev/null)" \
  "$(docker version --format '{{.Server.Version}}' 2> /dev/null)") || die "$problem. Nothing was changed"
log "Postgres $FROM_MAJOR to $TO_MAJOR on $P: $CURRENT to $VERSION. Checks first, the shop stays open"
OLD=$(container)
[ -n "$OLD" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$OLD")" = healthy ] || die "Postgres is not running and healthy"
docker inspect -f '{{range .Mounts}}{{.Name}} {{end}}' "$OLD" | grep -qF "${P}_$FROM_VOLUME " || die "the running Postgres does not use ${P}_$FROM_VOLUME"
stopped=$(compose "$CURRENT" ps -a --format '{{.Service}} {{.State}} {{.Health}}' | grep -vE ' running (healthy)?$' || true)
[ -z "$stopped" ] || die "not everything runs: $stopped. Repair the shop first"
case "$(read_volume "$IMAGE" "$TO_VOLUME" upgrade-state)" in
  "" | copying | ready) ;; # nothing there, or a copy that never was the shop's
  *) die "${P}_$TO_VOLUME holds data the shop once used: look at it, then delete it with $0 $ENV_DIR --remove-unused" ;;
esac
# What this script does not carry over: none of our installations has any of it.
[ -z "$(sql "$OLD" postgres "select name from pg_file_settings where sourcefile like '%postgresql.auto.conf'")" ] || die "settings made with ALTER SYSTEM: put them in the compose file first"
[ "$(sql "$OLD" postgres "select count(*) from pg_class where oid >= 16384")" = 0 ] || die "the database \"postgres\" holds tables: move them first"
[ "$(sql "$OLD" postgres "select count(*) from pg_tablespace")" = 2 ] || die "there are extra tablespaces"
left=$(sql "$OLD" postgres "select string_agg(datname, ' ') from pg_database where datname ~ '^(medusa|payload)_(before|restore)_' or (not datallowconn and datname <> 'template0')")
[ -z "$left" ] || die "data from before a restore is still here: $left. Check that nobody needs it, then delete it (docs/runbooks/restore.md, step 9)"
DBS=$(sql "$OLD" postgres "select datname from pg_database where not datistemplate and datname <> 'postgres' order by datname")
while read -r db; do [[ $db =~ ^[a-z_][a-z0-9_]*$ ]] || die "a database has an unusual name: $db"; done <<< "$DBS"
# The new files, once more the same for its log, and 1 GB to spare. Images come on top.
need=$(($(sql "$OLD" postgres "select sum(pg_database_size(datname)) / 1024 from pg_database" | cut -d. -f1) * 2 + 1024 * 1024))
free=$(docker exec "$OLD" sh -c 'df -Pk "$PGDATA"' | awk 'NR == 2 { print $4 }')
log "  disk: $((free / 1024)) MB free, $((need / 1024)) MB needed"
[ "$free" -gt "$need" ] || die "not enough free disk space"
# deploy.sh stops for these two as well, but then the shop is already closed: the admin without
# Cloudflare Access while staff have no two-factor, and products Medusa 2.25 hides.
problem=$(admin_off_check sql "$OLD") || die "$problem"
[ -z "$problem" ] || log "$problem"
read_ok=yes
hidden=$(docker exec -i -e PGOPTIONS="-c search_path=pg_catalog -c default_transaction_read_only=on" "$OLD" \
  psql -U postgres -d medusa -v ON_ERROR_STOP=1 -v key="${MEDUSA_PUBLISHABLE_KEY:-}" -Atq -f - \
  < "$(release_dir "$VERSION")/infra/postgres/shop-visibility.sql" 2> /dev/null) || read_ok=no
[ -n "${MEDUSA_PUBLISHABLE_KEY:-}" ] || read_ok=no
problem=$(shop_visibility_problem "$hidden" "$read_ok") || die "$problem"
[ -z "$problem" ] || log "$problem"
echo "The shop will be closed for a few minutes (docs/runbooks/postgres-upgrade.md)."
confirm "Type the project name ($P) to continue" "$P"

PHASE=open
copied=false
opened_at=""
# Only after the volume is marked `live`: that mark decides which database is the shop's, for
# deploy.sh too. These files follow it, and a full disk must not stop the opening for them.
record_opened() {
  [ -n "$opened_at" ] || opened_at=$(date -u +%FT%TZ)
  { echo "$CURRENT $VERSION $opened_at" > "$RECORD" \
    && echo "$VERSION" > "$ENV_DIR/current-release" \
    && echo "$CURRENT" > "$ENV_DIR/previous-release" \
    && on_disk "$RECORD" "$ENV_DIR/current-release" "$ENV_DIR/previous-release" \
    && rm -f "$RECORD.next"; } \
    || log "  ⚠ $RECORD, current-release or previous-release could not be written: is the disk full? They must say \"$CURRENT $VERSION $opened_at\", \"$VERSION\" and \"$CURRENT\""
}
# Every way out of this script before the end comes through here, a lost connection too.
on_exit() {
  local code=$?
  [ "$PHASE" != done ] || return 0
  trap '' INT TERM HUP
  set +e
  keep_output
  docker rm -f "$NEW" "$P-postgres-mark" > /dev/null 2>&1
  if [ "$PHASE" = open ]; then
    log "✖ stopped before the shop was closed (exit $code): nothing was changed, $CURRENT keeps running"
    exit 1
  fi
  # Never back by itself once the shop was opened: orders, payments and jobs are then on the new
  # version only. It finishes the opening instead and leaves --back to a person.
  if [ "$PHASE" = opened ]; then
    record_opened
    if compose "$VERSION" up -d --wait --wait-timeout 300; then
      log "⚠ stopped after the shop was opened (exit $code): it stays on $VERSION with Postgres $TO_MAJOR. All containers were started: check the shop now"
    else
      log "✖ $VERSION is not fully running. The shop's data is in Postgres $TO_MAJOR and stays there. Next: $SCRIPTS/deploy.sh $ENV_DIR $VERSION"
    fi
    shop_restarts
    log "  It does not go back by itself any more. Back, without everything new since the opening: $0 $ENV_DIR --back"
    exit 1
  fi
  log "✖ the upgrade failed (exit $code): going back to $CURRENT on Postgres $FROM_MAJOR"
  # An unfinished copy goes: a full disk may be the reason, and the old version needs space to start.
  if [ "$copied" = true ]; then set_state "$TO_VOLUME" copying
  else docker volume rm "${P}_$TO_VOLUME" > /dev/null || log "  ⚠ the unfinished copy ${P}_$TO_VOLUME could not be deleted"; fi
  remove_writers "$CURRENT" || exit 1
  # The last look before the old version starts: never with a copy that counts as the shop's.
  state=$(read_volume "$IMAGE" "$TO_VOLUME" upgrade-state) || state=unreadable
  case "$copied $state" in
    "true copying" | "true ready" | "false copying" | "false ready" | "false ") ;;
    *" live")
      record_opened
      log "✖ THE SHOP STAYS CLOSED: ${P}_$TO_VOLUME is marked as the shop's data and that could not be undone. It is complete and compared, and nothing was opened yet. Is the disk full? Repair it, then open the shop on Postgres $TO_MAJOR: $SCRIPTS/deploy.sh $ENV_DIR $VERSION"
      exit 1 ;;
    *)
      log "✖ THE SHOP STAYS CLOSED: the mark in ${P}_$TO_VOLUME cannot be read ($state), so nothing says which database is the shop's. Repair Docker or the disk, then: $SCRIPTS/deploy.sh $ENV_DIR $CURRENT (it looks at the mark first)"
      exit 1 ;;
  esac
  rm -f "$RECORD.next"
  clear_half_made
  if compose "$CURRENT" up -d --wait --wait-timeout 300 --remove-orphans; then
    shop_restarts
    log "✔ back on $CURRENT with Postgres $FROM_MAJOR and all data as it was when the shop closed. The shop was closed for $((SECONDS - closed_at)) s"
  else
    log "✖ $CURRENT did not start either. The data is untouched in ${P}_$FROM_VOLUME. Next: $SCRIPTS/deploy.sh $ENV_DIR $CURRENT"
  fi
  exit 1
}
trap on_exit EXIT
trap 'exit 130' INT TERM HUP

compose "$VERSION" pull --quiet
log "backup, read back to the end"
BACKUP_VERIFY=yes "$SCRIPTS/backup.sh" "$ENV_DIR" "predeploy-$VERSION" | tee -a "$LOG"

# The new Postgres, beside the old one and unknown to the shop, with an empty data folder.
docker rm -f "$NEW" > /dev/null 2>&1 || true
if [ -n "$(docker volume ls -q -f "name=^${P}_$TO_VOLUME\$")" ]; then
  docker volume rm "${P}_$TO_VOLUME" > /dev/null # a copy that never was the shop's (checked above)
fi
# Nothing is forced to the disk while it fills (a busy disk needs minutes for the thousands of small
# files one by one): that happens once, below, before the copy counts as ready.
# The labels Compose gives its volumes, so that it takes this one as its own.
docker volume create --label "com.docker.compose.project=$P" --label "com.docker.compose.volume=$TO_VOLUME" "${P}_$TO_VOLUME" > /dev/null
set_state "$TO_VOLUME" copying
export POSTGRES_PASSWORD
docker run -d --name "$NEW" --network "${P}_default" -e POSTGRES_PASSWORD -v "${P}_$TO_VOLUME:/var/lib/postgresql" "$IMAGE" \
  postgres -c fsync=off -c full_page_writes=off -c maintenance_work_mem=128MB > /dev/null
in_new() { docker exec -e PGOPTIONS="-c search_path=pg_catalog" "$NEW" sh -c "set -eo pipefail; export PGPASSWORD=\"\$POSTGRES_PASSWORD\"; $1"; }
# Over TCP: the image's first start answers on the socket before it is ready.
for _ in $(seq 60); do in_new 'pg_isready -q -h 127.0.0.1 -U postgres' 2> /dev/null && break; sleep 1; done
in_new 'psql -h postgres -U postgres -Atqc "select 1" > /dev/null' || die "POSTGRES_PASSWORD in $ENV_FILE does not open the running Postgres"

outside_before=$(outside_status)
closed_at=$SECONDS
PHASE=closed
log "closing the shop"
close_shop "$CURRENT"
others="select count(*) from pg_stat_activity where backend_type = 'client backend' and pid <> pg_backend_pid()"
for _ in $(seq 15); do [ "$(sql "$OLD" postgres "$others")" = 0 ] && break; sleep 1; done
nobody_connected() { [ "$(sql "$OLD" postgres "$others")" = 0 ] || die "something is connected to the database of the closed shop"; }
nobody_connected

log "copying the data"
in_new "pg_dumpall -h postgres -U postgres --globals-only | grep -v '^CREATE ROLE postgres;\$' | psql -U postgres -d postgres -v ON_ERROR_STOP=1 -qX > /dev/null"
# The databases themselves, empty, with their settings.
for db in $DBS; do
  in_new "pg_dump -h postgres -U postgres -Fc --create --schema-only $db | pg_restore -U postgres -d postgres --create -L /dev/null --exit-on-error"
done
# Who may do what with each database, Postgres's own two as well (payload-shop.sql closes them).
sql "$OLD" postgres "select format('REVOKE ALL ON DATABASE %I FROM PUBLIC;', datname) from pg_database where datname <> 'template0'
  union all select format('GRANT %s ON DATABASE %I TO %s;', a.privilege_type, d.datname, coalesce(quote_ident(r.rolname), 'PUBLIC'))
  from pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a left join pg_roles r on r.oid = a.grantee
  where d.datname <> 'template0' and a.grantee <> d.datdba" \
  | docker exec -i "$NEW" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -qX
for db in $DBS; do
  # A dump leaves out who owns an extension. Medusa made its own, and restore.sh, which works as
  # that role, may only replace what the role owns.
  sql "$OLD" "$db" "select format('SET ROLE %I; CREATE EXTENSION %I WITH SCHEMA %I; RESET ROLE;', pg_get_userbyid(extowner), extname, nspname)
    from pg_extension e join pg_namespace n on n.oid = extnamespace where extname <> 'plpgsql' order by e.oid" \
    | docker exec -i "$NEW" psql -U postgres -d "$db" -v ON_ERROR_STOP=1 -qX
  in_new "pg_dump -h postgres -U postgres -Fc $db | pg_restore -U postgres -d $db --exit-on-error"
done
in_new 'vacuumdb -U postgres --all --analyze-only --quiet'

log "comparing old and new"
WORK=$(mktemp -d)
for db in $DBS; do
  for side in "old $OLD" "new $NEW"; do
    docker exec -i -e PGOPTIONS="-c search_path=pg_catalog -c default_transaction_read_only=on" "${side#* }" \
      psql -U postgres -d "$db" -v ON_ERROR_STOP=1 -AtqX -f - < "$(release_dir "$VERSION")/infra/postgres/fingerprint.sql" > "$WORK/${side%% *}"
  done
  # Names and numbers only: neither side holds a value of a row or a password.
  diff "$WORK/old" "$WORK/new" > "$WORK/diff" || { head -20 "$WORK/diff" | cut -c1-300 | tee -a "$LOG"; rm -r "$WORK"; die "$db is not the same on both sides"; }
  log "  ✔ $db: $(grep -c '^rows|' "$WORK/new") tables with $(awk -F'|' '/^rows\|/ { n += $3 } END { print n + 0 }' "$WORK/new") rows, $(grep -c '^sequence|' "$WORK/new" || true) sequences, extensions, roles, rights, settings and collation are the same"
done
rm -r "$WORK"

stop_postgres "$NEW"
docker rm "$NEW" > /dev/null
docker run --rm --network none -u postgres -v "${P}_$TO_VOLUME:/var/lib/postgresql" --entrypoint sh "$IMAGE" \
  -c 'initdb --sync-only --sync-method=syncfs -D "$PGDATA"' > /dev/null || die "the copy could not be written to the disk"
nobody_connected
stop_postgres "$OLD"
set_state "$TO_VOLUME" ready
copied=true

log "starting $VERSION, still closed to visitors"
# DEPLOY_SESSION: not in a session of its own, or it would go on while this script goes back.
DEPLOY_SESSION=1 DEPLOY_CLOSED=yes "$SCRIPTS/deploy.sh" "$ENV_DIR" "$VERSION"

# Still "closed": if the mark cannot be written, everything goes back. No program that takes orders or
# jobs starts on the new version before its volume is marked.
opened_at=$(date -u +%FT%TZ)
echo "$CURRENT $VERSION $opened_at" > "$RECORD.next"
on_disk "$RECORD.next"
set_state "$TO_VOLUME" live
PHASE=opened
record_opened
log "opening the shop, with the worker and the CMS's jobs"
compose "$VERSION" up -d --wait --wait-timeout 300
shop_restarts
closed_for=$((SECONDS - closed_at))
check_outside "$outside_before" || die "not reachable from outside any more"
# The worker has no health check: one that fails at its start is started again and again.
sleep "${WORKER_WAIT:-30}"
[ "$(docker inspect -f '{{.State.Status}} {{.RestartCount}}' "$(compose "$VERSION" ps -aq medusa-worker)")" = "running 0" ] \
  || die "medusa-worker does not keep running: no emails and no courier status until it does (dc logs medusa-worker)"
# check_outside only warns when nothing answers. Here that is no good end: something changed since
# the smoke test. Postgres and Redis first, the likelier cause.
compose "$VERSION" exec -T medusa-server node -e \
  "fetch('http://127.0.0.1:9000/ready',{signal:AbortSignal.timeout(20000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
  || die "the shop is open but its database or Redis does not answer (dc ps, dc logs postgres)"
if [ "$outside_before" = 200 ]; then
  for _ in $(seq 6); do outside=$(outside_status); [ "$outside" != 200 ] || break; sleep 5; done
  [ "$outside" = 200 ] || die "the shop is open but does not answer from outside (${outside:-no answer})"
fi
PHASE=done
log "✔ $P runs $VERSION on Postgres $TO_MAJOR; the shop was closed for $closed_for s"
log "  The old data stays in ${P}_$FROM_VOLUME. Back to it: $0 $ENV_DIR --back (loses what is new since now)."
log "  After about two weeks without trouble: $0 $ENV_DIR --remove-unused"
