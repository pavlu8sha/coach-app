#!/usr/bin/env bash
# 0485 (#1643): preflight, откат, повтор, права Supabase, повтор 0429, откат 0450. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig485"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
q -f db/ops/rollback-0488-app-club-color-off.sql >/dev/null # 0488 (#1647) закрыла вызов: на копии проверяется 0485 до нее
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
rest() { q -f db/ops/preflight.sql | grep -v '^0485_' | md5sum; }
M=0485_app_club_color; MIG=db/migrations/$M.sql; RB=db/ops/rollback-0485-app-club-color.sql
state() { q -c "select md5(string_agg(x, '|' order by x)) from (
  select p.oid::regprocedure || pg_get_functiondef(p.oid) || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '') as x from pg_proc p
    where p.prokind = 'f' and p.pronamespace in ('public'::regnamespace, 'owner_private'::regnamespace)
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  union all select club_id || key || scope || value from public.club_settings) s"; }
q -c "insert into clubs (id, name) values ('04850000-0000-0000-0002-000000000001', 'Откат 0485')" -c "insert into club_settings (club_id, key, value) values ('04850000-0000-0000-0002-000000000001', 'brand.color', '#c8102e')"
[ "$(st $M)" = APPLIED ] && ok "0485 на полной базе APPLIED" || bad "0485 на полной базе: $(st $M)"
full=$(state); others=$(rest)
q -f $MIG && [ "$(state)" = "$full" ] && ok "повторное применение ничего не меняет" || bad "повторное применение"
q -f $RB && [ "$(st $M)" = NOT_APPLIED ] && [ "$(rest)" = "$others" ] && ok "откат: 0485 NOT_APPLIED, остальные строки прежние" || bad "откат"
back=$(state)
[ "$(q -c "select value from club_settings where club_id = '04850000-0000-0000-0002-000000000001'")" = '#c8102e' ] && ok "откат сохраняет выбранный цвет" || bad "цвет после отката"
q -f $RB && [ "$(state)" = "$back" ] && ok "повторный откат ничего не меняет" || bad "повторный откат"
# Права Supabase по умолчанию действуют уже во время применения
q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role"
q -f $MIG && [ "$(st $M)" = APPLIED ] && [ "$(state)" = "$full" ] && ok "применение с правами Supabase: то же состояние" || bad "применение с правами Supabase"
q -f db/migrations/0429_club_time_zone.sql >/dev/null && [ "$(state)" = "$full" ] && ok "повтор 0429 функции не меняет" || bad "повтор 0429"
broken() { q -c "$2"; local a; a=$(st $M); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st $M)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"; }
broken "запись, открытая anon," "grant execute on function app_club_color_set(uuid,text,bigint) to anon" "revoke execute on function app_club_color_set(uuid,text,bigint) from anon"
broken "открытая служебная функция" "grant execute on function club_color_revision(uuid) to authenticated" "revoke execute on function club_color_revision(uuid) from authenticated"
broken "чужой search_path" "alter function app_club_colors(uuid) set search_path = public" "alter function app_club_colors(uuid) set search_path = ''"
# Без 0450 право снова у владельца Kickstart: вместе с ней уходит и доступ к цвету чужих клубов
q -f db/ops/rollback-0450-app-owner-admin.sql && [ "$(st $M)$(st 0450_app_owner_admin)" = NOT_APPLIEDNOT_APPLIED ] && ok "откат 0450 снимает и 0485" || bad "откат 0450"
q -f db/migrations/0450_app_owner_admin.sql && q -f $MIG && [ "$(state)" = "$full" ] && ok "0450 и 0485 применяются снова" || bad "повтор 0450 и 0485"
exit $fail
