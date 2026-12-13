#!/usr/bin/env bash
# Post-deploy speed check for ONE storefront (issue 1098). Read-only: GET requests only, no
# secrets, one request at a time.
#
#   infra/scripts/speed-check.sh <base-url> [category-path] [product-path]
#   e.g. infra/scripts/speed-check.sh https://shop.example
#
# - Each page is fetched 3 times: run 1 is usually cold (first render after a deploy or cache
#   expiry), runs 2-3 warm. Prints status, time to first byte and total time per run.
# - The category and product default to the first <loc> of /sitemaps/categories.xml and
#   /sitemaps/products.xml, so the script needs no client-specific paths.
# - Then one PageSpeed Insights run (mobile) for the home page: performance score, Speed Index,
#   LCP, FCP, TBT, CLS, server response time. Without a key Google's shared daily quota is often
#   used up (429); set PSI_KEY to your own API key in the environment (never in this file).
# Env: RUNS (default 3), PAUSE seconds between requests (default 1), SKIP_PSI=1 to skip PSI,
#      PSI_KEY (optional).
set -euo pipefail

[ $# -ge 1 ] || { echo "usage: $0 <base-url> [category-path] [product-path]" >&2; exit 2; }
BASE=${1%/}
RUNS=${RUNS:-3}
PAUSE=${PAUSE:-1}
UA="speed-check/1.0 (post-deploy check)"

command -v curl >/dev/null || { echo "curl is required" >&2; exit 2; }
command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 2; }

# First <loc> of a sitemap, as a path ("" when the sitemap is missing or empty).
first_path() {
  curl -fsS -A "$UA" --max-time 30 "$BASE$1" 2>/dev/null |
    python3 -c 'import re,sys,urllib.parse as u
m=re.search(r"<loc>\s*([^<\s]+)\s*</loc>", sys.stdin.read())
if m:
    p=u.urlsplit(m.group(1)); print(p.path + ("?" + p.query if p.query else ""))' || true
}

CATEGORY=${2:-$(first_path /sitemaps/categories.xml)}
PRODUCT=${3:-$(first_path /sitemaps/products.xml)}

PATHS=(/ /bn "${CATEGORY:-}" "${PRODUCT:-}" "/search?q=dahua" /cart /llms.txt /feeds/google.xml)

echo "Speed check: $BASE  ($(date -u +%Y-%m-%dT%H:%M:%SZ), $RUNS runs per page)"
printf '%-48s %4s %6s %10s %10s %9s\n' "path" "run" "status" "ttfb_s" "total_s" "bytes"
for path in "${PATHS[@]}"; do
  if [ -z "$path" ]; then
    echo "(skipped: no category or product path found in the sitemaps; pass it as an argument)"
    continue
  fi
  for run in $(seq 1 "$RUNS"); do
    out=$(curl -sS -o /dev/null -A "$UA" --compressed --max-time 60 \
      -w '%{http_code} %{time_starttransfer} %{time_total} %{size_download}' \
      "$BASE$path" 2>/dev/null || echo "ERR 0 0 0")
    read -r code ttfb total bytes <<<"$out"
    printf '%-48s %4s %6s %10.3f %10.3f %9s\n' "${path:0:48}" "$run" "$code" "$ttfb" "$total" "$bytes"
    sleep "$PAUSE"
  done
done

[ "${SKIP_PSI:-}" = "1" ] && exit 0

echo
echo "PageSpeed Insights (mobile) for $BASE/ ..."
PSI="https://www.googleapis.com/pagespeedonline/v5/runPagespeed"
curl -sS -G --max-time 180 -A "$UA" "$PSI" \
  --data-urlencode "url=$BASE/" --data-urlencode "strategy=mobile" \
  --data-urlencode "category=performance" ${PSI_KEY:+--data-urlencode "key=$PSI_KEY"} |
  python3 -c 'import json,sys
d=json.load(sys.stdin)
if "error" in d:
    print("PSI error:", d["error"].get("code"), d["error"].get("message", "")[:200]); sys.exit(0)
lr=d["lighthouseResult"]; a=lr["audits"]
score=lr["categories"]["performance"]["score"]
print("performance", round(score * 100) if score is not None else "n/a")
for k, label in [("speed-index","Speed Index"),("largest-contentful-paint","LCP"),
                 ("first-contentful-paint","FCP"),("total-blocking-time","TBT"),
                 ("cumulative-layout-shift","CLS"),("server-response-time","server response")]:
    value = a.get(k, {}).get("displayValue", "n/a")
    print(label.ljust(16), value)'
