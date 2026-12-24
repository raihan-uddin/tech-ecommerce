#!/usr/bin/env bash
# Self-test of check-image-secrets.sh (#124): a clean image passes, and an image with each kind
# of planted secret fails. The images are built FROM scratch from made-up files (no pull, no
# real secret) and removed afterwards. Needs docker.
set -u
script="$(cd "$(dirname "$0")" && pwd)/check-image-secrets.sh"
tmp=$(mktemp -d)
tag="image-secrets-selftest-$$"
trap 'rm -rf "$tmp"; docker rmi -f "$tag" > /dev/null 2>&1' EXIT
cd "$tmp" || exit 1
mkdir -p ctx/app/node_modules/pkg/test ctx/planted/.git
echo 'console.log("hi")' > ctx/app/server.js
echo 'KEY=example' > ctx/app/.env.example
echo 'a test key shipped by a package' > ctx/app/node_modules/pkg/test/server.key
echo 'made up' | tee ctx/planted/env ctx/planted/key ctx/planted/.git/config > /dev/null

fail=0
# The planted values are made at run time, so no secret-looking literal sits in git.
val="v$$x$(date +%s)"
# expect <pass|fail> <text the output must hold, or ""> <what> <Dockerfile lines after the clean base>
expect() {
  printf 'FROM scratch\nENV NODE_ENV=production PORT=3000\nARG PNPM_VERSION=10.33.0\nCOPY app /app\n%s\n' "$4" > Dockerfile
  docker build -q -t "$tag" -f Dockerfile ctx > build.log 2>&1 || { echo "✖ $3: build failed"; cat build.log; fail=1; return; }
  if bash "$script" "$tag" > out.txt 2>&1; then got=pass; else got=fail; fi
  cat out.txt >> all.txt
  docker rmi -f "$tag" > /dev/null 2>&1 # each case is a new image: leave none behind
  if [ "$got" = "$1" ] && grep -Fq -- "$2" out.txt; then echo "✓ $3: $got"
  else echo "✖ $3: expected $1 with \"$2\", got $got"; cat out.txt; fail=1; fi
}
expect pass "no secret found" "clean image (.env.example and a package's test key are allowed)" ""
expect fail "sets API_TOKEN" "ENV with a secret" "ENV API_TOKEN=$val"
expect fail "sets DATABASE_URL" "ENV with a database URL" "ENV DATABASE_URL=$val"
expect fail "sets NPM_TOKEN" "ARG with a secret default" "ARG NPM_TOKEN=$val"
expect fail "sets npm_config_authToken" "a secret name in lower case" "ENV npm_config_authToken=$val"
expect fail "URL with a password" "a URL with a password in it" "ENV UPSTREAM=https://user:$val@host.example/path"
expect fail "/app/.env" "an env file" "COPY planted/env /app/.env"
expect fail "/app/.env.production" "an env file for one environment" "COPY planted/env /app/.env.production"
expect fail "/srv/prod.env" "a *.env file" "COPY planted/env /srv/prod.env"
expect fail "/home/node/.ssh/id_ed25519" "an SSH key" "COPY planted/key /home/node/.ssh/id_ed25519"
expect fail "/app/tls/server.key" "a key file" "COPY planted/key /app/tls/server.key"
expect fail "git folder in the image: /repo/.git/" "a .git folder" "COPY planted/.git /repo/.git"
if grep -qF "$val" all.txt; then echo "✖ a value was printed"; fail=1; fi

if bash "$script" "no-such-image-$$" > out.txt 2>&1; then echo "✖ a missing image passed"; fail=1
else echo "✓ a missing image fails"; fi
exit $fail
