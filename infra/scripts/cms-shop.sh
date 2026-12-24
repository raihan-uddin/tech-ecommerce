#!/usr/bin/env bash
# The shop reads the CMS (issue 586): what deploy.sh and restore.sh do for it. Source it after
# lib.sh; do not run it. Everything here only warns when it fails: the shop starts and sells
# without the CMS. deploy.sh provides compose(), log() and release_dir().

cms_on() { [[ ",${COMPOSE_PROFILES:-}," == *,storefront,* && ",${COMPOSE_PROFILES:-}," == *,cms,* ]]; }

# infra/postgres/payload-shop.sql with the shop's password in front: for psql's stdin, never an
# argument. Letters and digits only: the password also stands in a URL (compose.prod.yaml), and
# psql would print a line that a quote broke, password included.
cms_shop_sql() { # <payload-shop.sql>
  local pw=${CMS_SHOP_DB_PASSWORD:-}
  if [[ -n $pw && ! $pw =~ ^[A-Za-z0-9]{32,}$ ]]; then
    echo "✖ CMS_SHOP_DB_PASSWORD must be at least 32 letters and digits (openssl rand -hex 32)" >&2
    return 1
  fi
  printf "SET LOCAL log_min_error_statement = 'panic';\nSET LOCAL technova.shop_password = '%s';\n" "$pw"
  cat "$1"
}
CMS_SHOP_PGOPTIONS="-c technova.cms_role=payload -c search_path=pg_catalog"

# The newest CMS migration of a release, by its file name.
cms_newest_migration() { # <version>
  git -C "$REPO_DIR" ls-tree --name-only "refs/tags/$1" apps/storefront/src/payload/migrations/ \
    | sed -n 's#.*/\([0-9]\{8\}_[0-9a-z_]*\)\.ts$#\1#p' | LC_ALL=C sort | tail -n 1
}

# The SQL's own warnings (another database is open to everybody) go to the deploy output and log.
cms_shop_role() { # <version>
  local sql
  sql=$(cms_shop_sql "$(release_dir "$1")/infra/postgres/payload-shop.sql") || return 1
  printf '%s\n' "$sql" | compose "$1" exec -T -e PGOPTIONS="$CMS_SHOP_PGOPTIONS" \
    postgres psql -U postgres -d payload -v ON_ERROR_STOP=1 --single-transaction -q -f - 2>&1 \
    | sed '/shop_password = /d' | tee -a "$LOG"
}

# Before the shop starts: the CMS's container first (it runs its migrations when it starts), then
# the shop's database role. Succeeds when the shop can read the CMS of this release.
cms_before_shop() { # <version>
  local v=$1 newest found='' end
  newest=$(cms_newest_migration "$v") || newest=
  if [ -z "$newest" ]; then log "  ⚠⚠⚠ no CMS migrations found in $v: the shop's CMS role was not set up"; return 1; fi
  compose "$v" up -d --no-deps storefront-cms \
    || { log "  ⚠⚠⚠ the CMS did not start: the shop's CMS role was not set up"; return 1; }
  end=$((SECONDS + ${CMS_WAIT:-120}))
  while :; do
    found=$(compose "$v" exec -T -e PGOPTIONS="-c search_path=pg_catalog -c statement_timeout=5000" postgres \
      psql -U postgres -d payload -Atqc "select 1 from public.payload_migrations where name = '$newest'" \
      < /dev/null 2>/dev/null) || found=
    [ "$found" = 1 ] && break
    if [ "$SECONDS" -ge "$end" ]; then
      log "  ⚠⚠⚠ the CMS database is not ready ($newest is missing after ${CMS_WAIT:-120} s): the shop's CMS role was not set up. See dc logs storefront-cms, then deploy again."
      return 1
    fi
    sleep "${CMS_WAIT_STEP:-3}"
  done
  # Twice: Postgres refuses it ("tuple concurrently updated") when something else changes the
  # same roles at that moment.
  cms_shop_role "$v" || cms_shop_role "$v" || {
    log "  ⚠⚠⚠ the shop's CMS role could NOT be set up: CMS content may be missing in the shop (docs/runbooks/deploy.md, \"The shop reads the CMS\")."
    return 1
  }
  if [ -z "${CMS_SHOP_DB_PASSWORD:-}" ]; then
    log "  CMS_SHOP_DB_PASSWORD is empty: the shop does not read the CMS, and its role cannot log in"
    return 1
  fi
  log "  ✔ the shop's CMS role is set up"
}

# Right after the shop started: its image brings info pages made from the release's own files. The
# CMS's signal (cms-signal.mjs) drops them, so a page that staff changed or unpublished does not
# come back for 10 minutes.
cms_signal_shop() { # <version>
  # compose() spelled out: `timeout` cannot run a shell function.
  if RELEASE="$1" timeout "${CMS_SIGNAL_TIMEOUT:-60}" docker compose -p "$COMPOSE_PROJECT_NAME" \
    -f "$(release_dir "$1")/infra/compose.prod.yaml" --env-file "$ENV_FILE" \
    exec -T storefront-cms node --input-type=module - < "$SCRIPTS/cms-signal.mjs" 2>&1 | tee -a "$LOG"; then
    log "  ✔ the shop dropped its copies of CMS pages"
  else
    log "  ⚠⚠⚠ the CMS's signal did not reach the shop: for up to 10 minutes it shows the info pages that came with the release, also an unpublished one (docs/runbooks/cache-purge.md)"
  fi
}
