#!/usr/bin/env bash
# 0479 (В11): preflight, откат пустой и с возвратом, повтор, чужая правка, права Supabase, повтор 0429. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig479"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
M=0479_club_event_refunds; MIG=db/migrations/$M.sql; RB=db/ops/rollback-0479-club-event-refunds.sql
# Все функции с правами, ограничения, индексы и триггеры таблицы платежей
state() { q -c "select md5(string_agg(x, '|' order by x)) from (
  select p.oid::regprocedure || pg_get_functiondef(p.oid) || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '') as x from pg_proc p
    where p.prokind = 'f' and p.pronamespace in ('public'::regnamespace, 'owner_private'::regnamespace)
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  union all select conname || pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.service_payments'::regclass
  union all select pg_get_indexdef(indexrelid) from pg_index where indrelid = 'public.service_payments'::regclass
  union all select pg_get_triggerdef(oid) || tgenabled::text from pg_trigger where tgrelid = 'public.service_payments'::regclass and not tgisinternal) s"; }
rows() { q -c "select md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by t.id), '')) from service_payments t"; }
# 0484 дополняет функции 0479 и снимается первой: иначе откат 0479 отказывает.
if q -f $RB; then bad "откат 0479 прошел поверх 0484"; else grep -q "roll back 0484 first" "$T/err" && ok "поверх 0484 откат 0479 отказывает" || bad "откат поверх 0484: другая причина"; fi
q -f db/ops/rollback-0484-club-event-refund-key.sql
[ "$(st $M)" = APPLIED ] && ok "0479 на полной базе APPLIED" || bad "0479 на полной базе: $(st $M)"
full=$(state); data=$(rows)
q -f $MIG && [ "$(state)" = "$full" ] && ok "повторное применение ничего не меняет" || bad "повторное применение"
q -f $RB && [ "$(st $M)" = NOT_APPLIED ] && [ "$(st 0210_club_event_payments)$(st 0347_club_event_cancelled_debt)$(st 0406_guest_visit_waived_debt)$(st 0442_payment_method_all)" = APPLIEDAPPLIEDAPPLIEDAPPLIED ] \
  && ok "пустой откат: NOT_APPLIED, 0210, 0347, 0406 и 0442 на месте" || bad "пустой откат"
back=$(state)
[ "$(q -c "select count(*) from pg_proc where pronamespace = 'public'::regnamespace and (prosrc like '%op in (''payment'', ''refund'')%' or proname like 'club_event_%refund%')")" = 0 ] && ok "откат вернул прежние расчеты" || bad "откат оставил расчеты 0479"
q -f $RB && [ "$(state)" = "$back" ] && ok "повторный откат ничего не меняет" || bad "повторный откат"
q -f db/migrations/0347_club_event_cancelled_debt.sql && [ "$(state)" = "$back" ] && ok "0347 после отката 0479 узнает свои функции" || bad "0347 после отката"
# Чужая правка: отказ целиком
q -c "do \$\$ begin execute replace(pg_get_functiondef('public.club_dues()'::regprocedure), 'op = ''payment''', 'op like ''payment'''); end \$\$"; changed=$(state)
[ "$changed" != "$back" ] || bad "чужая правка не внесена"
if q -f $MIG; then bad "0479 применилась поверх чужой правки"
else grep -q '0479' "$T/err" && grep -q 'club_dues' "$T/err" && [ "$(state)" = "$changed" ] && ok "поверх чужой правки отказ без изменений" || bad "чужая правка: другая причина"; fi
q -c "do \$\$ begin execute replace(pg_get_functiondef('public.club_dues()'::regprocedure), 'op like ''payment''', 'op = ''payment'''); end \$\$"
# Права Supabase по умолчанию действуют уже во время применения
q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role"
q -f $MIG && [ "$(st $M)" = APPLIED ] && [ "$(state)" = "$full" ] && [ "$(rows)" = "$data" ] && ok "применение с правами Supabase: то же состояние, платежи не изменились" || bad "применение с правами Supabase"
q -f db/migrations/0429_club_time_zone.sql >/dev/null && [ "$(state)" = "$full" ] && ok "повтор 0429 функции не меняет" || bad "повтор 0429"
broken() { # что сломано, сломать, вернуть
  q -c "$2"; local a; a=$(st $M); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st $M)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"; }
SIG='club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)'
broken "выключенный триггер возврата" "alter table service_payments disable trigger service_payments_event_refund_guard" "alter table service_payments enable trigger service_payments_event_refund_guard"
broken "возврат, открытый anon," "grant execute on function $SIG to anon" "revoke execute on function $SIG from anon"
broken "открытая служебная функция" "grant execute on function club_event_refund_state(uuid,uuid,uuid) to authenticated" "revoke execute on function club_event_refund_state(uuid,uuid,uuid) from authenticated"
q <<'SQL' >/dev/null
insert into clubs (id, name) values ('04790000-0000-0000-0001-000000000001', 'Откат 0479');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('04790000-0000-0000-0001-000000000002', 99047960, 'Админ', true, '04790000-0000-0000-0001-000000000001');
insert into players (id, club_id, full_name, status) values ('04790000-0000-0000-0001-000000000003', '04790000-0000-0000-0001-000000000001', 'Игрок', 'active');
insert into club_events (id, club_id, name, starts_on, base_price, status) values ('04790000-0000-0000-0001-000000000004', '04790000-0000-0000-0001-000000000001', 'Поход', current_date, 100, 'active');
insert into club_event_participants (event_id, player_id) values ('04790000-0000-0000-0001-000000000004', '04790000-0000-0000-0001-000000000003');
set role authenticated; set request.jwt.claims = '{"sub":"04790000-0000-0000-0001-000000000002","role":"authenticated"}';
select club_event_pay('04790000-0000-0000-0001-000000000004', '04790000-0000-0000-0001-000000000003', 100, 'Перевод', null, gen_random_uuid()) ->> 'payment_id' as pid \gset
select club_event_record_refund('04790000-0000-0000-0001-000000000004', '04790000-0000-0000-0001-000000000003', :'pid',
  30, 'Перевод', public.tbilisi_day((select public.club_tz()), now()), 'Болезнь', gen_random_uuid(), false);
SQL
if q -f $RB; then bad "откат стер учет возвратов"
else grep -q 'rollback 0479 blocked' "$T/err" && [ "$(state)" = "$full" ] && ok "откат с записанным возвратом отказывает, ничего не изменено" || bad "откат с возвратом: другая причина"; fi
q -f $MIG && [ "$(q -c "select sum(amount) from service_payments where ref_id = '04790000-0000-0000-0001-000000000004'")" = 70.00 ] && ok "повторное применение сохраняет возвраты" || bad "повтор с возвратом"
exit $fail
