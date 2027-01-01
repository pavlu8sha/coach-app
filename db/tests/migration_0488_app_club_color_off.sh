#!/usr/bin/env bash
# 0488 (#1647): preflight, откат, повтор, права Supabase. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig488"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
rest() { q -f db/ops/preflight.sql | grep -v '^048[58]_' | md5sum; }
M=0488_app_club_color_off; MIG=db/migrations/$M.sql; RB=db/ops/rollback-0488-app-club-color-off.sql
state() { q -c "select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid) || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), ''), '|' order by p.oid::regprocedure::text))
  from pg_proc p where p.prokind = 'f' and p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')"; }
C=04880000-0000-0000-0002-000000000001
q -c "insert into clubs (id, name) values ('$C', 'Откат 0488')" -c "insert into club_settings (club_id, key, value) values ('$C', 'brand.color', '#c8102e')"
data() { q -c "select md5(string_agg(s::text, '|' order by s::text)) from (select club_id, key, scope, value, updated_at, changed_at from public.club_settings) s" -c "select count(*), max(id::text) from public.audit_log"; }
[ "$(st $M)$(st 0485_app_club_color)" = APPLIEDSUPERSEDED ] && ok "0488 APPLIED, 0485 SUPERSEDED" || bad "состояние: $(st $M) $(st 0485_app_club_color)"
full=$(state); others=$(rest); d=$(data)
q -f $MIG && [ "$(state)" = "$full" ] && ok "повторное применение ничего не меняет" || bad "повторное применение"
q -f $RB && [ "$(st $M)$(st 0485_app_club_color)" = NOT_APPLIEDAPPLIED ] && [ "$(rest)" = "$others" ] && ok "откат: 0485 снова APPLIED, остальные строки прежние" || bad "откат: $(st $M) $(st 0485_app_club_color)"
q -f $RB && q -f db/migrations/0485_app_club_color.sql && q -f $MIG && [ "$(state)" = "$full" ] && ok "повтор отката, 0485 и 0488 дают то же состояние" || bad "повтор"
[ "$(data)" = "$d" ] && ok "цвета и журнал не изменились" || bad "данные изменились"
exit $fail
