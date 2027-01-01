#!/usr/bin/env bash
# 0486 (#1107): preflight, откат, повтор, права Supabase, повтор 0429. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig486"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
rest() { q -f db/ops/preflight.sql | grep -v '^0486_' | md5sum; }
M=0486_club_debt_start; MIG=db/migrations/$M.sql; RB=db/ops/rollback-0486-club-debt-start.sql
state() { q -c "select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid) || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), ''), '|' order by p.oid::regprocedure::text))
  from pg_proc p where p.prokind = 'f' and p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')"; }
C=04860000-0000-0000-0002-000000000001
q -c "insert into clubs (id, name) values ('$C', 'Откат 0486')" -c "insert into club_profile (club_id, title, bot_username, invite_code) values ('$C', 'Откат 0486', 'mig_486_bot', 'mig-486')"
[ "$(st $M)" = APPLIED ] && ok "0486 на полной базе APPLIED" || bad "0486 на полной базе: $(st $M)"
full=$(state); others=$(rest)
q -c "update club_profile set debt_start = '2026-10-01' where club_id = '$C'"
q -f $MIG && [ "$(state)" = "$full" ] && [ "$(q -c "select debt_start from club_profile where club_id = '$C'")" = 2026-10-01 ] && ok "повторное применение сохраняет функции и выбранный месяц" || bad "повторное применение"
if q -f $RB; then bad "откат при другом месяце должен отказать"; else [ "$(state)" = "$full" ] && ok "откат отказывает, пока клуб считает с другого месяца" || bad "после отказа отката функции изменились"; fi
q -c "update club_profile set debt_start = '2026-09-01' where club_id = '$C'"
q -f $RB && [ "$(st $M)" = NOT_APPLIED ] && [ "$(rest)" = "$others" ] && [ "$(q -c "select debt_start()")" = 2026-09-01 ] && ok "откат: 0486 NOT_APPLIED, остальные строки прежние" || bad "откат"
back=$(state)
[ "$(q -c "select count(*) from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%debt_start_of%'")" = 0 ] && ok "после отката нет ссылок на месяц клуба" || bad "после отката остались ссылки"
q -f $RB && [ "$(state)" = "$back" ] && ok "повторный откат ничего не меняет" || bad "повторный откат"
# Права Supabase по умолчанию действуют уже во время применения
q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role"
q -f $MIG && [ "$(st $M)" = APPLIED ] && [ "$(state)" = "$full" ] && ok "применение с правами Supabase: то же состояние" || bad "применение с правами Supabase"
q -f db/migrations/0429_club_time_zone.sql >/dev/null && [ "$(state)" = "$full" ] && ok "повтор 0429 функции не меняет" || bad "повтор 0429"
broken() { q -c "$2"; local a; a=$(st $M); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st $M)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"; }
broken "запись, открытая anon," "grant execute on function club_debt_start_set(uuid,date,date) to anon" "revoke execute on function club_debt_start_set(uuid,date,date) from anon"
broken "открытая служебная функция" "grant execute on function debt_start_of(uuid) to authenticated" "revoke execute on function debt_start_of(uuid) from authenticated"
broken "нет проверки месяца" "alter table club_profile rename constraint club_profile_debt_start_month to x486" "alter table club_profile rename constraint x486 to club_profile_debt_start_month"
exit $fail
