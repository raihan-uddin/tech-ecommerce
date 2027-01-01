#!/usr/bin/env bash
# Shared helpers for deploy.sh, backup.sh and restore.sh. Source it; do not run it.

# With DIE_LOG (deploy.sh, upgrade-postgres.sh: deploy.log) the reason stands there too.
die() {
  echo "✖ $*" >&2
  if [ -n "${DIE_LOG:-}" ]; then { echo "$(date -u +%FT%TZ) ✖ $*" >> "$DIE_LOG"; } 2> /dev/null || true; fi
  exit 1
}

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

admin_panel_on() { [[ ",${COMPOSE_PROFILES:-}," == *,admin,* ]]; }

# panel.<domain>, the new admin (issue 2308), with the admin profile only. Public, no Access step
# (owner decision, 31 Dec 2026): its sign-in page answers with no-store, and robots.txt disallows
# everything.
# Uses the caller's expect(), compose() and log().
smoke_panel() { # <version>
  local v=$1 ok=0
  admin_panel_on || return 0
  expect "$v" 200 "panel.$DOMAIN" /login || ok=1
  if compose "$v" exec -T caddy wget -qO- --header "Host: panel.$DOMAIN" \
    http://127.0.0.1:8080/robots.txt 2>/dev/null | grep -qx 'Disallow: /'; then
    log "  ✔ panel.$DOMAIN/robots.txt disallows everything"
  else
    log "  ✖ panel.$DOMAIN/robots.txt does not disallow everything"; ok=1
  fi
  # No page is kept by any cache: each carries its own script nonce (issue 2466, Caddyfile).
  if compose "$v" exec -T caddy wget -S -q -O /dev/null --header "Host: panel.$DOMAIN" \
    http://127.0.0.1:8080/login 2>&1 | tr -d '\r' \
    | grep -Eiq '^[[:space:]]*cache-control:[[:space:]]*no-store[[:space:]]*$'; then
    log "  ✔ panel.$DOMAIN/login is sent with Cache-Control: no-store"
  else
    log "  ✖ panel.$DOMAIN/login is not sent with Cache-Control: no-store"; ok=1
  fi
  return $ok
}

# The new admin switched off (no `admin` in COMPOSE_PROFILES): a container left from when it was
# on is removed, so it no longer answers on panel. and does not start again after a reboot. Starts
# nothing, and says nothing when there is none.
admin_stop_off() {
  local ids
  admin_panel_on && return 0
  if ids=$(docker ps -aq --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" \
    --filter label=com.docker.compose.service=admin) \
    && { [ -z "$ids" ] || xargs docker rm -f <<< "$ids" > /dev/null; }; then
    if [ -n "$ids" ]; then log "  ✔ the new admin is switched off: its container is removed (docs/runbooks/new-admin.md)"; fi
  else
    log "  ⚠⚠⚠ the new admin is switched off, but its container may still run: docker ps"
  fi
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

# The same with the two counts read from the database. <query…>: a command that takes a database and
# a query. A count that cannot be read is unknown. Asks nothing while Access is on.
admin_off_check() { # <query…>
  admin_access_on && return 0
  local cms_users no_mfa
  cms_users=$("$@" payload 'select count(*) from public.users' 2>/dev/null) || cms_users=""
  no_mfa=$("$@" medusa "select count(*) from public.\"user\" u where u.deleted_at is null and not exists (
    select 1 from public.auth_identity ai join public.auth_mfa_factor f on f.auth_identity_id = ai.id
    where ai.app_metadata->>'user_id' = u.id and ai.deleted_at is null
      and f.status = 'enabled' and f.deleted_at is null)" 2>/dev/null) || no_mfa=""
  admin_off_problem "$cms_users" "$no_mfa"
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

# AUTH_MFA_ENCRYPTION_KEY empty (issue 2138): staff cannot set up two-factor sign-in. deploy.sh says
# so in every deploy and goes on: a shop that already runs must stay deployable. Only
# ADMIN_ACCESS=off is refused without the key (admin_off_problem). Never prints the key.
warn_mfa_key() { # <env file>
  [ -z "${AUTH_MFA_ENCRYPTION_KEY:-}" ] || return 0
  log "  ⚠⚠⚠ AUTH_MFA_ENCRYPTION_KEY is empty: staff cannot set up two-factor sign-in"
  log "  ⚠⚠⚠ Put a new key in the vault and in $1 (infra/README.md §2 step 4), then deploy this version again"
}

# Reminder after deploy.sh started the previous release again (docs/runbooks/rollback.md, issue 1741):
# a release from before the CMS account switch does not know it. Prints nothing for "0", or when
# there is no count (no CMS, or its database has no such column yet).
cms_switched_off_note() { # <switched-off CMS accounts> <previous release>
  [[ ${1:-} =~ ^[1-9][0-9]*$ ]] || return 0
  echo "⚠ $1 CMS account(s) are switched off. If $2 is older than that switch, follow \"Switched-off CMS accounts\" in docs/runbooks/rollback.md now"
}

# db_app_role: the Medusa login role, the user part of DATABASE_URL (postgres://medusa:…@…), e.g.
# "medusa". Refuses anything that is not a plain Postgres identifier.
db_app_role() {
  local role
  role=$(printf '%s' "${DATABASE_URL:-}" | sed -nE 's#^postgres(ql)?://([^:@/]+)[:@].*#\2#p')
  [[ $role =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || { echo "✖ cannot read the app role from DATABASE_URL" >&2; return 1; }
  echo "$role"
}

# Docker itself (issue 1897). Compose 5.0.2: before it, `up --wait` ends with an error for a container
# whose health check is switched off (medusa-worker), and a good release would count as failed.
# Engine 25: the first that knows `start_interval`. Prints what is wrong and returns 1, else returns 0.
docker_version_problem() { # <docker compose version --short> <docker version: the engine's>
  local update="sudo apt-get update && sudo apt-get install" bad=""
  _version_from "$1" 5 0 2 \
    || bad="Docker Compose ${1:-(none found)}, needed is 5.0.2 or newer ($update docker-compose-plugin)"
  _version_from "$2" 25 0 0 \
    || bad="${bad:+$bad; }Docker Engine ${2:-(no answer)}, needed is 25 or newer ($update docker-ce docker-ce-cli)"
  [ -z "$bad" ] && return 0
  echo "this server has $bad. See docs/runbooks/deploy.md"
  return 1
}
_version_from() { # <version> <major> <minor> <patch>
  local v=${1#v} a b c
  IFS=. read -r a b c _ <<< "${v%%[-+~]*}"
  [[ "$a.${b:-0}.${c:-0}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 1
  [ $((10#$a * 1000000 + 10#${b:-0} * 1000 + 10#${c:-0})) -ge $(($2 * 1000000 + $3 * 1000 + $4)) ]
}

# --- The way in from the internet: Cloudflare -> cloudflared -> Caddy (issue 1846) ---

_ip_int() {
  local a b c d
  IFS=. read -r a b c d <<< "$1"
  echo $(((10#$a << 24) + (10#$b << 16) + (10#$c << 8) + 10#$d))
}

_nets_overlap() { # <a.b.c.d/len> <a.b.c.d/len>
  local len=${1#*/} other=${2#*/} shift_by
  [ "$other" -lt "$len" ] && len=$other
  shift_by=$((32 - len))
  [ $(($(_ip_int "${1%/*}") >> shift_by)) -eq $(($(_ip_int "${2%/*}") >> shift_by)) ]
}

# Why the network between cloudflared and Caddy cannot be created, and returns 1; else returns 0.
# stdin: "<name> <IPv4 range>" for every Docker network and route of the server. <own>: the name
# of this installation's own network, which may have the range already.
tunnel_net_problem() { # <own>
  local net=${TUNNEL_NET:-10.213.84} own=$1 name range used=""
  local octet='(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])'
  if [[ ! $net =~ ^$octet\.$octet\.$octet$ ]]; then
    echo "TUNNEL_NET=$net: use the first three numbers of a private network, e.g. 10.213.84 (production.env.example)"
    return 1
  fi
  while read -r name range || [ -n "$name" ]; do
    [[ $range =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+(/[0-9]+)?$ ]] || continue
    [[ $range == */* ]] || range=$range/32
    # A VPN's "all traffic" routes (0.0.0.0/1 and the like) take no range.
    [ "${range#*/}" -ge 8 ] || continue
    if [ "$name $range" = "$own $net.0/29" ]; then return 0; fi
    if _nets_overlap "$net.0/29" "$range"; then used="$name ($range)"; fi
  done
  [ -z "$used" ] && return 0
  echo "TUNNEL_NET=$net: $net.0/29 is already used on this server by $used. Set TUNNEL_NET in the env file to three other numbers, outside that range"
  return 1
}

# Every public hostname of the tunnel must go to Caddy: cloudflared reaches nothing else.
# stdin: cloudflared's log, which has the list each time Cloudflare sent it (the newest counts).
# Prints the other targets and returns 1; returns 2 when the log does not show the whole list, or
# the list has no hostname that goes to Caddy.
tunnel_other_targets() {
  local list services other
  list=$(sed -n 's/\\//g; /Updated to new configuration/p' | tail -n 1)
  services=$(grep -oE '"service": ?"[^"]*"' <<< "$list" | sed -E 's/^"service": ?"//; s/"$//' || true)
  other=$(grep -vxE 'http://caddy:8080/?|http_status:404|' <<< "$services" | sort -u || true)
  if [ -n "$other" ]; then echo "$other"; return 1; fi
  grep -qxE 'http://caddy:8080/?' <<< "$services" || return 2
  [ "$(grep -o '"service"' <<< "$list" | wc -l)" -eq "$(grep -c . <<< "$services")" ] || return 2
}

outside_status() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://api.$DOMAIN/health" 2>/dev/null || true
}

# After the switch: does the API answer from outside, through Cloudflare? <before> is what it
# answered before. Returns 1 (roll back) only when it answered 200 then and, after a minute of
# tries, 404 or 5xx now: what Cloudflare and the tunnel say when they cannot reach the shop. Any
# other answer, or none (the server's own internet or DNS, Cloudflare refusing the server's
# request), says nothing about the release and only warns, like no 200 before either (first
# install, no DNS yet, a lock before the opening).
# Uses the caller's log().
check_outside() { # <before>
  local got end=$((SECONDS + 60))
  while :; do
    got=$(outside_status)
    if [ "$got" = 200 ]; then log "  ✔ https://api.$DOMAIN/health → 200 (from outside)"; return 0; fi
    [ "$SECONDS" -lt "$end" ] || break
    sleep 5
  done
  if [[ $1 = 200 && $got =~ ^(404|5[0-9][0-9])$ ]]; then
    log "  ✖ https://api.$DOMAIN/health → $got from outside; it answered 200 before this release"
    return 1
  fi
  log "  ⚠⚠⚠ MANUAL CHECK NEEDED: https://api.$DOMAIN/health → ${got:-no answer} from outside (${1:-no answer} before this release). The release stays."
  log "  ⚠⚠⚠ Open it in a browser. No answer: infra/README.md §2, the tunnel's public hostnames."
}

# --- The databases' files and the images that open them (Dependabot PRs 1720 to 1724) ---
# Postgres 17 and older: volume postgres-data. From 18: postgres-data-<major>, filled by
# upgrade-postgres.sh, with its state in the file upgrade-state:
#   copying  being filled, or a copy that failed: never used by the shop
#   ready    complete and compared, not in use yet
#   live     the shop's data
#   left     was live, then the shop went back to the older version
# No such file: that Postgres was installed new.

# Prints a file of a volume of this installation; nothing when the volume or the file is not there.
# With `version`, "unknown" when the volume holds other files but not that one.
# A volume that does not exist yet must not be made by looking at it.
read_volume() { # <Postgres image> <volume, without the project> <file> [version]
  local v="${COMPOSE_PROJECT_NAME}_$2" found
  found=$(docker volume ls -q -f "name=^$v\$") || return 1
  [ -n "$found" ] || return 0
  docker run --rm --network none -v "$v:/files:ro" --entrypoint sh "$1" \
    -c 'if [ -e "/files/$1" ]; then cat "/files/$1"
      elif [ -n "$2" ] && [ -n "$(find /files -type f ! -name upgrade-state | head -n 1)" ]; then echo unknown; fi' sh "$3" "${4:-}"
}

# "<major> <volume>" of the files that are the shop's data now; nothing when there are none yet;
# "unclear" when two volumes hold a database and nothing says which one the shop uses; "unknown"
# when its volume holds files without a version.
live_postgres() { # <Postgres image>
  local old new n state volumes
  old=$(read_volume "$1" postgres-data PG_VERSION version) || return 1
  volumes=$(docker volume ls -q -f "name=^${COMPOSE_PROJECT_NAME}_postgres-data-[0-9]+\$") || return 1
  for n in $(sed 's/.*-//' <<< "$volumes" | sort -rn); do
    new=$(read_volume "$1" "postgres-data-$n" "$n/docker/PG_VERSION" version) || return 1
    [ -n "$new" ] || continue
    state=$(read_volume "$1" "postgres-data-$n" upgrade-state) || return 1
    case "$state" in
      live) ;;
      "") if [ -n "$old" ]; then echo unclear; return 0; fi ;;
      *) continue ;;
    esac
    echo "$new postgres-data-$n"
    return 0
  done
  [ -z "$old" ] || echo "$old postgres-data"
}

compose_postgres_image() { sed -nE 's/^ +image: (postgres:[^ ]+).*/\1/p' "$1"; } # <compose file>
postgres_major() { local v=${1#postgres:}; echo "${v%%[!0-9]*}"; } # <image>

# Why the release's Postgres or Meilisearch cannot open the installation's files, and returns 1;
# else returns 0. Postgres opens files of its own major version only, Meilisearch of exactly its
# own version. "" = no files yet (first install), or not known: nothing to say.
data_version_problem() { # <Postgres of the files> <of the release> <Meilisearch of the files> <of the release> <upgrade command>
  local safe="Nothing was changed and the shop keeps running."
  if [ "$1" = unclear ]; then
    echo "this server has two Postgres volumes with a database and nothing says which one the shop uses. $safe See docs/runbooks/postgres-upgrade.md"
    return 1
  fi
  if [ "$1" = unknown ] || [ "$3" = unknown ]; then
    echo "the volume of $([ "$1" = unknown ] && echo Postgres || echo Meilisearch) holds files, but not the one that says which version they are from. $safe Look into the volume first"
    return 1
  fi
  if [ -n "$1" ] && [ -n "$2" ] && [ "$1" -lt "$2" ]; then
    echo "this shop's database files are from Postgres $1, but this release brings Postgres $2, which cannot open them. $safe Move the data first (docs/runbooks/postgres-upgrade.md), with: $5"
    return 1
  fi
  if [ -n "$1" ] && [ -n "$2" ] && [ "$1" -gt "$2" ]; then
    echo "this shop's data is in Postgres $1, but this release brings Postgres $2: it would start with the old data from before the upgrade, without the orders since then. $safe Deploy a release with Postgres $1, or read \"Going back\" in docs/runbooks/postgres-upgrade.md"
    return 1
  fi
  if [ -n "$3" ] && [ -n "$4" ] && [ "$3" != "$4" ]; then
    echo "this shop's search files are from Meilisearch $3, but this release brings Meilisearch $4, which cannot open them. $safe Deploy a release with Meilisearch $3 (docs/runbooks/deploy.md, \"Database versions\")"
    return 1
  fi
}

# A deploy that was stopped in the middle of the switch leaves new containers that were never started,
# still under Compose's own passing name (<12 characters>_<name>). With them the next `up` removes the
# new one, does not start the old one, and fails (seen with Compose 5.8.1). So before every `up` that
# may follow such a stop, the way back too. Never a reason to stop.
clear_half_made() {
  docker ps -a --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" --filter status=created \
    --format '{{.ID}} {{.Names}}' | awk '$2 ~ /^[0-9a-f]+_/ { print $1 }' | xargs -r docker rm > /dev/null \
    || log "  ⚠ could not remove half-made containers of an earlier deploy"
}
