#!/usr/bin/env bash
# Isolated CRLF / standalone-CR drift validation for 0403; no production data.
set -euo pipefail
cd "$(dirname "$0")/../.."
src=${DB_NAME:-kickstart_test}
PSQL=${PSQL:-psql}
[[ "$src" =~ ^[A-Za-z_][A-Za-z0-9_]{0,42}$ ]] || exit 2
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$PSQL" != *$'\n'* && "$PSQL" != *$'\r'* ]] || exit 2
IFS=$' \t' read -r -a psql_argv <<< "$PSQL"
((${#psql_argv[@]} > 0)) || exit 2
db="${src}_m403_${BASHPID}"
q() { "${psql_argv[@]}" -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
maintenance() { "${psql_argv[@]}" -XqAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
maintenance -c "create database \"$db\" template \"$src\""
trap 'maintenance -c "drop database \"$db\""' EXIT
m=db/migrations/0403_coach_today_week_matches.sql
rb=db/ops/rollback-0403-coach-today-week-matches.sql
status() { q -f db/ops/preflight.sql | awk -F'|' '$1=="0403_coach_today_week_matches" {print $3}'; }
refuse() {
  local result
  if result="$(q -f "$1" 2>&1)" || [[ "$result" != *"$2"* ]]; then
    echo "not ok - expected rejection: $2; got: $result" >&2
    exit 1
  fi
}
rewrite() {
  q -v target="$1" -v mode="$2" <<'SQL'
with x as (
  select p.prosrc,pg_catalog.pg_get_functiondef(p.oid) as definition
  from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure(:'target')
), y as (
  select prosrc,definition,case :'mode'
    when 'crlf' then replace(prosrc,chr(10),chr(13)||chr(10))
    when 'isolated' then prosrc||chr(13)
    when 'restore-crlf' then replace(prosrc,chr(13)||chr(10),chr(10))
    when 'restore-isolated' then left(prosrc,length(prosrc)-1)
  end as next_body from x
)
select replace(definition,prosrc,next_body) from y
\gexec
SQL
}
sig='public.coach_today_week_matches(text)'
legacy='public.coach_today_club_match()'
body_hash() {
  q -c "select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex') from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('$sig')"
}
expected='3c7d4feb522e6cbf3706617eb9d3b4d2e56f74adc78e8355fe3c8bfc0e1a8795'
[[ "$(body_hash)" == "$expected" ]]
[[ "$(status)" == APPLIED ]]
rewrite "$sig" isolated
[[ "$(status)" == UNKNOWN ]]
refuse "$rb" '0403 rollback refuses unrecognized weekly match definition or grants'
[[ "$(status)" == UNKNOWN ]]
rewrite "$sig" restore-isolated
[[ "$(status)" == APPLIED ]]
rewrite "$sig" crlf
[[ "$(status)" == APPLIED ]]
q -f "$rb"
[[ "$(status)" == NOT_APPLIED ]]
rewrite "$legacy" isolated
refuse "$m" '0403 requires canonical 0318 and 0356'
[[ "$(status)" == NOT_APPLIED ]]
rewrite "$legacy" restore-isolated
rewrite "$legacy" crlf
q -f "$m"
[[ "$(status)" == APPLIED ]]
rewrite "$legacy" restore-crlf
[[ "$(status)" == APPLIED ]]
[[ "$(body_hash)" == "$expected" ]]
echo 'ok - 0403 exact CRLF normalization, isolated CR refusal, rollback and reapply'
