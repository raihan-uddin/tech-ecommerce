#!/usr/bin/env bash
# Deploy one release to one installation, on the server, as the deploy user.
#
#   infra/scripts/deploy.sh <env-dir> <version> [--first-install]
#   e.g. ~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-prod v0.1.0
#
# <env-dir> holds the env file (.env), and receives releases/<version>/ (the infra/ folder of
# that tag), deploy.log and deploy-output.log (everything the last run printed). Images come from GHCR (built by .github/workflows/release.yml).
# Steps: tunnel check, database version check -> pull -> pre-deploy backup -> data services -> migrate -> audit log owner role -> with the
# CMS on: its container and the shop's role in its database (cms-shop.sh) -> up --wait -> smoke
# test -> the API from outside; on failure the previous release is started again (database
# rollback = restore the pre-deploy dump, README).
# Production needs the owner's approval before this runs.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
# shellcheck source=cms-shop.sh
. "$(dirname "$0")/cms-shop.sh"

usage() { echo "usage: $0 <env-dir> <version> [--first-install]" >&2; exit 2; }
[ $# -ge 2 ] || usage
ENV_DIR=$(cd "$1" && pwd)

if [ -z "${DEPLOY_SESSION:-}" ]; then
  # One deploy at a time per installation. The lock goes when the last process with it ends.
  exec 9> "$ENV_DIR/deploy.lock"
  flock -n 9 || die "another deploy of $ENV_DIR is still running (tail -f $ENV_DIR/deploy.log). Nothing was changed"
  # The rest runs in a session of its own: a lost SSH connection (or Ctrl+C) must not stop it in the
  # middle of the switch or of a roll back, with the shop off (issue 1897). `tee -p` goes on with
  # the file when the terminal is gone. A first install prints keys: those go to no file. The exit
  # code is deploy.sh's own, whatever happens to that file, and the last line of deploy.log.
  output="$ENV_DIR/deploy-output.log"
  [ "${3:-}" != "--first-install" ] || output=/dev/null
  # shellcheck disable=SC2016
  DEPLOY_SESSION=1 setsid bash -c \
    'bash "$@" 2>&1 < /dev/null | (umask 077; exec tee -p "$0"); code=${PIPESTATUS[0]}
     echo "$(date -u +%FT%TZ) deploy.sh ended, exit code $code" >> "$2/deploy.log"; exit "$code"' \
    "$output" "$0" "$ENV_DIR" "${@:2}" &
  session=$!
  trap 'echo; echo "The deploy GOES ON without this terminal. Follow it: tail -f $ENV_DIR/deploy.log"
        echo "To stop it on purpose: pkill -TERM -s $session   (docs/runbooks/deploy.md, \"Stop a deploy\")"; exit 130' INT
  wait "$session" && exit 0 || exit $?
fi

VERSION=$2
CMS_SHOP=false  # set by cms_for_shop; a roll back may come before it
FIRST_INSTALL=false
[ "${3:-}" = "--first-install" ] && FIRST_INSTALL=true

ENV_FILE="$ENV_DIR/.env"
REPO_DIR=$(cd "$(dirname "$0")/../.." && pwd)
SCRIPTS="$REPO_DIR/infra/scripts"
LOG="$ENV_DIR/deploy.log"
DIE_LOG=$LOG
# yes = started by upgrade-postgres.sh, which has just made the backup: everything but the tunnel is
# started and tested, so no visitor and no webhook reaches the new database before the script has
# decided to keep it. It opens the shop, or goes back, itself.
CLOSED=${DEPLOY_CLOSED:-no}
load_env "$ENV_FILE"
: "${COMPOSE_PROJECT_NAME:?set in $ENV_FILE}" "${DOMAIN:?set in $ENV_FILE}"
# Without it `medusa db:migrate` tries TLS to any host but localhost, Postgres (no TLS, never
# published) refuses, and Medusa reports only "Knex: Timeout acquiring a connection". The
# running server does not use TLS either way, so the mistake shows up at migrate time only.
[[ ${DATABASE_URL:-} == *[?\&]sslmode=disable* ]] \
  || die "DATABASE_URL in $ENV_FILE must end in ?sslmode=disable (see production.env.example)"

# A full disk must not end the script here: a rollback still has to start the previous release.
log() { echo "$(date -u +%FT%TZ) $*" | tee -a "$LOG" || true; }

# After every stop: one line that says what runs now and what to do (issue 1948). `state` is what
# this run did: nothing -> data (only Postgres, Redis, Meilisearch) -> switch -> live, or after
# `rollback`: data-back, back, back-failed, no-way-back, other-postgres. Whether the shop itself ran before is not
# known here, so before the switch it only says that the shop was not touched.
state=nothing
say_state() { # <exit code>
  [ "$1" != 0 ] && [ "$CLOSED" = no ] || return 0
  local say same="Fix what is said above, then run the same command again"
  local cause="Do not try $VERSION again before the cause is found: look at the lines above"
  local current="$SCRIPTS/deploy.sh $ENV_DIR ${PREVIOUS:-$VERSION}"
  local untouched="The shop's own containers were not touched: the shop is as it was before this command"
  case "$state" in
    said) return 0 ;; # the error said it all, and "run the same command again" would be wrong
    nothing) say="Nothing was changed. $same" ;;
    data) say="$untouched. $same. Is the shop off? Then run: $current" ;;
    data-back) say="$untouched. $cause. Is the shop off? Then run: $current" ;;
    back) say="The shop runs $PREVIOUS again. $cause" ;;
    live) say="The shop runs $VERSION. Look at the lines above" ;;
    no-way-back) say="⚠⚠⚠ THE SHOP MAY BE OFF. Run this now: $current   Does it fail again? See docs/runbooks/rollback.md" ;;
    other-postgres) say="⚠⚠⚠ THE SHOP IS CLOSED. $PREVIOUS cannot open the shop's data. Repair the cause (the lines above), then run: $SCRIPTS/deploy.sh $ENV_DIR $VERSION   See docs/runbooks/postgres-upgrade.md" ;;
    *) say="⚠⚠⚠ THE SHOP MAY BE OFF. Run this now: $current" ;;
  esac
  if [ "$FIRST_INSTALL" = true ] && [ -z "${PREVIOUS:-}" ]; then
    say="The shop does not run yet. $same"
  fi
  # To the file first: after a stop on purpose nobody reads the output any more.
  say="$(date -u +%FT%TZ) → $say"
  echo "$say" >> "$LOG" || true
  echo "$say" || true
}
trap 'say_state $?' EXIT
trap 'exit 143' TERM  # stopped on purpose: with this the line comes too

# The infra/ folder of the release itself, so compose files always match the images.
release_dir() { echo "$ENV_DIR/releases/$1"; }
fetch_release() {
  local v=$1 dir
  dir=$(release_dir "$v")
  [ -d "$dir/infra" ] && return 0
  git -C "$REPO_DIR" fetch --quiet --tags origin
  git -C "$REPO_DIR" rev-parse --verify --quiet "refs/tags/$v" >/dev/null \
    || { echo "✖ tag $v not found" >&2; exit 1; }
  mkdir -p "$dir"
  git -C "$REPO_DIR" archive "refs/tags/$v" infra | tar -x -C "$dir"
}

compose() {
  local v=$1; shift
  RELEASE="$v" docker compose -p "$COMPOSE_PROJECT_NAME" \
    -f "$(release_dir "$v")/infra/compose.prod.yaml" --env-file "$ENV_FILE" "$@"
}

# HTTP status of <host><path> through Caddy, inside the Docker network, as the tunnel reaches it.
http_status() { # <version> <host> <path> [extra wget args]
  local v=$1 host=$2 path=$3; shift 3
  compose "$v" exec -T caddy wget -S -q -O /dev/null --header "Host: $host" "$@" \
    "http://127.0.0.1:8080$path" 2>&1 | awk '/HTTP\/[0-9.]+ [0-9]+/ { for (i = 1; i <= NF; i++) if ($i ~ /^HTTP\//) code = $(i + 1) } END { print code }'
}

expect() { # <version> <expected status, or several as 200|302> <host> <path> [extra wget args]
  local v=$1 want=$2 host=$3 path=$4 got; shift 4
  got=$(http_status "$v" "$host" "$path" "$@")
  if [[ -n $got && "|$want|" == *"|$got|"* ]]; then log "  ✔ $host$path → $got"; else log "  ✖ $host$path → ${got:-no answer}, expected $want"; return 1; fi
}

# True when Caddy passed the request to the storefront, whatever status it answered: the
# storefront sends a Content-Security-Policy on every response, its 404 included, and Caddy's own
# `respond 404` on the shop host has none. (Caddy's Via header is stripped, so it cannot tell.)
# Asked from medusa-server with Node: busybox wget in the Caddy image prints no headers when the
# answer is an error status, and the storefront answers this check with its own 404.
proxied() { # <version> <host> <path>
  compose "$1" exec -T medusa-server node -e "require('node:http').get(
    { host: 'caddy', port: 8080, path: process.argv[2], headers: { host: process.argv[1] } },
    (r) => process.exit(r.headers['content-security-policy'] ? 0 : 1),
  ).on('error', () => process.exit(1))" "$2" "$3"
}

# Private R2 bucket (security review M4): no r2.dev URL, no custom domain. R2's S3 endpoint
# refuses unsigned requests even for public buckets, so only the Cloudflare API can tell.
check_private_bucket() { # <version>
  local v=$1
  [ -n "${S3_PRIVATE_BUCKET:-}" ] || return 0
  if [ -n "${R2_PRIVATE_PUBLIC_URL:-}" ]; then
    log "  ✖ R2_PRIVATE_PUBLIC_URL is set: the private bucket must have no public URL"; return 1
  fi
  if [ -z "${CF_ACCOUNT_ID:-}" ] || [ -z "${CF_R2_READ_TOKEN:-}" ]; then
    log "  ⚠⚠⚠ MANUAL CHECK NEEDED: private bucket $S3_PRIVATE_BUCKET was NOT verified."
    log "  ⚠⚠⚠ In Cloudflare → R2 → $S3_PRIVATE_BUCKET → Settings: Public access (r2.dev) DISABLED and NO custom domain."
    log "  ⚠⚠⚠ Or set CF_ACCOUNT_ID and CF_R2_READ_TOKEN (read-only) so deploy checks it."
    return 0
  fi
  # Runs with node from the backend image; the token goes in on stdin.
  if printf '%s' "$CF_R2_READ_TOKEN" | docker run --rm -i --network bridge \
      --security-opt no-new-privileges:true --cap-drop ALL \
      -v "$SCRIPTS/check-r2-private.mjs:/check-r2-private.mjs:ro" --entrypoint node \
      "$IMAGE_REGISTRY/backend:$v" /check-r2-private.mjs "$CF_ACCOUNT_ID" "$S3_PRIVATE_BUCKET" \
      >> "$LOG" 2>&1; then
    log "  ✔ private bucket $S3_PRIVATE_BUCKET: public access disabled, no custom domain"
  else
    log "  ✖ private bucket $S3_PRIVATE_BUCKET is public or could not be checked (see above)"; return 1
  fi
}

smoke_test() {
  local v=$1 ok=0
  expect "$v" 200 "api.$DOMAIN" /health || ok=1
  # The admin must never be reachable on the public API host.
  expect "$v" 404 "api.$DOMAIN" /app || ok=1
  expect "$v" 404 "api.$DOMAIN" /admin/users || ok=1
  expect "$v" 404 "api.$DOMAIN" /auth/user/emailpass || ok=1
  expect "$v" 404 "api.$DOMAIN" /auth/session || ok=1
  # admin.: 403 without a valid Cloudflare Access token, or its own logins with ADMIN_ACCESS=off
  # (smoke_admin in lib.sh).
  smoke_admin "$v" || ok=1
  # Local-file exports are never public (security review M4). Caddy's allow-list refuses
  # /static/* on admin. too.
  expect "$v" 404 "api.$DOMAIN" /static/private-smoke-test.csv || ok=1
  check_private_bucket "$v" || ok=1
  # The CMS (Payload: /cms, /cms/api) and /admin, /api are never served on the shop host...
  expect "$v" 404 "$DOMAIN" /cms || ok=1
  expect "$v" 404 "$DOMAIN" /cms/api/users/login || ok=1
  expect "$v" 404 "$DOMAIN" /admin || ok=1
  expect "$v" 404 "$DOMAIN" /api/users/login || ok=1
  expect "$v" 404 "$DOMAIN" /api/graphql || ok=1
  # ...but look-alike product handles are (they must reach the storefront, not Caddy's 404).
  # (Not while the maintenance page is on: Caddy then answers for the storefront.)
  if [[ ",${COMPOSE_PROFILES:-}," == *,storefront,* && "${MAINTENANCE:-off}" != on ]]; then
    if proxied "$v" "$DOMAIN" /apiary; then log "  ✔ $DOMAIN/apiary → storefront"
    else log "  ✖ $DOMAIN/apiary was blocked by Caddy, expected the storefront"; ok=1; fi
    # The container healthcheck checks the process only (issue 1306): a page must render too.
    expect "$v" 200 "$DOMAIN" / || ok=1
  fi
  # Readiness (Postgres + Redis) is internal only: checked inside the medusa-server container.
  if compose "$v" exec -T medusa-server node -e \
    "fetch('http://127.0.0.1:9000/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    log "  ✔ medusa-server /ready (internal)"
  else
    log "  ✖ medusa-server /ready (internal)"; ok=1
  fi
  return $ok
}

# Warm-up after a good deploy (issue 1455): a new container starts with an empty page and data
# cache, so the first shopper on each page would wait for its first render. GET only, one at a
# time, bounded: /, /bn, one 404, the first WARM_CATEGORIES category pages and WARM_PRODUCTS product pages
# of the child sitemaps the index (/sitemap.xml) lists (warm-up.mjs, read by node from stdin).
# Through Caddy inside the Docker network, as the smoke test. At most 10 s a page, 60 s a
# sitemap and WARM_TIMEOUT seconds (300) in all. Never fails the deploy. While the shop reads the
# CMS also every info page.
warm_up() { # <version>
  local v=$1
  [[ ",${COMPOSE_PROFILES:-}," == *,storefront,* && "${MAINTENANCE:-off}" != on ]] || return 0
  log "warm-up (GET, one at a time)"
  # compose() spelled out: `timeout` cannot run a shell function.
  RELEASE="$v" timeout "${WARM_TIMEOUT:-300}" docker compose -p "$COMPOSE_PROJECT_NAME" \
    -f "$(release_dir "$v")/infra/compose.prod.yaml" --env-file "$ENV_FILE" \
    exec -T medusa-server node --input-type=module - http://caddy:8080 "$DOMAIN" \
    "${WARM_CATEGORIES:-10}" "${WARM_PRODUCTS:-20}" "$CMS_SHOP" < "$SCRIPTS/warm-up.mjs" 2>&1 \
    | tee -a "$LOG" || log "  ⚠ warm-up did not finish"
}

# First install: Meilisearch keys scoped to the products index. The public key can only search.
create_meili_keys() {
  local v=$1 name actions
  for spec in 'search-only key for the storefront (MEILI_SEARCH_KEY)|["search"]' \
    'indexing key for the backend (MEILI_ADMIN_KEY)|["search","documents.*","indexes.*","settings.*","tasks.get"]'; do
    name=${spec%%|*}
    actions=${spec#*|}
    echo "→ $name:"
    # The master key goes to curl on stdin (-H @-), not on the command line.
    printf 'Authorization: Bearer %s\n' "$MEILI_MASTER_KEY" \
      | compose "$v" exec -T meilisearch curl -fsS -X POST http://127.0.0.1:7700/keys -H @- \
        -H 'Content-Type: application/json' \
        --data "{\"description\":\"$name\",\"actions\":$actions,\"indexes\":[\"products\"],\"expiresAt\":null}"
    echo
  done
}

# The server's jobs, once per installation, idempotent (existing lines for this env dir are
# replaced): nightly backup at 02:00 server time (Asia/Dhaka), the 5-minute log watch (#29), the
# hourly missing-backup check (#27) and the 15-minute disk watch (#31), which also keeps the cron
# logs to 7 days.
install_cron() {
  local job s=$SCRIPTS e=$ENV_DIR old
  old=$(crontab -l 2>/dev/null || true)
  for job in backup log-alerts backup-freshness disk-alert; do
    old=$(grep -vF "$s/$job.sh $e " <<< "$old" || true)
  done
  { if [ -n "$old" ]; then echo "$old"; fi
    echo "0 2 * * * $s/backup.sh $e nightly >> $e/backup.log 2>&1"
    echo "*/5 * * * * $s/log-alerts.sh $e >> $e/log-alerts.log 2>&1"
    echo "30 * * * * $s/backup-freshness.sh $e >> $e/backup-freshness.log 2>&1"
    echo "*/15 * * * * $s/disk-alert.sh $e >> $e/disk-alert.log 2>&1"; } | crontab -
  log "cron installed: nightly backup, log alerts every 5 minutes, missing-backup check every hour, disk watch every 15 minutes"
}

# The first run of --first-install ends here (issue 1898): the shop cannot show a page before it has
# its keys, and those are only made in this run. Prints what to do and the next command.
stop_for_keys() { # <version> <missing keys> <publishable key>
  log "first install, step 1 of 2 done: database, first admin, store set-up and cron jobs. The shop is NOT running yet"
  warn_mfa_key "$ENV_FILE"
  echo
  echo "Now, in $ENV_FILE (and in the vault):"
  echo "  1. Set $2."
  if [[ $2 == *PUBLISHABLE* ]]; then echo "     MEDUSA_PUBLISHABLE_KEY=$3"; fi
  if [[ $2 == *MEILI* ]]; then echo "     The Meilisearch keys are the two \"key\" values above, in the order they were printed."; fi
  echo "  2. Delete the values of BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD."
  echo "Then run step 2:"
  echo "  $SCRIPTS/deploy.sh $ENV_DIR $1 --first-install"
}

PREVIOUS=$(cat "$ENV_DIR/current-release" 2>/dev/null || true)
log "deploy $VERSION to $COMPOSE_PROJECT_NAME (previous: ${PREVIOUS:-none}, first install: $FIRST_INSTALL)"
[ "$CLOSED" = yes ] || log "  closing this window does not stop it. To stop it on purpose: pkill -TERM -s $(ps -o sid= -p $$ | tr -d ' ')"

# Cloudflare Access check at the origin (#676): refuse placeholder or malformed values here, with
# a clear message, instead of a stack whose admin answers 403 to everyone (it fails closed).
check_access_env() {
  local team=${CF_ACCESS_TEAM_DOMAIN:-} aud=${CF_ACCESS_AUD:-}
  [[ -n $team && $team != change-me ]] \
    || die "CF_ACCESS_TEAM_DOMAIN in $ENV_FILE is not set (infra/README.md §5a)"
  [[ $aud != change-me && $aud =~ ^[A-Za-z0-9]{16,128}(,[A-Za-z0-9]{16,128})*$ ]] \
    || die "CF_ACCESS_AUD in $ENV_FILE must be the Access application AUD tag(s), comma separated, no spaces (infra/README.md §5a)"
}

# The audit log owned by its own DB role, the app role limited to INSERT and SELECT (#669):
# infra/postgres/audit-owner.sql as the Postgres superuser, after every migration run.
# Idempotent, changes nothing that is already right. Every superuser psql here runs with
# search_path=pg_catalog, so nothing the app role created can stand in for a built-in.
audit_owner_setup() { # <version>
  local app
  app=$(db_app_role) || return 1
  compose "$1" exec -T -e PGOPTIONS="-c technova.audit_app_role=$app -c search_path=pg_catalog" \
    postgres psql -U postgres -d medusa -v ON_ERROR_STOP=1 --single-transaction -q -f - \
    < "$(release_dir "$1")/infra/postgres/audit-owner.sql"
}

# The newest link of the audit hash chain, for deploy.log ("seq=<n> hash=<sha256>", or "none");
# compared with the nightly R2 export's head file (docs/runbooks/audit-db-role.md).
audit_chain_head() { # <version>
  compose "$1" exec -T -e PGOPTIONS="-c search_path=pg_catalog" postgres \
    psql -U postgres -d medusa -v ON_ERROR_STOP=1 -Atq -c "select coalesce((select 'seq=' || a.chain_seq || ' hash=' || a.hash from public.audit_entry a where a.chain_seq is not null order by a.chain_seq desc limit 1), 'none')"
}

# cloudflared and Caddy have a small network of their own (issue 1846). Checked before anything
# changes: its range is free, and the tunnel sends every hostname to Caddy. Not for a release from
# before that network.
check_tunnel() { # <version>
  local v=$1 nets problem targets found=0
  grep -q TUNNEL_NET "$(release_dir "$v")/infra/compose.prod.yaml" || return 0
  nets=$(
    docker network ls -q | xargs -r docker network inspect \
      -f '{{$n := .Name}}{{range .IPAM.Config}}{{$n}} {{.Subnet}}{{"\n"}}{{end}}' || true
    { ip -4 route show 2>/dev/null || true; } | awk '$1 ~ /^[0-9]/ { print "route", $1 }'
  )
  problem=$(tunnel_net_problem "${COMPOSE_PROJECT_NAME}_tunnel" <<< "$nets") || die "$problem"
  targets=$({ compose "$v" logs --no-log-prefix --no-color cloudflared 2>/dev/null || true; } \
    | tunnel_other_targets) || found=$?
  case $found in
    0) log "  ✔ every public hostname of the tunnel goes to http://caddy:8080" ;;
    1) die "the tunnel sends a public hostname to: ${targets//$'\n'/, }. In Cloudflare → Zero Trust → Networks → Tunnels → Public hostnames, set every one to http://caddy:8080, then deploy again (infra/README.md §2). Already changed? Start cloudflared first: its log then shows the new list" ;;
    *) log "  ⚠⚠⚠ MANUAL CHECK NEEDED: cloudflared's log does not show the tunnel's hostnames."
       log "  ⚠⚠⚠ In Cloudflare → Zero Trust → Networks → Tunnels → Public hostnames, every one must go to http://caddy:8080." ;;
  esac
}

# The release's Postgres and Meilisearch can open the files that are there. Checked before anything
# changes: a wrong version would stop the shop. Files are read with the release's own Postgres image, read only.
check_data_versions() { # <version>
  local v=$1 file image meili live meili_files problem
  file="$(release_dir "$v")/infra/compose.prod.yaml"
  image=$(compose_postgres_image "$file")
  meili=$(sed -nE 's/^ +image: getmeili\/meilisearch:v([0-9.]+).*/\1/p' "$file")
  live=$(live_postgres "$image") \
    && meili_files=$(read_volume "$image" meili-data data.ms/VERSION version) \
    || die "could not read which versions the database files are from. Nothing was changed"
  # upgrade-postgres.sh runs this deploy on the copy it has just compared.
  if [ "$CLOSED" = yes ] && [ "$(read_volume "$image" "postgres-data-$(postgres_major "$image")" upgrade-state)" = ready ]; then
    live=$(postgres_major "$image")
  fi
  problem=$(data_version_problem "${live%% *}" "$(postgres_major "$image")" "$meili_files" "$meili" \
    "$SCRIPTS/upgrade-postgres.sh $ENV_DIR $v") || { state=said; die "$problem"; }
}

# An old Docker stops a new release, but never the way back to an older one (or the same again).
problem=$(docker_version_problem "$(docker compose version --short 2>/dev/null)" \
  "$(docker version --format '{{.Server.Version}}' 2>/dev/null)") || {
  if [ -n "$PREVIOUS" ] && [ "$(printf '%s\n' "$PREVIOUS" "$VERSION" | sort -V | tail -n 1)" = "$PREVIOUS" ]; then
    log "  ⚠⚠⚠ $problem. This will probably fail and start $PREVIOUS again. Update Docker first"
  else
    die "$problem. Nothing was changed"
  fi
}
fetch_release "$VERSION"
check_access_env
warn_mfa_key "$ENV_FILE"
compose "$VERSION" config --quiet
check_tunnel "$VERSION"
check_data_versions "$VERSION"
# Closed: upgrade-postgres.sh pulled them while the shop was open. Not again now: a slow or failing
# registry would only keep the shop closed.
[ "$CLOSED" = yes ] || compose "$VERSION" pull --quiet

take_backup() {
  log "pre-deploy backup"
  "$SCRIPTS/backup.sh" "$ENV_DIR" "predeploy-$VERSION"
}

# Container logs are gone with the container: save them first (#31). Never stops a deploy.
keep_logs() { # <seconds it may take>
  timeout -k 5 "$1" "$SCRIPTS/keep-logs.sh" "$ENV_DIR" >> "$LOG" 2>&1 \
    || log "  ⚠ the container logs were not saved (infra/scripts/keep-logs.sh)"
}

# <what failed> [only these services]
rollback() {
  log "✖ $VERSION failed: $1"
  [ "${CLOSED:-no}" = no ] || exit 1
  shift
  # The shop may be down: nothing about the logs may stop or hold up the way back.
  keep_logs 20 2>/dev/null || true
  state=no-way-back
  # current-release may still name the release from before upgrade-postgres.sh, when that was cut off
  # just after it marked the new volume. That release has a Postgres volume of its own, with the old
  # data: every order since would be hidden. check_data_versions saw that $VERSION's has the shop's.
  local old new
  { old=$(postgres_major "$(compose_postgres_image "$(release_dir "$PREVIOUS")/infra/compose.prod.yaml")") || old=""
    new=$(postgres_major "$(compose_postgres_image "$(release_dir "$VERSION")/infra/compose.prod.yaml")") || new=""; } 2>/dev/null
  if [ -n "$old" ] && [ -n "$new" ] && [ "$old" != "$new" ]; then
    state=other-postgres
    log "✖ $PREVIOUS is not started: it uses Postgres $old, and the shop's data is in Postgres $new. The shop stays closed"
    compose "$VERSION" stop cloudflared || log "  ⚠ the tunnel could not be stopped: visitors may reach $VERSION"
    exit 1
  fi
  if [ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$VERSION" ]; then
    log "starting previous release $PREVIOUS again"
    clear_half_made
    if compose "$PREVIOUS" up -d --wait --remove-orphans "$@"; then
      if [ $# = 0 ]; then state=back; else state=data-back; fi
    else
      log "✖ previous release did not come up either"
      state=back-failed
    fi
    if [ "${CMS_SHOP:-false}" != false ]; then cms_rolled_back "$PREVIOUS"; fi
    # Only a reminder, so after the start and bounded: the failed release may still hold a lock on
    # the table. compose() spelled out: `timeout` cannot run a shell function.
    off=$(RELEASE="$PREVIOUS" timeout -k 5 "${CMS_COUNT_TIMEOUT:-10}" docker compose -p "$COMPOSE_PROJECT_NAME" \
      -f "$(release_dir "$PREVIOUS")/infra/compose.prod.yaml" --env-file "$ENV_FILE" \
      exec -T -e PGOPTIONS="-c statement_timeout=5000 -c search_path=pg_catalog" postgres \
      psql -U postgres -d payload -Atqc 'select count(*) from public.users where disabled' \
      < /dev/null 2>/dev/null || true)
    note=$(cms_switched_off_note "$off" "$PREVIOUS")
    if [ -n "$note" ]; then log "$note"; fi
    if [ "${CMS_SHOP:-false}" != false ]; then cms_shop_note "$PREVIOUS"; fi
  fi
  exit 1
}

# The backup comes before the first change. Only when Postgres does not run (first install, or a
# server that was off) it has to be started for it.
backup_due=true
{ [ "$FIRST_INSTALL" = false ] && [ "$CLOSED" = no ]; } || backup_due=false
running=$(compose "$VERSION" ps -q --status running postgres) \
  || die "could not see whether Postgres runs. Nothing was changed"
if [ "$backup_due" = true ] && [ -n "$running" ]; then
  take_backup
  backup_due=false
fi

clear_half_made

# Data services first. A release makes Postgres new (its init script is mounted from the release's
# folder, or the image changed): the old shop still serves and is without its database for some
# seconds. If they do not come up, it gets its own ones back; nothing else was touched yet.
data=(postgres redis meilisearch)
state=switch
compose "$VERSION" up -d --wait --wait-timeout 300 "${data[@]}" \
  || rollback "the database, Redis or Meilisearch did not start" "${data[@]}"
state=data
if [ "$backup_due" = true ]; then take_backup; fi

# Medusa's admin without Cloudflare Access (ADMIN_ACCESS=off): refuse while staff cannot enrol
# two-factor, a staff account has no two-factor, or the CMS has no account (admin_off_problem).
if ! admin_access_on; then
  psql_n() { compose "$VERSION" exec -T postgres psql -U postgres -d "$1" -Atqc "$2" 2>/dev/null || true; }
  cms_users=$(psql_n payload 'select count(*) from users')
  no_mfa=$(psql_n medusa "select count(*) from \"user\" u where u.deleted_at is null and not exists (
    select 1 from auth_identity ai join auth_mfa_factor f on f.auth_identity_id = ai.id
    where ai.app_metadata->>'user_id' = u.id and ai.deleted_at is null
      and f.status = 'enabled' and f.deleted_at is null)")
  problem=$(admin_off_problem "$cms_users" "$no_mfa") || die "$problem"
  if [ -n "$problem" ]; then log "$problem"; fi
fi

# Published products (and subcategories) the shop would leave out: read only, before the migrations
# and before the shop's own containers change. Stops for products (shop_visibility_problem in lib.sh).
if [ "$FIRST_INSTALL" = false ]; then
  read_ok=yes
  hidden=$(compose "$VERSION" exec -T -e PGOPTIONS="-c default_transaction_read_only=on" postgres \
    psql -U postgres -d medusa -v ON_ERROR_STOP=1 -v key="${MEDUSA_PUBLISHABLE_KEY:-}" -Atq -f - \
    < "$(release_dir "$VERSION")/infra/postgres/shop-visibility.sql" 2>/dev/null) || read_ok=no
  # Without the storefront's key every product would look hidden.
  [ -n "${MEDUSA_PUBLISHABLE_KEY:-}" ] || read_ok=no
  problem=$(shop_visibility_problem "$hidden" "$read_ok") || die "$problem"
  if [ -n "$problem" ]; then log "$problem"; fi
fi

log "medusa migrations"
migrated=$(mktemp)
if ! compose "$VERSION" run --rm --no-deps medusa-server medusa db:migrate 2>&1 | tee "$migrated"; then
  # Medusa's own lock, in Redis. Never removed here: another migration may really be running.
  ! grep -q "Failed to acquire lock" "$migrated" \
    || log "  ⚠ a migration that was stopped earlier left its lock in Redis, for up to 60 minutes. Wait, or see docs/runbooks/deploy.md, \"Failed to acquire lock\""
  rm -f "$migrated"
  die "the migrations failed"
fi
rm -f "$migrated"
# Payload migrations join here once the storefront image exists (apps/storefront, #15).

log "audit log owner role (#669)"
audit_owner_setup "$VERSION" \
  || log "  ⚠⚠⚠ audit log owner setup FAILED: the app still works, but its DB role can change the audit log. Fix and run it again (docs/runbooks/audit-db-role.md)."
log "  audit chain head: $(audit_chain_head "$VERSION" 2>/dev/null || echo unknown)"

if [ "$FIRST_INSTALL" = true ] && { [ -z "${MEILI_SEARCH_KEY:-}" ] || [ -z "${MEILI_ADMIN_KEY:-}" ]; }; then
  log "creating Meilisearch keys (printed below, not logged)"
  create_meili_keys "$VERSION"
fi

# Not again in step 2, when the two lines are still there: the account exists.
if [ "$FIRST_INSTALL" = true ] && [ -n "${BOOTSTRAP_ADMIN_EMAIL:-}" ] \
  && [ "$(compose "$VERSION" exec -T postgres psql -U postgres -d medusa -Atqc 'select count(*) from public."user"' < /dev/null)" = 0 ]; then
  log "first admin user (then delete BOOTSTRAP_* from $ENV_FILE)"
  # Lower case, as the admin's invites store an address: the login finds it only as it is stored.
  compose "$VERSION" run --rm --no-deps medusa-server \
    medusa user -e "${BOOTSTRAP_ADMIN_EMAIL,,}" -p "$BOOTSTRAP_ADMIN_PASSWORD"
fi

if [ "$FIRST_INSTALL" = true ]; then
  install_cron  # before anything below can stop the install
  missing="" key=""
  # Only while the shop has no key: later, a second seed could bring back what staff have removed.
  # The first admin becomes the Owner.
  if [ -z "${MEDUSA_PUBLISHABLE_KEY:-}" ]; then
    log "store set-up (seed)"
    seeded=$(compose "$VERSION" run --rm --no-deps medusa-server medusa exec ./src/scripts/seed-store.js 2>&1) \
      && key=$(grep -oE 'pk_[0-9a-f]+' <<< "$seeded" | tail -n 1) \
      || { echo "$seeded" >&2; die "the store set-up failed (above). Fix it and run the same command again"; }
  fi
  for name in MEDUSA_PUBLISHABLE_KEY MEILI_SEARCH_KEY MEILI_ADMIN_KEY; do
    if [ -z "${!name:-}" ]; then missing="${missing:+$missing, }$name"; fi
  done
  if [ -n "$missing" ]; then
    stop_for_keys "$VERSION" "$missing" "$key"
    exit 0
  fi
fi

# Closed (upgrade-postgres.sh): nothing may act for the shop before it is opened. A job that ran now
# would be gone, or run twice, if the upgrade goes back. The CMS only migrates its database.
if [ "${CLOSED:-no}" = yes ]; then export PAYLOAD_JOBS=off; fi
cms_for_shop "$VERSION"  # cms-shop.sh: sets CMS_SHOP
[ "${CLOSED:-no}" = no ] || [ "$CMS_SHOP" != failed ] || die "the shop cannot read the CMS"

keep_logs 120
outside_before=$(outside_status)
state=switch
not_yet=()
if [ "${CLOSED:-no}" = yes ]; then
  not_yet=(--scale cloudflared=0 --scale medusa-worker=0)
  check_outside() { :; } # nobody gets in yet: upgrade-postgres.sh looks from outside itself
  warm_up() { :; }
  # Compose starts the new Caddy, without the maintenance page, before it takes the old tunnel away.
  compose "$VERSION" rm -sf cloudflared || die "the tunnel could not be stopped"
fi
cms_stop_off  # cms-shop.sh: only while the CMS is switched off
compose "$VERSION" up -d --wait --wait-timeout 300 --remove-orphans "${not_yet[@]}" || rollback "containers not healthy"
if [ "$CMS_SHOP" = true ]; then cms_signal_shop "$VERSION"; fi
log "smoke test"
smoke_test "$VERSION" || rollback "smoke test failed"
check_outside "$outside_before" || rollback "not reachable from outside any more"
warm_up "$VERSION"

state=live
if [ "$CLOSED" = no ]; then # else upgrade-postgres.sh writes them, once the new volume is the shop's
  echo "$VERSION" > "$ENV_DIR/current-release"
  if [ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$VERSION" ]; then echo "$PREVIOUS" > "$ENV_DIR/previous-release"; fi
fi

warn_mfa_key "$ENV_FILE"  # again: the first one is far up the screen by now
log "✔ $VERSION is live on $COMPOSE_PROJECT_NAME$([ "${CLOSED:-no}" = no ] || echo ", still closed to visitors")"
cms_shop_note "$VERSION"
cms_storage_note
