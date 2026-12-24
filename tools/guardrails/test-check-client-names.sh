#!/usr/bin/env bash
# Self-test of check-client-names.sh in a throwaway repository with one made-up client: clean
# source passes, a name in a test file passes, and each kind of name planted in source fails.
# A second client has a `domains` array over several lines and apostrophes in its names (matched
# straight or curly, whichever the config has). A git grep error fails the check (issue 1638).
set -u
script="$(cd "$(dirname "$0")" && pwd)/check-client-names.sh"
tmp=$(mktemp -d) && trap 'rm -rf "$tmp"' EXIT
cd "$tmp" && git init -q . || exit 1
mkdir -p clients/acme clients/zed apps/shop/src packages/ui/src
cat > clients/acme/client.json <<'JSON'
{ "id": "acme", "displayName": "Acme Shop", "legalName": "Acme Trading Ltd", "domains": ["acme.example", "www.acme-shop.example"] }
JSON
cat > clients/zed/client.json <<'JSON'
{
  "id": "zed",
  "displayName": "O'Hara Cams",
  "legalName": "Quill Engineer’s",
  "domains": [
    "quill.example",
    "www.quill-cams.example"
  ]
}
JSON
echo 'export const title = "Welcome";' | tee apps/shop/src/page.ts > packages/ui/src/index.ts
echo 'expect(title).toBe("ACME");' > apps/shop/src/page.test.ts
git add -A

fail=0
expect() { # expect <pass|fail> <what> [options for the script]
  want=$1 what=$2 && shift 2
  if bash "$script" "$@" > out.txt 2>&1; then got=pass; else got=fail; fi
  if [ "$got" = "$want" ]; then echo "✓ $what: $got"; else echo "✖ $what: expected $want, got $got"; cat out.txt; fail=1; fi
}
expect pass "clean source, a name in a test file only"
for planted in 'if (client === "acme") {}' 'const brand = "ACME SHOP";' '// Acme Trading Ltd' 'fetch("https://www.acme-shop.example")' \
  'fetch("https://quill.example")' 'fetch("https://www.quill-cams.example")' \
  '// Quill Engineer’s' "// Quill Engineer's" "// O'Hara Cams" '// O’Hara Cams'; do
  echo "$planted" > packages/ui/src/planted.ts && git add -A
  expect fail "planted: $planted"
  git rm -qf packages/ui/src/planted.ts
done
expect pass "clean again"
expect fail "git grep error (an option it does not know)" --no-such-option
exit $fail
