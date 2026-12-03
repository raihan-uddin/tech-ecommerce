#!/usr/bin/env bash
# Guardrail: refuse design exports, huge files and obvious secrets.
# Used by .githooks/pre-commit (staged files) and CI (files changed in a PR).
# Usage: check-files.sh <file>...   (exit 1 if any file breaks a rule)
set -u
MAX_BYTES=$((5 * 1024 * 1024))                       # 5 MB per file
BLOCK_EXT='\.(fig|sketch|xd|psd|ai|indd|zip|7z|rar|dmg|mp4|mov|avi)$'
SECRET_RE='(-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|xox[abpr]-[A-Za-z0-9-]{10,}|sk_live_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35})'
fail=0
for f in "$@"; do
  [ -f "$f" ] || continue
  base=$(basename "$f")
  if echo "$f" | grep -Eiq "$BLOCK_EXT"; then
    echo "✖ $f: design exports / archives / videos don't go in git (use GitHub Releases or the local backup, docs/WORKFLOW.md §8)"; fail=1
  fi
  size=$(wc -c < "$f" | tr -d ' ')
  if [ "$size" -gt "$MAX_BYTES" ]; then
    echo "✖ $f: $(( size / 1048576 )) MB is over the 5 MB limit (large files go on Releases or R2)"; fail=1
  fi
  case "$base" in
    .env|.env.*) [ "$base" = ".env.example" ] || { echo "✖ $f: env files hold secrets; commit .env.example only"; fail=1; } ;;
  esac
  if grep -IEq "$SECRET_RE" "$f" 2>/dev/null; then
    echo "✖ $f: looks like it contains a secret key/token. Remove it and rotate the key"; fail=1
  fi
done
exit $fail
