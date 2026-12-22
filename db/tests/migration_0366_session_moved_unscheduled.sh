#!/usr/bin/env bash
# Isolated check on a clone of the local, synthetic migrated test database.
set -euo pipefail
cd "$(dirname "$0")/../.."
src=${DB_NAME:-kickstart_test}
PSQL=${PSQL:-psql}
[[ "$src" =~ ^[A-Za-z_][A-Za-z0-9_]{0,42}$ ]] || exit 2
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
# Match the runner: executable plus whitespace-separated arguments, with no shell evaluation.
[[ "$PSQL" != *$'\n'* && "$PSQL" != *$'\r'* ]] || exit 2
IFS=$' \t' read -r -a psql_argv <<< "$PSQL"
((${#psql_argv[@]} > 0)) || exit 2
db="${src}_m366_${BASHPID}"
q() { "${psql_argv[@]}" -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
maintenance() { "${psql_argv[@]}" -XqAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
maintenance -c "create database \"$db\" template \"$src\""
trap 'maintenance -c "drop database \"$db\""' EXIT
m=db/migrations/0366_session_moved_unscheduled.sql
rb=db/ops/rollback-0366-session-moved-unscheduled.sql
m353=db/migrations/0353_parent_calendar_invited_matches.sql
rb353=db/ops/rollback-0353-parent-calendar-invited-matches.sql
m404=db/migrations/0404_training_absence_special_sessions.sql
rb404=db/ops/rollback-0404-training-absence-special-sessions.sql

status() { q -f db/ops/preflight.sql | awk -F'|' -v name="$1" '$1==name {print $3}'; }
expect() {
  [[ "$(status 0353_parent_calendar_invited_matches)" == "$1" ]]
  [[ "$(status 0366_session_moved_unscheduled)" == "$2" ]]
}
refuse() {
  local result
  if result="$(q -f "$1" 2>&1)" || [[ "$result" != *"$2"* ]]; then
    echo "not ok - expected rejection: $2; got: $result" >&2
    exit 1
  fi
}

expect APPLIED APPLIED
[[ "$(status 0404_training_absence_special_sessions)" == APPLIED ]]
expect APPLIED APPLIED
q -c "grant execute on function public.parent_calendar(uuid,date,date) to pg_read_all_stats"
[[ "$(status 0366_session_moved_unscheduled)" == UNKNOWN ]]
refuse "$rb" 'requires exact legacy definitions, owner and ACL'
q -c "revoke execute on function public.parent_calendar(uuid,date,date) from pg_read_all_stats"
expect APPLIED APPLIED
q -c "grant select,insert on public.session_move_log to service_role"
[[ "$(status 0366_session_moved_unscheduled)" == UNKNOWN ]]
refuse "$rb" 'audit table owner/ACL drift'
q -c "revoke select,insert on public.session_move_log from service_role"
expect APPLIED APPLIED
q -c "alter function public.parent_calendar(uuid,date,date) set search_path to public"
[[ "$(status 0366_session_moved_unscheduled)" == UNKNOWN ]]
refuse "$rb" 'parent_calendar does not match migration 0366'
q -c "alter function public.parent_calendar(uuid,date,date) set search_path to ''"
expect APPLIED APPLIED
q -c "alter function public.player_training_history(uuid,date,date) set search_path to public"
[[ "$(status 0366_session_moved_unscheduled)" == UNKNOWN ]]
refuse "$rb" 'player_training_history does not match migration 0366'
q -c "alter function public.player_training_history(uuid,date,date) set search_path to ''"
expect APPLIED APPLIED
refuse "$rb353" 'parent_calendar does not match migration 0353'
q -c "insert into public.session_move_log (session_id, group_id, action) values (gen_random_uuid(), gen_random_uuid(), 'create')"
refuse "$rb" 'rollback would discard session move history'
refuse "$rb404" 'rollback would break moved training absence compatibility'
[[ "$(q -c 'select count(*) from public.session_move_log')" == 1 ]]
expect APPLIED APPLIED
q -c 'delete from public.session_move_log'
refuse "$rb" 'rollback 0404 before 0366'
q -f "$rb404"
[[ "$(status 0404_training_absence_special_sessions)" == NOT_APPLIED ]]
[[ "$(status 0390_training_absences)" == APPLIED ]]
q -f "$rb"
expect APPLIED NOT_APPLIED
q -c "grant execute on function public.parent_calendar(uuid,date,date) to pg_read_all_stats"
[[ "$(status 0366_session_moved_unscheduled)" == UNKNOWN ]]
refuse "$m" 'requires exact legacy definitions, owner and ACL'
q -c "revoke execute on function public.parent_calendar(uuid,date,date) from pg_read_all_stats"
expect APPLIED NOT_APPLIED
q -f "$rb353"
expect NOT_APPLIED NOT_APPLIED
refuse "$m" 'requires the unmodified 0353 parent_calendar'
expect NOT_APPLIED NOT_APPLIED
q -f "$m353"
expect APPLIED NOT_APPLIED
q -f "$m"
expect APPLIED APPLIED
q -f "$m404"
[[ "$(status 0404_training_absence_special_sessions)" == APPLIED ]]
[[ "$(status 0390_training_absences)" == APPLIED ]]
echo 'ok - 0366 coexists with 0353, protects existing history, rolls back and reapplies'
