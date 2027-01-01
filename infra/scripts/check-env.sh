#!/usr/bin/env bash
# Reads an installation's env file the way deploy.sh does and says what is wrong with it, before a
# deploy. Changes nothing, needs no Docker and never prints a value.
#
#   infra/scripts/check-env.sh <env-dir>      e.g. /srv/tmebd-prod
#
# Checks: mode 600, every line is KEY=value as the deploy accepts it, and AUTH_MFA_ENCRYPTION_KEY
# (issue 2138). Empty is a warning (exit 0), as in a deploy; with ADMIN_ACCESS=off it is refused
# (exit 1), as in a deploy. All other checks are deploy.sh's own.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ $# -eq 1 ] || { echo "usage: $0 <env-dir>" >&2; exit 2; }
ENV_FILE="$1/.env"
log() { echo "$*"; }

load_env "$ENV_FILE"
if [ -z "${AUTH_MFA_ENCRYPTION_KEY:-}" ]; then
  problem=$(admin_off_problem "" "") || die "$problem"
fi
warn_mfa_key "$ENV_FILE"
echo "✔ $ENV_FILE can be read by a deploy"
