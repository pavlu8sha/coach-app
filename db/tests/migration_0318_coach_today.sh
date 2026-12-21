#!/usr/bin/env bash
# Clone only an already migrated local test database and verify release/rollback boundaries.
set -euo pipefail
cd "$(dirname "$0")/../.."
src="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
[[ "$src" =~ ^[A-Za-z_][A-Za-z0-9_]{0,42}$ ]] || { echo 'Unsafe synthetic DB name' >&2; exit 2; }
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
db="${src}_m318_${BASHPID}"
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
maintenance() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
migration=db/migrations/0318_coach_today.sql
rollback=db/ops/rollback-0318-coach-today.sql
expect_st() {
  local actual
  actual="$(q -f db/ops/preflight.sql | awk -F'|' '$1=="0318_coach_today"{print $3}')"
  [[ "$1" == "$actual" ]] || { echo "not ok - 0318 preflight expected $1, got $actual"; exit 1; }
}
refuse() {
  local msg
  if msg="$(q -v VERBOSITY=verbose -f "$1" 2>&1)" || [[ "$msg" != *'55000:'*"$2"* ]]; then
    printf 'not ok - expected 0318 refusal %s; got: %s\n' "$2" "$msg"; exit 1
  fi
}
rpc() {
  q -c "select oid,proowner,proacl,pg_get_functiondef(oid) from pg_proc where oid=to_regprocedure('public.coach_today(text)')"
}
preserve() {
  local before
  before="$(rpc)"
  [[ -n "$before" ]]
  refuse "$rollback" 'rollback refuses an unrecognized coach_today'
  [[ "$before" == "$(rpc)" ]]
}
ok() { printf 'ok - 0318 %s\n' "$1"; }
maintenance -c "create database \"$db\" template \"$src\""
trap 'maintenance -c "drop database \"$db\""' EXIT

# The dependent summary in the fully migrated synthetic template must be removed first.
refuse "$rollback" 'Rollback 0356 before 0318'
q -f db/ops/rollback-0356-coach-today-club-match.sql
expect_st APPLIED
q -f "$rollback"; expect_st NOT_APPLIED
q -f "$rollback"; expect_st NOT_APPLIED
ok 'canonical rollback and absent rollback no-op'

q -f db/ops/rollback-0317-coach-workspace.sql
refuse "$migration" 'canonical 0317'
expect_st NOT_APPLIED
q -f db/migrations/0317_coach_workspace.sql
ok 'requires applied canonical 0317'

q -c 'alter table public.trainer_groups rename column valid_to to drift_valid_to'
refuse "$migration" 'canonical 0295'
expect_st NOT_APPLIED
q -c 'alter table public.trainer_groups rename column drift_valid_to to valid_to'
ok 'partial 0295 rejected before installation'

q -c 'alter table public.schedule_day_changes rename column new_starts to drift_new_starts'
refuse "$migration" 'canonical schedule'
expect_st NOT_APPLIED
q -c 'alter table public.schedule_day_changes rename column drift_new_starts to new_starts'
ok 'partial 0280 rejected before installation'

{
  printf '%s\n' 'begin;' 'set local search_path = public, pg_catalog;'
  sed -E '/^[[:space:]]*([Bb][Ee][Gg][Ii][Nn]|[Cc][Oo][Mm][Mm][Ii][Tt])[[:space:]]*;[[:space:]]*$/d' "$migration"
  printf '%s\n' 'create table trainer_today_bundle_probe (ino int);' \
    "select current_setting('search_path') = 'public, pg_catalog' and to_regclass('public.trainer_today_bundle_probe') is not null;" 'rollback;'
} | q | grep -qx t
expect_st NOT_APPLIED
ok 'preserves transaction namespace in the combined migration bundle'

q -c 'alter default privileges in schema public grant execute on functions to pg_read_all_stats'
refuse "$migration" 'unexpected coach_today'
expect_st NOT_APPLIED
q -c 'alter default privileges in schema public revoke execute on functions from pg_read_all_stats'
q -c 'alter default privileges in schema public grant execute on functions to anon, service_role' \
  -c 'alter default privileges in schema public grant execute on functions to authenticated with grant option'
q -f "$migration"
expect_st APPLIED
ok 'unknown Supabase default EXECUTE rolls back DDL; known defaults stripped'

refuse "$migration" 'preexisting coach_today'
expect_st APPLIED
ok 'repeat apply refuses without changing installed version'

q -c 'alter table public.schedule_day_changes rename column new_starts to drift_new_starts'
expect_st UNKNOWN
q -c 'alter table public.schedule_day_changes rename column drift_new_starts to new_starts'
expect_st APPLIED
ok 'post-install schedule drift is UNKNOWN'

q -c 'grant execute on function public.coach_today(text) to authenticated with grant option'
expect_st UNKNOWN; preserve
q -c 'revoke grant option for execute on function public.coach_today(text) from authenticated'
expect_st APPLIED
ok 'unexpected grant option is UNKNOWN and preserved by rollback'

q -c "create function public.coach_today(x int) returns int language sql as 'select x'"
expect_st UNKNOWN; preserve
q -c 'drop function public.coach_today(int)'
expect_st APPLIED
ok 'same-name overload makes guarded rollback refuse'

q <<'SQL'
create or replace function public.coach_today(p_block text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin return '{}'::jsonb; end $$;
SQL
expect_st UNKNOWN
refuse "$migration" 'preexisting coach_today'
preserve
ok 'same-signature different body stays unchanged after both refusals'
