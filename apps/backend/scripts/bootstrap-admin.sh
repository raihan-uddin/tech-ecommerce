#!/usr/bin/env bash
# Creates the first admin user with the Medusa user CLI (environments.md §4.2, S0 plan #5).
# Reads BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD from the environment or the repo-root .env.
# Without them it warns and creates nothing. Remove both values from the env file afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -f ../../.env ]; then
  set -a
  # shellcheck disable=SC1091
  . ../../.env
  set +a
fi

if [ -z "${BOOTSTRAP_ADMIN_EMAIL:-}" ] || [ -z "${BOOTSTRAP_ADMIN_PASSWORD:-}" ]; then
  echo "warning: BOOTSTRAP_ADMIN_EMAIL or BOOTSTRAP_ADMIN_PASSWORD is not set; no admin user created" >&2
  exit 0
fi

exec medusa user -e "$BOOTSTRAP_ADMIN_EMAIL" -p "$BOOTSTRAP_ADMIN_PASSWORD"
