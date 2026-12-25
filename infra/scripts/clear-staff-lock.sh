#!/usr/bin/env bash
# Clears the failed-login lock of one staff account, on the server, as the deploy user
# (docs/runbooks/cloudflare-access.md "When the owner is locked out"):
#
#   infra/scripts/clear-staff-lock.sh <env-dir> <email>
#   e.g. ~/tech-ecommerce/infra/scripts/clear-staff-lock.sh /srv/arvex-prod owner@example.com
#
# Removes that account's rows of staff_login_lock (issue 288: its failed sign-in counts and locks,
# on every network) and rl:staff-reset:id:<digest> ("Forgot password", 3 a quarter hour) in Redis.
# In the admin, an Owner does the first part with Unlock in Roles & staff.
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

# The key digest of apps/backend/src/lib/rate-limit.ts (`digest`, keyed by COOKIE_SECRET; the
# lockout's `accountKey` is the same value), run in the backend container, which has the secret.
# rate-limit.unit.spec.ts keeps the two in step.
# DIGEST_JS_START
DIGEST_JS='const c = require("node:crypto");
const k = c.createHash("sha256").update("technova:rate-limit:" + (process.env.COOKIE_SECRET || "local-dev-only")).digest();
process.stdout.write(c.createHmac("sha256", k).update(process.env.STAFF_EMAIL.trim().toLowerCase()).digest("hex").slice(0, 32));'
# DIGEST_JS_END

d=$(dc exec -T -e STAFF_EMAIL="$EMAIL" medusa-server node -e "$DIGEST_JS")
[[ $d =~ ^[0-9a-f]{32}$ ]] || die "could not compute the key for $EMAIL"
echo "clearing staff_login_lock rows of account $d and rl:staff-reset:id:$d"
dc exec -T postgres psql -U postgres -d medusa -v ON_ERROR_STOP=1 -Atqc \
  "delete from public.staff_login_lock where account_key = '$d' and deleted_at is null"
dc exec -T redis redis-cli del "rl:staff-reset:id:$d"
