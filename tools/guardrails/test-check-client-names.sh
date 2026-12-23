#!/usr/bin/env bash
# Self-test of check-client-names.sh in a throwaway repository with one made-up client: clean
# source passes, a name in a test file passes, and each kind of name planted in source fails.
set -u
script="$(cd "$(dirname "$0")" && pwd)/check-client-names.sh"
tmp=$(mktemp -d) && trap 'rm -rf "$tmp"' EXIT
cd "$tmp" && git init -q . || exit 1
mkdir -p clients/acme apps/shop/src packages/ui/src
cat > clients/acme/client.json <<'JSON'
{ "id": "acme", "displayName": "Acme Shop", "legalName": "Acme Trading Ltd", "domains": ["acme.example", "www.acme-shop.example"] }
JSON
echo 'export const title = "Welcome";' | tee apps/shop/src/page.ts > packages/ui/src/index.ts
echo 'expect(title).toBe("ACME");' > apps/shop/src/page.test.ts
git add -A

fail=0
expect() { # expect <pass|fail> <what>
  if bash "$script" > out.txt 2>&1; then got=pass; else got=fail; fi
  if [ "$got" = "$1" ]; then echo "✓ $2: $got"; else echo "✖ $2: expected $1, got $got"; cat out.txt; fail=1; fi
}
expect pass "clean source, a name in a test file only"
for planted in 'if (client === "acme") {}' 'const brand = "ACME SHOP";' '// Acme Trading Ltd' 'fetch("https://www.acme-shop.example")'; do
  echo "$planted" > packages/ui/src/planted.ts && git add -A
  expect fail "planted: $planted"
  git rm -qf packages/ui/src/planted.ts
done
expect pass "clean again"
exit $fail
