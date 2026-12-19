#!/usr/bin/env bash
# Clears the failed-login lock of one staff account, on the server, as the deploy user
# (docs/runbooks/cloudflare-access.md "When the owner is locked out"):
#
#   infra/scripts/clear-staff-lock.sh <env-dir> <email>
#   e.g. ~/tech-ecommerce/infra/scripts/clear-staff-lock.sh /srv/arvex-prod owner@example.com
#
# Deletes rl:staff-login-account:id:<digest> (all networks, 50 failures) and
# rl:staff-reset:id:<digest> ("Forgot password", 3 a quarter hour) for that email. The per-network
# counters (rl:staff-login:id:<digest of email|network>) end on their own within 15 minutes.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ $# -eq 2 ] || { echo "usage: $0 <env-dir> <email>" >&2; exit 2; }
ENV_DIR=$(cd "$1" && pwd)
EMAIL=$2
load_env "$ENV_DIR/.env"
V=$(cat "$ENV_DIR/current-release")
dc() {
  RELEASE="$V" docker compose -p "$COMPOSE_PROJECT_NAME" \
    -f "$ENV_DIR/releases/$V/infra/compose.prod.yaml" --env-file "$ENV_DIR/.env" "$@"
}

# The key digest of apps/backend/src/lib/rate-limit.ts (`digest`, keyed by COOKIE_SECRET), run in
# the backend container, which has the secret. rate-limit.unit.spec.ts keeps the two in step.
# DIGEST_JS_START
DIGEST_JS='const c = require("node:crypto");
const k = c.createHash("sha256").update("technova:rate-limit:" + (process.env.COOKIE_SECRET || "local-dev-only")).digest();
process.stdout.write(c.createHmac("sha256", k).update(process.env.STAFF_EMAIL.trim().toLowerCase()).digest("hex").slice(0, 32));'
# DIGEST_JS_END

d=$(dc exec -T -e STAFF_EMAIL="$EMAIL" medusa-server node -e "$DIGEST_JS")
[[ $d =~ ^[0-9a-f]{32}$ ]] || die "could not compute the key for $EMAIL"
echo "deleting rl:staff-login-account:id:$d and rl:staff-reset:id:$d"
dc exec -T redis redis-cli del "rl:staff-login-account:id:$d" "rl:staff-reset:id:$d"
