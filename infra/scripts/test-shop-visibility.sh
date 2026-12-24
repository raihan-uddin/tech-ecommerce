#!/usr/bin/env bash
# Self-test of shop_visibility_problem (lib.sh), the deploy.sh check for published products the
# shop would leave out. Run: bash infra/scripts/test-shop-visibility.sh
set -u
. "$(dirname "$0")/lib.sh"
fail=0
# check <expected exit> <text the output must hold ("" = no output)> <what> <lines> <read ok>
check() {
  local out got
  out=$(shop_visibility_problem "$4" "$5"); got=$?
  if [ "$got" = "$1" ] && { [ -z "$2" ] && [ -z "$out" ] || [ -n "$2" ] && [[ $out == *"$2"* ]]; }; then echo "✓ $3"
  else echo "✖ $3: exit $got, output: $out"; fail=1; fi
}
unset ALLOW_HIDDEN_PRODUCTS
check 0 "" "nothing hidden: silent" "" yes
check 1 "2 published product(s) are in no sales channel of the shop, so customers would not see them: cam-1, cam-2." \
  "products stop the deploy and are named" $'product|cam-1\nproduct|cam-2' yes
check 0 "1 switched-off or internal subcategories are not shown in the shop: old-dvr" "categories only warn" "category|old-dvr" yes
check 1 "cam-1" "a product stops it with a category too" $'category|old-dvr\nproduct|cam-1' yes
check 1 "cam-10, and 2 more" "ten names at most" "$(for i in $(seq 12); do echo "product|cam-$i"; done)" yes
check 0 "could not check" "an unreadable database warns" "" no
ALLOW_HIDDEN_PRODUCTS=yes
check 0 "ALLOW_HIDDEN_PRODUCTS=yes: 1 published" "the switch goes on, loudly" "product|cam-1" yes
exit $fail
