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

# ADMIN_ACCESS (owner decision, 19 Dec 2026): the Cloudflare Access check in front of admin. is on
# unless the env file says exactly "off" (infra/caddy/Caddyfile applies the same rule).
admin_access_on() { [ "${ADMIN_ACCESS:-on}" != off ]; }

# The admin. part of deploy.sh's smoke test. Uses the caller's expect() and log().
smoke_admin() { # <version>
  local v=$1 ok=0
  if admin_access_on; then
    expect "$v" 403 "admin.$DOMAIN" /app || ok=1
    expect "$v" 403 "admin.$DOMAIN" /cms || ok=1
    # A well-formed but invalid Access token is refused at the origin too (issue 676: Caddy asks
    # access-verify, which checks the signature, issuer, AUD and expiry).
    expect "$v" 403 "admin.$DOMAIN" /app \
      --header "Cf-Access-Jwt-Assertion: smoke.test.token" || ok=1
    expect "$v" 403 "admin.$DOMAIN" /cms \
      --header "Cf-Access-Jwt-Assertion: smoke.test.token" || ok=1
  else
    log "  ⚠⚠⚠ ADMIN_ACCESS=off: admin.$DOMAIN is NOT behind Cloudflare Access, its own logins are the only door"
    log "  ⚠⚠⚠ docs/runbooks/cloudflare-access.md \"Turning it back on\" restores it"
    # The admin's own login page (wget follows redirects: the last status counts).
    expect "$v" "200|301|302|307|308" "admin.$DOMAIN" /app || ok=1
    # The CMS login page, when the CMS runs (without the cms profile Caddy answers 502 there).
    if [[ ",${COMPOSE_PROFILES:-}," == *,cms,* ]]; then
      expect "$v" "200|301|302|303|307|308" "admin.$DOMAIN" /cms || ok=1
    fi
    # Never indexed: Caddy's own robots.txt on admin. (which also sends X-Robots-Tag noindex).
    expect "$v" 200 "admin.$DOMAIN" /robots.txt || ok=1
    # Medusa's local-file paths are never served on admin. either (security review M4).
    expect "$v" 404 "admin.$DOMAIN" /static/private-smoke-test.csv || ok=1
  fi
  return $ok
}
