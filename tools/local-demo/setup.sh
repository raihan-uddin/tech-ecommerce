#!/bin/zsh
# Local demo of one client's full stack (backend + Medusa admin + storefront) with the real
# catalogue, on its own database so nothing shared is touched. Run from a checkout of main
# (a git worktree is ideal). See tools/local-demo/README.md.
#
#   CATALOGUE=<path to catalogue_merged.json> tools/local-demo/setup.sh
#
# Then: tools/local-demo/start.sh   (backend :9200, admin :9200/app, storefront :3200)
set -euo pipefail
export PATH=/opt/homebrew/bin:$PATH # Homebrew Node; the nvm Node 14 on this Mac is broken

ROOT=${0:A:h:h:h}
cd "$ROOT"
CLIENT=${CLIENT:-tmebd}
DB=${DEMO_DB:-demo_store}
REDIS_DB=${DEMO_REDIS_DB:-5}
BACKEND_PORT=${DEMO_BACKEND_PORT:-9200}
STORE_PORT=${DEMO_STORE_PORT:-3200}
PG=${DEMO_PG_CONTAINER:-technova-postgres-1}
CATALOGUE=${CATALOGUE:-data/$CLIENT/.out/catalogue_merged.json}
# Meilisearch is shared by every demo on this Mac: one index per demo database.
INDEX=demo_$DB

[[ -f "$CATALOGUE" ]] || {
  echo "No catalogue at $CATALOGUE. Build it with packages/catalogue-import (needs the local ERP DB)"
  echo "or pass CATALOGUE=<path> (e.g. a copy from another worktree)."
  exit 1
}

# An existing env file is kept as a copy and replaced only after a yes (DEMO_OVERWRITE_ENV=1
# answers yes where nobody can be asked). The old .env holds the key that decrypts the
# settings saved in the demo database.
for f in .env apps/storefront/.env.local; do
  [[ -f "$f" ]] || continue
  backup="$f.bak-$(date +%Y%m%d-%H%M%S)"
  echo "WARNING: $f exists and setup writes a new one."
  if [[ "${DEMO_OVERWRITE_ENV:-}" != 1 ]]; then
    [[ -t 0 ]] || { echo "Stopped, nothing changed: run again with DEMO_OVERWRITE_ENV=1."; exit 1; }
    read -q "?Replace $f? [y/N] " || { echo; echo "Stopped, nothing changed."; exit 1; }
    echo
  fi
  cp -p "$f" "$backup"
  echo "The old $f is kept as $backup."
done

echo "== services (compose Postgres, Redis, Meilisearch)"
if [[ $(docker compose ps --status running -q | wc -l) -ge 3 ]]; then
  # Left alone: `up` from another checkout sees a different path for the Postgres init script
  # and recreates the container, which drops every other demo's and test run's connections.
  echo "already running"
else
  pnpm services:up >/dev/null || { echo "services:up failed (see the error above)."; exit 1; }
fi

echo "== .env (repo root) for the backend"
SECRET=$(openssl rand -hex 24)
KEY=$(openssl rand -base64 32)
sed -e "s#^CLIENT=.*#CLIENT=$CLIENT#" \
    -e "s#/medusa\$#/$DB#" \
    -e "s#^REDIS_URL=.*#REDIS_URL=redis://localhost:6379/$REDIS_DB#" \
    -e "s#^STORE_CORS=.*#STORE_CORS=http://localhost:$STORE_PORT#" \
    -e "s#^ADMIN_CORS=.*#ADMIN_CORS=http://localhost:$BACKEND_PORT#" \
    -e "s#^AUTH_CORS=.*#AUTH_CORS=http://localhost:$STORE_PORT,http://localhost:$BACKEND_PORT#" \
    -e "s#^STOREFRONT_URL=.*#STOREFRONT_URL=http://localhost:$STORE_PORT#" \
    -e "s#^SETTINGS_ENCRYPTION_KEY=.*#SETTINGS_ENCRYPTION_KEY=$KEY#" \
    .env.example > .env
echo "PORT=$BACKEND_PORT" >> .env
echo "REVALIDATE_SECRET=$SECRET" >> .env
echo "MEILISEARCH_INDEX=$INDEX" >> .env

echo "== database $DB"
docker exec "$PG" psql -U technova -d postgres -tc "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1 \
  || docker exec "$PG" createdb -U technova "$DB"

echo "== install"
pnpm install --frozen-lockfile --silent

echo "== migrate, first admin, seed"
pnpm --filter @technova/backend db:migrate >/dev/null
pnpm --filter @technova/backend user:bootstrap >/dev/null
SEED_LOG=$(mktemp)
pnpm --filter @technova/backend seed 2>&1 | tee "$SEED_LOG" | grep -E "Seeded|Publishable|Roles|Owner" || true
PK=$(grep -o 'pk_[0-9a-f]*' "$SEED_LOG" | head -1 || true)
if [[ -z "$PK" ]]; then
  # The seed is idempotent and prints the key only when it creates it: read it from the DB. Only
  # the key of the seed's web channel: with Medusa's own default channel every cart fails.
  PK=$(docker exec "$PG" psql -U technova -d "$DB" -tAc "SELECT k.token FROM api_key k
    JOIN publishable_api_key_sales_channel l ON l.publishable_key_id = k.id AND l.deleted_at IS NULL
    JOIN sales_channel c ON c.id = l.sales_channel_id AND c.deleted_at IS NULL
    WHERE k.type = 'publishable' AND k.revoked_at IS NULL AND k.deleted_at IS NULL
      AND c.metadata->>'seed_key' = 'web' ORDER BY k.created_at LIMIT 1")
  [[ -n "$PK" ]] || { echo "No publishable key for the web sales channel in $DB."; exit 1; }
fi

echo "== catalogue import"
mkdir -p "data/$CLIENT/.out"
[[ "$CATALOGUE" -ef "data/$CLIENT/.out/catalogue_merged.json" ]] || cp "$CATALOGUE" "data/$CLIENT/.out/catalogue_merged.json"
CLIENT=$CLIENT pnpm --filter @technova/backend import:catalogue 2>&1 | grep -E "products:|Report" || true

echo "== demo stock (about 55% in stock, some low, the rest out)"
docker exec "$PG" psql -U technova -d "$DB" -c "UPDATE inventory_level SET stocked_quantity = CASE
  WHEN random() < 0.55 THEN 10 + floor(random() * 40)
  WHEN random() < 0.6 THEN 1 + floor(random() * 3)
  ELSE 0 END WHERE deleted_at IS NULL;
UPDATE inventory_level SET raw_stocked_quantity = jsonb_build_object('value', stocked_quantity::text, 'precision', 20)
  WHERE deleted_at IS NULL;" >/dev/null
# Medusa reads raw_stocked_quantity (BigNumber); both columns must match or carts fail with
# "insufficient inventory".

echo "== search index $INDEX"
CLIENT=$CLIENT pnpm --filter @technova/backend search:reindex 2>&1 | grep -E "indexed" || true

echo "== storefront env (apps/storefront/.env.local)"
# No SITE_URL: in production mode it must be a client domain (hosts.ts assertSiteUrl), and a
# foreign host also makes the locale proxy redirect in a loop. Pages use relative links.
cat > apps/storefront/.env.local <<ENV
CLIENT=$CLIENT
MEDUSA_BACKEND_URL=http://localhost:$BACKEND_PORT
MEDUSA_PUBLISHABLE_KEY=$PK
REVALIDATE_SECRET=$SECRET
MEILISEARCH_HOST=http://localhost:7700
MEILISEARCH_SEARCH_KEY=$(grep ^MEILI_MASTER_KEY .env | cut -d= -f2)
MEILISEARCH_INDEX=$INDEX
ENV

echo "== storefront build"
# Build tokens on their own first: an incomplete tokens build has left dist/ without
# tailwind.css before, and Turbopack then caches the failed lookup in .next.
(cd packages/tokens && CLIENT=$CLIENT pnpm build >/dev/null)
[[ -f packages/tokens/dist/tailwind.css ]] || { echo "tokens build incomplete"; exit 1; }
if [[ -d apps/storefront/.next ]]; then
  mv apps/storefront/.next "apps/storefront/.next-old-$(date +%s)"
fi
(cd apps/storefront && CLIENT=$CLIENT pnpm build >/dev/null)

echo
echo "SETUP DONE. Start with: tools/local-demo/start.sh"
echo "Admin login: $(grep ^BOOTSTRAP_ADMIN_EMAIL .env | cut -d= -f2) / password from BOOTSTRAP_ADMIN_PASSWORD in .env"
