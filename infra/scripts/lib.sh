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

# db_app_role: the Medusa login role, the user part of DATABASE_URL (postgres://medusa:…@…), e.g.
# "medusa". Refuses anything that is not a plain Postgres identifier.
db_app_role() {
  local role
  role=$(printf '%s' "${DATABASE_URL:-}" | sed -nE 's#^postgres(ql)?://([^:@/]+)[:@].*#\2#p')
  [[ $role =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || { echo "✖ cannot read the app role from DATABASE_URL" >&2; return 1; }
  echo "$role"
}
