#!/usr/bin/env bash
# 0484 (К10): preflight, откат, повтор, чужая правка, права Supabase, повтор 0429 и 0479, свежий закрытый ключ. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig484"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
M=0484_club_event_refund_key; MIG=db/migrations/$M.sql; RB=db/ops/rollback-0484-club-event-refund-key.sql
state() { q -c "select md5(string_agg(x, '|' order by x)) from (
  select p.oid::regprocedure || pg_get_functiondef(p.oid) || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '') as x from pg_proc p
    where p.prokind = 'f' and p.pronamespace in ('public'::regnamespace, 'owner_private'::regnamespace)
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  union all select c.relname || c.relrowsecurity::text || (select string_agg(r || has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate')::text, ',' order by r) from unnest(array['anon', 'authenticated', 'service_role']) r)
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  union all select conrelid::regclass || conname || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
  union all select pg_get_triggerdef(oid) || tgenabled::text from pg_trigger where tgrelid = 'public.service_payments'::regclass and not tgisinternal) s"; }
[ "$(st $M)" = APPLIED ] && ok "0484 на полной базе APPLIED" || bad "0484 на полной базе: $(st $M)"
full=$(state)
q -f $MIG && [ "$(state)" = "$full" ] && ok "повторное применение ничего не меняет" || bad "повторное применение"
q -f $RB && [ "$(st $M)$(st 0479_club_event_refunds)" = NOT_APPLIEDAPPLIED ] && ok "откат: 0484 NOT_APPLIED, 0479 APPLIED" || bad "откат"
back=$(state)
q -f db/migrations/0479_club_event_refunds.sql && [ "$(state)" = "$back" ] && ok "откат вернул точные тела 0479" || bad "тела 0479 после отката"
q -f $RB && [ "$(state)" = "$back" ] && ok "повторный откат ничего не меняет" || bad "повторный откат"
SIG='club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)'
swap() { q -c "do \$\$ begin execute replace(pg_get_functiondef('public.$SIG'::regprocedure), '$1', '$2'); end \$\$"; }
swap 'if p_request is null then' 'if (p_request is null) then'; changed=$(state)
if q -f $MIG; then bad "0484 применилась поверх чужой правки"
else grep -q '0484' "$T/err" && [ "$changed" != "$back" ] && [ "$(state)" = "$changed" ] && ok "поверх чужой правки отказ без изменений" || bad "чужая правка: другая причина"; fi
swap 'if (p_request is null) then' 'if p_request is null then'
# Права Supabase по умолчанию действуют уже во время применения
q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role" -c "alter default privileges in schema public grant all on tables to anon, authenticated, service_role"
q -f $MIG && [ "$(st $M)" = APPLIED ] && [ "$(state)" = "$full" ] && ok "применение с правами Supabase: то же состояние" || bad "применение с правами Supabase"
q -f db/migrations/0429_club_time_zone.sql >/dev/null && [ "$(state)" = "$full" ] && ok "повтор 0429 функции не меняет" || bad "повтор 0429"
q -f db/migrations/0479_club_event_refunds.sql && [ "$(st $M)$(st 0479_club_event_refunds)" = UNKNOWNAPPLIED ] && q -f $MIG && [ "$(state)" = "$full" ] && ok "повтор 0479 дает UNKNOWN, 0484 его исправляет" || bad "повтор 0479"
broken() { q -c "$2"; local a; a=$(st $M); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st $M)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"; }
broken "закрытие, открытое anon," "grant execute on function club_event_refund_finalize(uuid,uuid,uuid) to anon" "revoke execute on function club_event_refund_finalize(uuid,uuid,uuid) from anon"
broken "открытая таблица ключей" "grant select on club_event_refund_cancellations to authenticated" "revoke select on club_event_refund_cancellations from authenticated"
broken "таблица ключей без RLS" "alter table club_event_refund_cancellations disable row level security" "alter table club_event_refund_cancellations enable row level security"
q -c "insert into clubs (id, name) values ('04840000-0000-0000-0001-000000000001', 'Откат 0484')" -c "insert into club_event_refund_cancellations values ('04840000-0000-0000-0001-000000000001', gen_random_uuid(), now())"
if q -f $RB; then bad "откат снял свежий закрытый ключ"
else grep -q 'rollback 0484 blocked' "$T/err" && [ "$(state)" = "$full" ] && ok "откат со свежим закрытым ключом отказывает, ничего не изменено" || bad "откат со свежим ключом: другая причина"; fi
q -c "update club_event_refund_cancellations set cancelled_at = now() - interval '25 hours'" && q -f $RB && [ "$(state)" = "$back" ] && ok "через сутки откат проходит" || bad "откат через сутки"
exit $fail
