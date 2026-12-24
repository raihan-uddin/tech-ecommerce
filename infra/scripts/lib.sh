#!/usr/bin/env bash
# Shared helpers for deploy.sh, backup.sh and restore.sh. Source it; do not run it.

die() { echo "✖ $*" >&2; exit 1; }

file_mode() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }

# load_env <file>: export KEY=value lines WITHOUT running the file as shell code.
# Refuses a file that is not mode 600, and values with spaces, quotes, backslashes or "$"
# (Docker Compose would interpolate "$" too). Blank lines and "# comments" are skipped; an
# unquoted " # comment" after a value is dropped, as Compose does.
load_env() {
  local file=$1 n=0 line key value
  [ -f "$file" ] || die "$file not found"
  [ "$(file_mode "$file")" = 600 ] || die "$file must be mode 600 (chmod 600 $file)"
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    line=${line%%[[:space:]]#*}
    line=${line%"${line##*[![:space:]]}"}
    case "$line" in "" | "#"*) continue ;; esac
    [[ $line =~ ^[A-Za-z_][A-Za-z0-9_]*=[^[:space:]\$\"\'\`\\]*$ ]] \
      || die "$file line $n: use KEY=value with no spaces, quotes, backslashes or \$ in the value"
    key=${line%%=*}
    value=${line#*=}
    export "$key=$value"
  done < "$file"
}

# send_alert_mail <subject> <body file> <work dir>: emails ALERT_EMAIL_TO over SMTP with curl, the
# one delivery path of every server-side alert (log-alerts.sh, backup-freshness.sh). The SMTP
# password reaches curl through a mode-600 config file in <work dir> (the caller removes that
# directory), never the command line. A failed send, or one that takes over a minute, returns
# non-zero.
send_alert_mail() {
  local subject=$1 body=$2 work=$3 rcpts=() to r
  : "${ALERT_EMAIL_TO:?}" "${ALERT_EMAIL_FROM:?}" "${ALERT_SMTP_URL:?}" "${ALERT_SMTP_USER:?}" "${ALERT_SMTP_PASSWORD:?}"
  {
    printf 'From: %s\r\nTo: %s\r\nSubject: %s\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n' \
      "$ALERT_EMAIL_FROM" "$ALERT_EMAIL_TO" "$subject"
    cat "$body"
  } > "$work/mail.txt"
  (umask 077 && printf 'url = "%s"\nuser = "%s:%s"\n' \
    "$ALERT_SMTP_URL" "$ALERT_SMTP_USER" "$ALERT_SMTP_PASSWORD" > "$work/curl.conf")
  # Each recipient is one --mail-rcpt (comma-separated list in ALERT_EMAIL_TO).
  IFS=',' read -ra to <<< "$ALERT_EMAIL_TO"
  for r in "${to[@]}"; do rcpts+=(--mail-rcpt "$r"); done
  curl -fsS --max-time 60 --ssl-reqd -K "$work/curl.conf" --mail-from "$ALERT_EMAIL_FROM" "${rcpts[@]}" \
    --upload-file "$work/mail.txt"
}

# ADMIN_ACCESS (owner decision, 19 Dec 2026): the Cloudflare Access check in front of Medusa's
# admin on admin. is on unless the env file says exactly "off" (infra/caddy/Caddyfile applies the
# same rule). The CMS (/cms) stays behind Access in every mode (security review of #1474, M1).
admin_access_on() { [ "${ADMIN_ACCESS:-on}" != off ]; }

# The admin. part of deploy.sh's smoke test. Uses the caller's expect() and log().
smoke_admin() { # <version>
  local v=$1 ok=0
  if admin_access_on; then
    expect "$v" 403 "admin.$DOMAIN" /app || ok=1
    # A well-formed but invalid Access token is refused at the origin too (issue 676: Caddy asks
    # access-verify, which checks the signature, issuer, AUD and expiry).
    expect "$v" 403 "admin.$DOMAIN" /app \
      --header "Cf-Access-Jwt-Assertion: smoke.test.token" || ok=1
  else
    log "  ⚠⚠⚠ ADMIN_ACCESS=off: admin.$DOMAIN/app is NOT behind Cloudflare Access, its own logins are the only door"
    log "  ⚠⚠⚠ docs/runbooks/cloudflare-access.md \"Turning it back on\" restores it"
    # The admin's own login page (wget follows redirects: the last status counts).
    expect "$v" "200|301|302|307|308" "admin.$DOMAIN" /app || ok=1
    # Never indexed: Caddy's own robots.txt on admin. (which also sends X-Robots-Tag noindex).
    expect "$v" 200 "admin.$DOMAIN" /robots.txt || ok=1
    # Medusa's local-file paths are never served on admin. either (security review M4).
    expect "$v" 404 "admin.$DOMAIN" /static/private-smoke-test.csv || ok=1
  fi
  # The CMS: behind Access in both modes, also against a forged token.
  expect "$v" 403 "admin.$DOMAIN" /cms || ok=1
  expect "$v" 403 "admin.$DOMAIN" /cms \
    --header "Cf-Access-Jwt-Assertion: smoke.test.token" || ok=1
  return $ok
}

# Before ADMIN_ACCESS=off is deployed (security review of #1474, M1c, L3 and its re-check):
# prints why it must not go ahead and returns 1, else returns 0 (printing a warning, if any).
# <cms users>: how many CMS accounts exist; <no mfa>: how many staff accounts have no two-factor
# ("" or anything not a number = unknown).
admin_off_problem() { # <cms users> <no mfa>
  admin_access_on && return 0
  if [ -z "${AUTH_MFA_ENCRYPTION_KEY:-}" ]; then
    echo "ADMIN_ACCESS=off needs AUTH_MFA_ENCRYPTION_KEY, so staff can enrol two-factor sign-in (production.env.example)"
    return 1
  fi
  # A CMS with no account offers "create the first user" (who becomes its owner) to whoever opens it.
  if [[ ",${COMPOSE_PROFILES:-}," == *,cms,* && ! ${1:-} =~ ^[1-9][0-9]*$ ]]; then
    echo "ADMIN_ACCESS=off while the CMS has no account (or it could not be counted): create the owner's CMS account first"
    return 1
  fi
  if [ "${2:-}" != 0 ]; then
    local n=${2:-}
    [[ $n =~ ^[0-9]+$ ]] || n="an unknown number of"
    if [ "${ADMIN_ACCESS_ALLOW_NO_MFA:-}" != yes ]; then
      echo "ADMIN_ACCESS=off while $n staff account(s) have no two-factor sign-in: enrol or remove them first (docs/runbooks/cloudflare-access.md), or set ADMIN_ACCESS_ALLOW_NO_MFA=yes to accept the risk"
      return 1
    fi
    echo "⚠⚠⚠ ADMIN_ACCESS_ALLOW_NO_MFA=yes: admin. is open to the internet while $n staff account(s) have no two-factor sign-in"
  fi
  return 0
}

# Before every deploy after the first (Medusa 2.25 shows less than older versions did): prints what
# customers would not see and returns 1 to stop the deploy. <lines>: the output of
# infra/postgres/shop-visibility.sql; <read ok>: "yes" when that query ran.
# Products stop the deploy, unless ALLOW_HIDDEN_PRODUCTS=yes. Subcategories are only a warning:
# switching one off is something staff do on purpose.
shop_visibility_problem() { # <lines> <read ok>
  local products categories n
  if [ "${2:-}" != yes ]; then
    echo "⚠⚠⚠ could not check which published products the shop leaves out: look at the shop after the deploy (docs/runbooks/medusa-upgrade.md)"
    return 0
  fi
  products=$(sed -n 's/^product|//p' <<< "$1")
  categories=$(sed -n 's/^category|//p' <<< "$1")
  if [ -n "$categories" ]; then
    n=$(wc -l <<< "$categories" | tr -d ' ')
    echo "⚠⚠⚠ $n switched-off or internal subcategories are not shown in the shop: $(first_names "$categories")"
  fi
  [ -n "$products" ] || return 0
  n=$(wc -l <<< "$products" | tr -d ' ')
  if [ "${ALLOW_HIDDEN_PRODUCTS:-}" = yes ]; then
    echo "⚠⚠⚠ ALLOW_HIDDEN_PRODUCTS=yes: $n published product(s) are not shown in the shop: $(first_names "$products")"
    return 0
  fi
  echo "$n published product(s) are in no sales channel of the shop, so customers would not see them: $(first_names "$products"). Add them to the sales channel in admin (or unpublish them), or set ALLOW_HIDDEN_PRODUCTS=yes to go on (docs/runbooks/medusa-upgrade.md)"
  return 1
}
first_names() { awk 'NR <= 10 { printf "%s%s", (NR > 1 ? ", " : ""), $0 } END { if (NR > 10) printf ", and %d more", NR - 10 }' <<< "$1"; }

# db_app_role: the Medusa login role, the user part of DATABASE_URL (postgres://medusa:…@…), e.g.
# "medusa". Refuses anything that is not a plain Postgres identifier.
db_app_role() {
  local role
  role=$(printf '%s' "${DATABASE_URL:-}" | sed -nE 's#^postgres(ql)?://([^:@/]+)[:@].*#\2#p')
  [[ $role =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || { echo "✖ cannot read the app role from DATABASE_URL" >&2; return 1; }
  echo "$role"
}
