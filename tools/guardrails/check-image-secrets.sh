#!/usr/bin/env bash
# Guardrail: a built image must hold no secret (#124). Run on every release image before it is
# pushed (.github/workflows/release.yml); exit 1 on any hit. Values are never printed.
# Usage: check-image-secrets.sh <image>...
#
# 1. Build history (`docker history --no-trunc`): an ENV, ARG or build-arg whose NAME says it is a
#    secret (any letter case) and that has a value, a URL with a password in it, or a private key.
#    Secrets belong in the installation's env file at run time, never in a build.
# 2. Files (`docker export`): env files (.env, .env.*, *.env; .env.example is allowed), SSH and
#    other key files, and a .git folder. Skipped: node_modules (packages ship test keys and
#    sample env files; nothing of ours is written there) and the base system's own folders (/usr,
#    /etc/ssl: public CA certificates).
set -uo pipefail
[ $# -ge 1 ] || { echo "usage: $0 <image>..." >&2; exit 2; }

NAME_RE='[A-Za-z0-9_]*(SECRET|PASSWORD|PASSWD|TOKEN|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIAL|DATABASE_URL|REDIS_URL|_DSN)[A-Za-z0-9_]*'
URL_RE='[a-z][a-z0-9+.-]*://[^/[:space:]:@]+:[^/[:space:]@]+@'
KEY_RE='-----BEGIN [A-Z ]*PRIVATE KEY-----'
FILE_RE='(^|/)(\.git|\.env(\.[^/]*)?|[^/]*\.env|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|p12|pfx|jks|keystore))$'
SKIP_RE='(^|/)node_modules/|^usr/|^etc/ssl/'

fail=0
hit() { echo "✖ $1"; fail=1; }
for image in "$@"; do
  echo "== $image"
  history=$(docker history --no-trunc --format '{{.CreatedBy}}' "$image") \
    || { hit "$image: cannot read the build history"; continue; }
  # NAME=value with a non-empty value; only the name is shown.
  names=$(printf '%s\n' "$history" | grep -Eio "(^|[^A-Za-z0-9_])$NAME_RE=[^[:space:]]" \
    | sed -E 's/^[^A-Za-z0-9_]//; s/=.$//' | sort -u)
  for n in $names; do hit "build history sets $n (ENV, ARG or build-arg with a value)"; done
  grep -Eq "$URL_RE" <<< "$history" && hit "build history holds a URL with a password in it"
  grep -Eq -- "$KEY_RE" <<< "$history" && hit "build history holds a private key"

  # The container is only created (never started) so that its files can be listed.
  id=$(docker create "$image" true 2>/dev/null) || { hit "$image: cannot list its files"; continue; }
  files=$(docker export "$id" | tar -tf - | sed 's#^\./##'); listed=$?
  docker rm -f "$id" > /dev/null
  [ "$listed" -eq 0 ] && [ -n "$files" ] || { hit "$image: cannot list its files"; continue; }
  files=$(printf '%s\n' "$files" | grep -Ev "$SKIP_RE")
  while IFS= read -r f; do
    [ -n "$f" ] && hit "file in the image: /$f"
  done < <(printf '%s\n' "$files" | grep -E "$FILE_RE" | grep -Ev '(^|/)\.env\.example$')
  while IFS= read -r d; do
    [ -n "$d" ] && hit "git folder in the image: /$d"
  done < <(printf '%s\n' "$files" | grep -Eo '^(.*/)?\.git/' | sort -u)
done
[ "$fail" -eq 0 ] && echo "✓ no secret found in the build history or files of $# image(s)"
exit $fail
