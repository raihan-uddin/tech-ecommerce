#!/usr/bin/env bash
# Uptime probe for one live installation (issue 110). Usage: check.sh <domain>
# Checks, one after the other: the shop home, /api/status (shop, backend, database and Redis work
# together, issue 1872), api.<domain>/health and /sitemap.xml, then the TLS certificate's end date. Prints one line per check: `<name>\t<ok|fail>\t<http code>\t<seconds>\t<url>`.
# Exit 0 when every check passed, 1 when any failed. Needs only curl.
set -u
domain=${1:?usage: check.sh <domain>}
max=${UPTIME_MAX_SECONDS:-8}      # slower than this counts as a failure
ua="technova-uptime-check (+github-actions)"
fallback_until=20270131          # last day of the fallback for older releases (issue 1886)
failed=0

check() { # name url [name and url to check instead when the first one answers 404]
  local out code secs ok=ok
  out=$(curl -sS -o /dev/null -A "$ua" --connect-timeout 5 --max-time 15 \
    -w '%{http_code} %{time_total}' "$2" 2>/dev/null) || out="000 15"
  code=${out%% *}; secs=${out##* }
  if [ "$code" = 404 ] && [ $# = 4 ] && [ "$(date -u +%Y%m%d)" -le "$fallback_until" ]; then check "$3" "$4"; return; fi
  if [ "$code" != 200 ] || ! awk -v s="$secs" -v m="$max" 'BEGIN{exit !(s<=m)}'; then ok=fail; failed=1; fi
  printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$ok" "$code" "$secs" "$2"
}

# The TLS certificate of the shop: fails when it ends within UPTIME_CERT_DAYS (default 14) days,
# so a renewal problem is seen before shoppers get a browser warning (issue 29).
cert() { # name host
  local end left ok=ok
  end=$(echo | timeout 10 openssl s_client -connect "$2:443" -servername "$2" 2>/dev/null |
    openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  left=$(( ( $(date -d "$end" +%s 2>/dev/null || date -j -f "%b %e %T %Y %Z" "$end" +%s 2>/dev/null || echo 0) - $(date +%s) ) / 86400 ))
  [ -n "$end" ] && [ "$left" -ge "${UPTIME_CERT_DAYS:-14}" ] || { ok=fail; failed=1; }
  printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$ok" "${left}d" "-" "https://$2 (certificate)"
}

check home "https://$domain/"
# A release from before issue 1872 has no /api/status: its cart summary is checked, as before.
# After `fallback_until` every shop has it, and a 404 is a failure.
check shop-status "https://$domain/api/status" cart-summary "https://$domain/api/cart/summary"
check api-health "https://api.$domain/health"
check sitemap "https://$domain/sitemap.xml"
cert certificate "$domain"
exit "$failed"
