#!/usr/bin/env bash
# Canonical 0317 compatibility and drift controls. Clone an already migrated
# synthetic test database from run-db-tests.sh; never modify the source database.
set -euo pipefail
cd "$(dirname "$0")/../.."
src="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
[[ "$src" =~ ^[A-Za-z_][A-Za-z0-9_]{0,42}$ ]] || { echo 'Unsafe synthetic DB name' >&2; exit 2; }
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
db="${src}_m317_${BASHPID}"
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
maintenance() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
migration=db/migrations/0317_coach_workspace.sql
rollback=db/ops/rollback-0317-coach-workspace.sql
preflight() { q -f db/ops/preflight.sql | awk -F'|' '$1=="0317_coach_workspace"{print $3}'; }
expect_state() {
  local st; st="$(preflight)"
  [[ "$st" == "$1" ]] || { printf 'not ok - 0317 preflight %s, expected %s\n' "$st" "$1"; exit 1; }
}
expect_failure() {
  local msg
  if msg="$(q -f "$1" 2>&1)" || [[ "$msg" != *"$2"* ]]; then
    printf 'not ok - expected 0317 refusal %s; got: %s\n' "$2" "$msg"; exit 1
  fi
}
snapshot() {
  q -c "select oid,proowner,coalesce(proacl::text,''),pg_get_functiondef(oid) from pg_proc where oid=to_regprocedure('public.coach_workspace(boolean)')"
}
workspace_exists() { [[ -n "$(snapshot)" ]]; }
expect_rollback_preserved() {
  local before; before="$(snapshot)"; [[ -n "$before" ]]
  expect_failure "$rollback" 'rollback refuses an unrecognized coach_workspace'
  [[ "$(snapshot)" == "$before" ]]
}
ok() { printf 'ok - 0317 %s\n' "$1"; }
maintenance -c "create database \"$db\" template \"$src\""
trap 'maintenance -c "drop database \"$db\""' EXIT

expect_state APPLIED
q -f "$rollback"; expect_state NOT_APPLIED
q -f "$rollback"; expect_state NOT_APPLIED
ok 'canonical rollback and empty no-op'

# make-apply-bundle.sh wraps statements from all numbered migrations in a
# shared transaction. 0317 must not reset the namespace for later files.
{
  printf '%s\n' 'begin;' 'set local search_path = public, pg_catalog;'
  sed -E '/^[[:space:]]*([Bb][Ee][Gg][Ii][Nn]|[Cc][Oo][Mm][Mm][Ii][Tt])[[:space:]]*;[[:space:]]*$/d' "$migration"
  printf '%s\n' 'create table trainer_bundle_probe (ino int);' \
    "select current_setting('search_path') = 'public, pg_catalog' and to_regclass('public.trainer_bundle_probe') is not null;" 'rollback;'
} | q | grep -qx t
expect_state NOT_APPLIED
ok 'bundled 0317 preserves transaction namespace for a later unqualified migration'

q -c 'alter table public.trainer_groups rename column valid_to to drift_valid_to'
expect_failure "$migration" 'canonical 0295 registry columns, private tables and scoped keys'
! workspace_exists
q -c 'alter table public.trainer_groups rename column drift_valid_to to valid_to'
ok 'partial 0295 (missing validity field) refuses before installing the RPC'

q -c 'alter table public.trainer_groups drop constraint trainer_groups_club_id_group_id_fkey'
expect_failure "$migration" 'canonical 0295 registry columns, private tables and scoped keys'
q -c 'alter table public.trainer_groups add constraint trainer_groups_club_id_group_id_fkey foreign key(club_id,group_id) references public.groups(club_id,id) not valid'
expect_failure "$migration" 'canonical 0295 registry columns, private tables and scoped keys'
! workspace_exists
q -c 'alter table public.trainer_groups validate constraint trainer_groups_club_id_group_id_fkey'
ok 'absent and unvalidated club-boundary FK both refuse'

q -c 'drop index public.trainers_account'
expect_failure "$migration" 'canonical 0295 registry columns, private tables and scoped keys'
! workspace_exists
q -c 'create unique index trainers_account on public.trainers(club_id,user_id) where user_id is not null'
ok 'missing account uniqueness refuses'

q -c 'alter default privileges in schema public grant execute on functions to pg_read_all_stats'
expect_failure "$migration" 'unexpected coach_workspace execute privileges'
expect_state NOT_APPLIED
! workspace_exists
q -c 'alter default privileges in schema public revoke execute on functions from pg_read_all_stats'
q -c 'alter default privileges in schema public grant execute on functions to anon, service_role' \
  -c 'alter default privileges in schema public grant execute on functions to authenticated with grant option'
q -f "$migration"; expect_state APPLIED
ok 'unknown default EXECUTE rolls back all DDL, known Supabase defaults are stripped'

q -c 'alter table public.trainer_groups rename column valid_to to drift_valid_to'
expect_state UNKNOWN
q -c 'alter table public.trainer_groups rename column drift_valid_to to valid_to'
ok 'post-install drift is UNKNOWN, not APPLIED or absent'

q -c 'grant execute on function public.coach_workspace(boolean) to authenticated with grant option'
expect_state UNKNOWN; expect_rollback_preserved
q -c 'revoke grant option for execute on function public.coach_workspace(boolean) from authenticated'
ok 'grant-option drift is UNKNOWN; rollback preserves it'
q -c 'grant execute on function public.coach_workspace(boolean) to pg_read_all_stats'
expect_state UNKNOWN; expect_rollback_preserved
q -c 'revoke execute on function public.coach_workspace(boolean) from pg_read_all_stats'
ok 'unknown direct grantee is UNKNOWN; rollback preserves it'

q -c 'alter function public.coach_workspace(boolean) owner to service_role'
expect_state UNKNOWN; expect_rollback_preserved
q -c 'alter function public.coach_workspace(boolean) owner to current_user'
expect_state APPLIED
ok 'unexpected owner is UNKNOWN; rollback preserves it'

q <<'SQL'
select replace(pg_get_functiondef('public.coach_workspace(boolean)'::regprocedure), 'DEFAULT false', 'DEFAULT true')
\gexec
SQL
expect_state UNKNOWN; expect_rollback_preserved
q <<'SQL'
select replace(pg_get_functiondef('public.coach_workspace(boolean)'::regprocedure), 'DEFAULT true', 'DEFAULT false')
\gexec
SQL
expect_state APPLIED
ok 'unexpected argument default is UNKNOWN; rollback preserves it'

q <<'SQL'
create or replace function public.coach_workspace(p_audit boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin return '{}'::jsonb; end $$;
SQL
expect_state UNKNOWN
expect_failure "$migration" 'preexisting coach_workspace'
expect_rollback_preserved
q -c 'drop function public.coach_workspace(boolean)'
ok 'different body with identical metadata is UNKNOWN, not replaced or dropped'

q <<'SQL'
create function public.coach_workspace() returns jsonb
language sql stable security invoker as $$ select '{}'::jsonb $$;
SQL
expect_state UNKNOWN
expect_failure "$migration" 'preexisting coach_workspace'
expect_failure "$rollback" 'rollback refuses an unrecognized coach_workspace'
[[ "$(q -c "select to_regprocedure('public.coach_workspace()') is not null")" == t ]]
q -c 'drop function public.coach_workspace()'
ok 'unknown overload is UNKNOWN; both rollout and rollback preserve it'

q -f "$migration"; expect_state APPLIED
q -f "$rollback"; expect_state NOT_APPLIED
q -f "$migration"; expect_state APPLIED
ok 'canonical apply / guarded rollback / reapply'
