#!/usr/bin/env bash
# Uptime probe for one live installation (issue 110). Usage: check.sh <domain>
# Checks, one after the other: the shop home, the cart summary route, api.<domain>/health and
# /sitemap.xml. Prints one line per check: `<name>\t<ok|fail>\t<http code>\t<seconds>\t<url>`.
# Exit 0 when every check passed, 1 when any failed. Needs only curl.
set -u
domain=${1:?usage: check.sh <domain>}
max=${UPTIME_MAX_SECONDS:-8}      # slower than this counts as a failure
ua="technova-uptime-check (+github-actions)"
failed=0

check() { # name url
  local out code secs ok=ok
  out=$(curl -sS -o /dev/null -A "$ua" --connect-timeout 5 --max-time 15 \
    -w '%{http_code} %{time_total}' "$2" 2>/dev/null) || out="000 15"
  code=${out%% *}; secs=${out##* }
  if [ "$code" != 200 ] || ! awk -v s="$secs" -v m="$max" 'BEGIN{exit !(s<=m)}'; then ok=fail; failed=1; fi
  printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$ok" "$code" "$secs" "$2"
}

check home "https://$domain/"
check cart-summary "https://$domain/api/cart/summary"
check api-health "https://api.$domain/health"
check sitemap "https://$domain/sitemap.xml"
exit "$failed"
