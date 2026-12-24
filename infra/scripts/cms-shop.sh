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
# the shop's database role.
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
    log "  ⚠⚠⚠ the shop's CMS role could NOT be set up: its rights are the ones from before (docs/runbooks/deploy.md, \"The shop reads the CMS\")."
    return 1
  }
  log "  ✔ the shop's CMS role is set up"
}

# Whether the shop's login works and reads, as the shop will use it: 5 tries, so that one timeout
# does not count. (Over the network: Postgres asks for no password on its own container's
# localhost.) The password goes in on stdin.
cms_shop_reads() { # <version>
  local try
  for try in 1 2 3 4 5; do
    [ "$try" = 1 ] || sleep "${CMS_WAIT_STEP:-3}"
    # shellcheck disable=SC2016
    if printf '%s\n' "$CMS_SHOP_DB_PASSWORD" | compose "$1" exec -T postgres sh -c \
      'IFS= read -r PGPASSWORD; export PGPASSWORD PGCONNECT_TIMEOUT=5; exec psql -w -h postgres -U payload_shop -d payload -q -v ON_ERROR_STOP=1 \
        -c "select 1 from public.pages, public._pages_v, public.posts, public.authors, public.media, public.menus limit 0"' \
      > /dev/null 2>&1; then return 0; fi
  done
  return 1
}

# A release from before issue 586 has no way to read the CMS.
cms_shop_known() { grep -q CMS_SHOP_DATABASE_URL "$(release_dir "$1")/infra/compose.prod.yaml"; } # <version>

# The whole step. Sets CMS_SHOP to true when the shop will read the CMS, to "old" when the release
# (an older one, a roll back) does not know how, or to "failed" when it
# should but cannot. Reading is then off for this start only (the env file stays as it is): the
# info pages would all fail otherwise, because they never show the release's text while the CMS
# counts as on. cms_shop_note says so at the end of the deploy.
cms_for_shop() { # <version>
  CMS_SHOP=false
  # Without the CMS nothing of this runs.
  if ! cms_on; then export CMS_SHOP_DB_PASSWORD=; return 0; fi
  if ! cms_shop_known "$1"; then
    if [ -n "${CMS_SHOP_DB_PASSWORD:-}" ]; then CMS_SHOP=old; fi
    return 0
  fi
  log "the shop's access to the CMS (issue 586)"
  cms_before_shop "$1" || true
  if [ -z "${CMS_SHOP_DB_PASSWORD:-}" ]; then
    log "  CMS_SHOP_DB_PASSWORD is empty: the shop does not read the CMS"
  elif cms_shop_reads "$1"; then
    CMS_SHOP=true
  else
    CMS_SHOP=failed
    log "  ⚠⚠⚠ the shop's login to the CMS database failed 5 times: the shop starts without the CMS"
    export CMS_SHOP_DB_PASSWORD=
  fi
}

# The last lines of a deploy whose shop could not read the CMS: what customers see instead, and
# the command that switches reading on again.
cms_shop_note() { # <version>
  case "${CMS_SHOP:-}" in failed | old) ;; *) return 0 ;; esac
  local pages
  # Every page that was ever published in the CMS; the others show the release's text anyway.
  pages=$(compose "$1" exec -T -e PGOPTIONS="-c search_path=pg_catalog -c statement_timeout=5000" postgres \
    psql -U postgres -d payload -Atqc "select coalesce(string_agg('/' || p.slug || case when p._status = 'published' then '' else ' (UNPUBLISHED in the CMS, now visible again)' end, ', ' order by p.slug), 'none') from public.pages p where p._status = 'published' or exists (select 1 from public._pages_v v where v.parent_id = p.id and v.version__status = 'published')" \
    < /dev/null 2>/dev/null) || pages="could not be listed"
  log "⚠⚠⚠ THE SHOP DOES NOT SHOW THE CMS. It shows the texts and menus of the release, and no guides."
  log "⚠⚠⚠ Info pages with another state in the CMS: ${pages:-could not be listed}"
  if [ "$CMS_SHOP" = old ]; then
    log "⚠⚠⚠ $1 is older than the shop's CMS reading. Unpublished pages above: docs/runbooks/rollback.md. The next newer release reads the CMS again."
    return 0
  fi
  log "⚠⚠⚠ Fix the cause (docs/runbooks/deploy.md, \"The shop reads the CMS\"), then: $SCRIPTS/deploy.sh $ENV_DIR $1"
}

# The last lines of a deploy whose CMS has incomplete storage settings (the same list as in
# apps/storefront/src/payload/enabled.ts, which logs it when the container starts).
cms_storage_note() {
  cms_on || return 0
  local name missing=
  for name in PAYLOAD_S3_ENDPOINT PAYLOAD_S3_BUCKET PAYLOAD_S3_ACCESS_KEY_ID \
    PAYLOAD_S3_SECRET_ACCESS_KEY PAYLOAD_S3_FILE_URL; do
    [ -n "${!name:-}" ] || missing="$missing $name"
  done
  [ -n "$missing" ] || return 0
  log "⚠⚠⚠ THE IMAGE STORAGE OF THE CMS IS NOT SET UP: images added now can be lost at the next deploy. Not set:$missing"
  log "⚠⚠⚠ Add no images. Set these values (docs/runbooks/deploy.md, \"The CMS\"), then deploy again."
}

# After deploy.sh started the previous release again, which may not know how to read the CMS.
cms_rolled_back() { # <previous version>
  if ! cms_shop_known "$1"; then CMS_SHOP=old; fi
  if [ "$CMS_SHOP" = true ]; then cms_signal_shop "$1"; fi
}

# After the shop started. A new container has no pages yet, but one that was not made new (the
# same version again, a restored CMS database) still has its old ones: the CMS's signal
# (cms-signal.mjs) drops them.
cms_signal_shop() { # <version>
  # compose() spelled out: `timeout` cannot run a shell function.
  if RELEASE="$1" timeout "${CMS_SIGNAL_TIMEOUT:-60}" docker compose -p "$COMPOSE_PROJECT_NAME" \
    -f "$(release_dir "$1")/infra/compose.prod.yaml" --env-file "$ENV_FILE" \
    exec -T storefront-cms node --input-type=module - < "$SCRIPTS/cms-signal.mjs" 2>&1 | tee -a "$LOG"; then
    log "  ✔ the shop dropped its copies of CMS pages"
  else
    log "  ⚠⚠⚠ the CMS's signal did not reach the shop: CMS pages it already had can be up to 10 minutes old (docs/runbooks/cache-purge.md)"
  fi
}
