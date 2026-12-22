#!/usr/bin/env bash
# Exercise only a cloned, already migrated LOCAL synthetic database.
set -euo pipefail
cd "$(dirname "$0")/../.."
src=${DB_NAME:-kickstart_test}; PSQL=${PSQL:-psql}
[[ "$src" =~ ^[A-Za-z_][A-Za-z0-9_]{0,42}$ ]] || exit 2
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
db="${src}_m356_${BASHPID}"
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
maintenance() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
maintenance -c "create database \"$db\" template \"$src\""
trap 'maintenance -c "drop database \"$db\""' EXIT
m=db/migrations/0356_coach_today_club_match.sql
rb=db/ops/rollback-0356-coach-today-club-match.sql
expect() { [[ "$(q -f db/ops/preflight.sql | awk -F'|' '$1=="0356_coach_today_club_match"{print $3}')" == "$1" ]]; }
refuse() {
  local result
  if result="$(q -v VERBOSITY=verbose -f "$1" 2>&1)" || [[ "$result" != *'55000:'*"$2"* ]]; then
    echo "not ok - unexpected result: $result" >&2; exit 1
  fi
}
expect APPLIED
refuse "$m" 'preexisting'
q -c 'grant execute on function public.coach_today_club_match() to anon'
expect UNKNOWN; refuse "$rb" 'unrecognized'; q -c 'revoke execute on function public.coach_today_club_match() from anon'
expect APPLIED
q -f "$rb"; expect NOT_APPLIED; q -f "$rb"; expect NOT_APPLIED
q -c 'alter default privileges in schema public grant execute on functions to pg_read_all_stats'
refuse "$m" 'unexpected'; expect NOT_APPLIED
q -c 'alter default privileges in schema public revoke execute on functions from pg_read_all_stats'
q -c 'alter default privileges in schema public grant execute on functions to anon,service_role' \
  -c 'alter default privileges in schema public grant execute on functions to authenticated with grant option'
q -f "$m"; expect APPLIED; q -f "$rb"; expect NOT_APPLIED
q -f db/ops/rollback-0318-coach-today.sql
refuse "$m" 'requires canonical 0318'; expect NOT_APPLIED
echo 'ok - 0356 canonical apply, rollback and reapply; prerequisite, drift and unexpected grants fail closed'
