#!/usr/bin/env bash
# Deploy one release to one installation, on the server, as the deploy user.
#
#   infra/scripts/deploy.sh <env-dir> <version> [--first-install]
#   e.g. ~/tech-ecommerce/infra/scripts/deploy.sh /srv/tmebd-prod v0.1.0
#
# <env-dir> holds the env file (.env), and receives releases/<version>/ (the infra/ folder of
# that tag) and deploy.log. Images come from GHCR (built by .github/workflows/release.yml).
# Steps: pre-deploy backup -> pull -> migrate -> up --wait -> smoke test; on failure the
# previous release is started again (database rollback = restore the pre-deploy dump, README).
# Production needs the owner's approval before this runs.
set -euo pipefail

usage() { echo "usage: $0 <env-dir> <version> [--first-install]" >&2; exit 2; }
[ $# -ge 2 ] || usage
ENV_DIR=$(cd "$1" && pwd)
VERSION=$2
FIRST_INSTALL=false
[ "${3:-}" = "--first-install" ] && FIRST_INSTALL=true

ENV_FILE="$ENV_DIR/.env"
REPO_DIR=$(cd "$(dirname "$0")/../.." && pwd)
SCRIPTS="$REPO_DIR/infra/scripts"
LOG="$ENV_DIR/deploy.log"
[ -f "$ENV_FILE" ] || { echo "✖ $ENV_FILE not found" >&2; exit 1; }
[ "$(stat -c %a "$ENV_FILE" 2>/dev/null || stat -f %Lp "$ENV_FILE")" = "600" ] \
  || { echo "✖ $ENV_FILE must be mode 600 (chmod 600 $ENV_FILE)" >&2; exit 1; }

set -a; . "$ENV_FILE"; set +a
: "${COMPOSE_PROJECT_NAME:?set in $ENV_FILE}" "${DOMAIN:?set in $ENV_FILE}"

log() { echo "$(date -u +%FT%TZ) $*" | tee -a "$LOG"; }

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

smoke_test() {
  local v=$1
  # Through Caddy, inside the Docker network, exactly as the tunnel reaches it.
  compose "$v" exec -T caddy wget -qO- --header "Host: api.$DOMAIN" http://127.0.0.1/health >/dev/null \
    && compose "$v" exec -T caddy wget -qO- --header "Host: api.$DOMAIN" http://127.0.0.1/ready >/dev/null
}

PREVIOUS=$(cat "$ENV_DIR/current-release" 2>/dev/null || true)
log "deploy $VERSION to $COMPOSE_PROJECT_NAME (previous: ${PREVIOUS:-none}, first install: $FIRST_INSTALL)"

fetch_release "$VERSION"
compose "$VERSION" config --quiet
compose "$VERSION" pull --quiet

# Data services first (no-op when already running).
compose "$VERSION" up -d --wait postgres redis meilisearch

if [ "$FIRST_INSTALL" = false ]; then
  log "pre-deploy backup"
  "$SCRIPTS/backup.sh" "$ENV_DIR" "predeploy-$VERSION"
fi

log "medusa migrations"
compose "$VERSION" run --rm --no-deps medusa-server medusa db:migrate
# Payload migrations join here once the storefront image exists (apps/storefront, #15).

if [ "$FIRST_INSTALL" = true ] && [ -n "${BOOTSTRAP_ADMIN_EMAIL:-}" ]; then
  log "first admin user (then delete BOOTSTRAP_* from $ENV_FILE)"
  compose "$VERSION" run --rm --no-deps medusa-server \
    medusa user -e "$BOOTSTRAP_ADMIN_EMAIL" -p "$BOOTSTRAP_ADMIN_PASSWORD"
fi

rollback() {
  log "✖ $VERSION failed: $1"
  if [ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$VERSION" ]; then
    log "starting previous release $PREVIOUS again"
    compose "$PREVIOUS" up -d --wait --remove-orphans || log "✖ previous release did not come up either"
  fi
  exit 1
}

compose "$VERSION" up -d --wait --wait-timeout 300 --remove-orphans || rollback "containers not healthy"
smoke_test "$VERSION" || rollback "smoke test failed"

echo "$VERSION" > "$ENV_DIR/current-release"
[ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$VERSION" ] && echo "$PREVIOUS" > "$ENV_DIR/previous-release"

if [ "$FIRST_INSTALL" = true ]; then
  # Nightly backup at 02:00 server time (Asia/Dhaka), installed once, idempotent.
  line="0 2 * * * $SCRIPTS/backup.sh $ENV_DIR nightly >> $ENV_DIR/backup.log 2>&1"
  ( crontab -l 2>/dev/null | grep -vF "$SCRIPTS/backup.sh $ENV_DIR " ; echo "$line" ) | crontab -
  log "nightly backup cron installed"
fi

log "✔ $VERSION is live on $COMPOSE_PROJECT_NAME"
