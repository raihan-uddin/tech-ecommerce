#!/usr/bin/env bash
# Guardrail: no test-only switches in production code or build config.
# An `E2E_*` variable (E2E_MOCK, E2E_MEILI, E2E_BASE_URL, ...) belongs to the e2e suite and its
# mock only. Read anywhere a production build or runtime can see it (app and package source,
# next.config, turbo.json, infra), one wrong env var on a server could ship test data, as nearly
# happened twice on 6 Dec (PRs 1048 and 1057 put a fake landing page behind E2E_MOCK=1).
# Test files and folders are allowed. Usage: check-test-switches.sh (scans the whole tree)
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1
hits=$(git grep -nE 'E2E_[A-Z][A-Z_]*' -- \
  'apps/' 'packages/' 'turbo.json' 'infra/' \
  ':!**/test/**' ':!**/tests/**' ':!**/__tests__/**' ':!**/integration-tests/**' \
  ':!**/*.test.*' ':!**/*.spec.*' || true)
if [ -n "$hits" ]; then
  echo "✖ Test-only E2E_* switches found in production code or build config:"
  echo "$hits"
  echo "Keep e2e data in e2e/ (the mock Store API and fixtures) and cover the logic with unit tests."
  exit 1
fi
echo "✓ no E2E_* switches in production code or config"
