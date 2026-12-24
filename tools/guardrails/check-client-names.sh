#!/usr/bin/env bash
# Guardrail: no client-specific code (docs/WORKFLOW.md §2, epic 353). One template serves every
# client; a client differs only by its clients/<id>/ folder and its published theme. So a client's
# id (the folder name) or brand name (displayName, legalName and domains in its client.json)
# must not appear in app or package source. Any case, anywhere in a line. Test files and folders
# are allowed. The list is read from clients/*/ on every run: a new client is covered at once.
# An apostrophe in a name matches straight (') or curly (’). A git grep error fails the check.
# Usage: check-client-names.sh [git grep options, e.g. --cached to scan what is staged]
# Self-test: tools/guardrails/test-check-client-names.sh
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1
names=$(
  for dir in clients/*/; do
    basename "$dir"
    [ -f "$dir/client.json" ] || continue
    # On one line, so a value or a `domains` array wrapped over several lines is read too.
    json=$(tr '\n' ' ' < "$dir/client.json")
    printf '%s\n' "$json" | grep -oE '"(displayName|legalName)": *"[^"]+"' | sed -E 's/^[^:]+: *"//; s/"$//'
    printf '%s\n' "$json" | grep -oE '"domains": *\[[^]]*\]' | grep -oE '"[^"]+"' | sed 1d | tr -d '"'
  # Each name as written, with straight apostrophes and with curly ones.
  done | sed "p; s/’/'/g; p; s/'/’/g" | sort -u
)
[ -n "$names" ] || { echo "✖ no client found under clients/*/"; exit 1; }
hits=$(git grep -nIiF "$@" -f <(printf '%s\n' "$names") -- 'apps/*/src/*' 'packages/*/src/*' \
  ':!**/test/**' ':!**/tests/**' ':!**/__tests__/**' ':!**/integration-tests/**' \
  ':!**/*.test.*' ':!**/*.spec.*')
status=$?
# git grep: 0 = found, 1 = nothing found, anything above = it did not run (its message is above).
[ "$status" -le 1 ] || { echo "✖ git grep failed (status $status): the source was not checked"; exit 1; }
if [ -n "$hits" ]; then
  echo "✖ A client's id or brand name is in app or package source:"
  echo "$hits"
  echo "Names checked (from clients/*/): $(echo "$names" | paste -sd, -)"
  echo "Read it from the client's config (clients/<id>/client.json, theme.json) or admin settings instead."
  exit 1
fi
echo "✓ no client id or brand name in app or package source"
