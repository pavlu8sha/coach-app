#!/usr/bin/env bash
# 0491 (#1325, Г11, Г12): preflight, повтор, откат, чужая правка, тела с CRLF, права Supabase, повтор старых миграций, отказ отката. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig491"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
M=0491_camp_guest_cash; MIG=db/migrations/$M.sql; RB=db/ops/rollback-0491-camp-guest-cash.sql
OLD='0110_location_admin_report_own 0410_payment_method_cash_guard 0242_owner_income 0276_owner_income_import_not_money 0284_cash_handover 0325_cash_refund_issue 0326_cash_settlement 0379_club_isolation_payments 0430_remote_coach 0442_payment_method_all 0460_camp_branch_snapshot 0473_visit_branch_snapshot 0479_club_event_refunds 0489_payment_income_branch'
olds() { q -f db/ops/preflight.sql | awk -F'|' -v l="$OLD" 'BEGIN {n = split(l, a, " "); for (i in a) w[a[i]] = 1} ($1 in w) && $3 == "APPLIED" {c++} END {print (c == n) ? "ok" : c "/" n}'; }
# тела, настройки и права всех функций; CRLF не считается отличием
state() { q -c "select md5(string_agg(x, '|' order by x)) from (select p.oid::regprocedure || replace(pg_get_functiondef(p.oid), chr(13), '') || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '') as x
  from pg_proc p where p.prokind = 'f' and p.pronamespace in ('public'::regnamespace, 'owner_private'::regnamespace) and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')) s"; }
[ "$(st $M)$(olds)" = APPLIEDok ] && ok "0491 APPLIED, прежние строки кассы и поступлений APPLIED" || bad "preflight на полной базе: $(st $M) $(olds)"
full=$(state)
q -f $MIG && [ "$(state)" = "$full" ] && ok "повторное применение ничего не меняет" || bad "повторное применение"
q -c "grant execute on function public.cash_report(date,date,text,uuid,text) to service_role"
[ "$(state)" != "$full" ] && q -f $MIG && [ "$(state)" = "$full" ] && ok "повтор снимает право service_role и у нового тела cash_report" || bad "право service_role у нового тела"
q -f $RB && [ "$(st $M)$(olds)" = NOT_APPLIEDok ] && ok "откат: 0491 NOT_APPLIED, прежние строки APPLIED" || bad "откат: $(st $M) $(olds)"
back=$(state)
q -f $RB && [ "$(state)" = "$back" ] && ok "повторный откат ничего не меняет" || bad "повторный откат"
# Откат возвращает точные прежние тела: сверяем с базой, где 0491 не применялась (PREV_DB, необязательно)
[ -z "${PREV_DB:-}" ] || { a=$back; D=$DB; DB=$PREV_DB; b=$(state); DB=$D; [ "$a" = "$b" ] && ok "после отката функции те же, что до 0491" || bad "тела после отката"; }
# Чужая правка любой из функций: отказ, ничего не изменено
swap() { q -c "do \$\$ begin execute replace(pg_get_functiondef('$1'::regprocedure), \$q\$$2\$q\$, \$q\$$3\$q\$); end \$\$"; }
foreign() { swap "$1" "$2" "$3"; local c; c=$(state)
  if [ "$c" = "$back" ]; then bad "чужая правка $1 не внеслась"
  elif q -f $MIG; then bad "0491 применилась поверх чужой правки $1"
  else grep -q '0491: неизвестное тело' "$T/err" && [ "$(state)" = "$c" ] && ok "чужая правка $1: отказ без изменений" || bad "чужая правка $1: другая причина"; fi
  swap "$1" "$3" "$2"; }
foreign 'public.payment_method_change(text,uuid,text,text)' 'if s.player is null then' 'if (s.player is null) then'
foreign 'owner_private.income_dims(uuid[],date,date)' 'join public.players pl on pl.id = r.player_id' 'join public.players pl on (pl.id = r.player_id)'
foreign 'public.cash_report(date,date,text,uuid,text)' "raise exception 'bad period'" "raise exception 'wrong period'"
# Правка вне заменяемых мест, настройка или право тоже считаются чужими: у каждой из 10 функций
FN="owner_private.cash_sources(uuid)|owner_private.cash_handover_json(owner_private.cash_handovers)|owner_private.income_rows(uuid[],date,date)|owner_private.income_dims(uuid[],date,date)|public.cash_handover_my_balance()|public.cash_handover_owner_overview(text)|public.cash_refund_registry()|public.cash_settlement_overview()|public.payment_method_change(text,uuid,text,text)|public.cash_report(date,date,text,uuid,text)"
alien() { # что, функция, правка, снятие
  q -c "$3"; local c; c=$(state)
  if [ "$c" = "$back" ]; then bad "$1 $2: правка не внеслась"
  elif q -f $MIG; then bad "$1 $2: 0491 применилась"
  else grep -q '0491: неизвестн' "$T/err" && [ "$(state)" = "$c" ] && ok "$1 $2: отказ без изменений" || bad "$1 $2: другая причина"; fi
  q -c "$4"; }
IFS='|' read -ra FNS <<< "$FN"
for f in "${FNS[@]}"; do
  tail="do \$\$ declare d text := pg_get_functiondef('$f'::regprocedure); b text := (select prosrc from pg_proc where oid = '$f'::regprocedure); begin execute replace(d, b, %s); end \$\$"
  alien 'чужой хвост тела' "$f" "$(printf "$tail" "b || chr(10) || '-- x'")" "$(printf "$tail" "left(b, length(b) - 5)")"
  alien 'чужая настройка' "$f" "alter function $f set work_mem = '8MB'" "alter function $f reset work_mem"
  who=service_role; case "$f" in public.cash_report*) who=anon;; esac # service_role у cash_report: известное право Supabase, ниже
  alien 'чужое право' "$f" "grant execute on function $f to $who" "revoke execute on function $f from $who"
  alien 'чужой владелец' "$f" "alter function $f owner to service_role" "alter function $f owner to current_user"
  case "$f" in public.*) alien 'право с передачей' "$f" "grant execute on function $f to authenticated with grant option" "revoke grant option for execute on function $f from authenticated";; esac
done
[ "$(state)" = "$back" ] || bad "чужие правки не сняты"
# На рабочей базе тела с CRLF; права Supabase по умолчанию действуют уже во время применения
q -c "do \$\$ declare r record; begin for r in select p.oid from pg_proc p where p.oid in ('owner_private.cash_sources(uuid)'::regprocedure, 'owner_private.cash_handover_json(owner_private.cash_handovers)'::regprocedure, 'owner_private.income_rows(uuid[],date,date)'::regprocedure,
  'public.cash_report(date,date,text,uuid,text)'::regprocedure, 'public.cash_refund_registry()'::regprocedure, 'public.cash_settlement_overview()'::regprocedure, 'public.cash_handover_my_balance()'::regprocedure, 'public.cash_handover_owner_overview(text)'::regprocedure)
  loop execute replace(pg_get_functiondef(r.oid), chr(10), chr(13) || chr(10)); end loop; end \$\$" \
  -c "grant execute on function public.cash_report(date,date,text,uuid,text) to service_role" \
  -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role" -c "alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role"
[ "$(q -c "select position(chr(13) in prosrc) > 0 from pg_proc where oid = 'public.cash_report(date,date,text,uuid,text)'::regprocedure")" = t ] || bad "CRLF не внесен"
q -f $MIG && [ "$(st $M)" = APPLIED ] && [ "$(state)" = "$full" ] && ok "тела с CRLF и права Supabase (в том числе service_role у cash_report): то же состояние" || bad "CRLF и права Supabase"
# Повтор прежних миграций
q -f db/migrations/0429_club_time_zone.sql >/dev/null && [ "$(state)" = "$full" ] && ok "повтор 0429 функции не меняет" || bad "повтор 0429"
q -f db/migrations/0489_payment_income_branch.sql && [ "$(state)" = "$full" ] && ok "повтор 0489 функции не меняет" || bad "повтор 0489"
q -f db/migrations/0325_cash_refund_issue.sql && [ "$(st $M)" = UNKNOWN ] && q -f db/migrations/0326_cash_settlement.sql && q -f $MIG && [ "$(state)" = "$full" ] && ok "повтор 0325 и 0326 дает UNKNOWN, 0491 исправляет" || bad "повтор 0325 ($(st $M))"
broken() { q -c "$2"; local a; a=$(st $M); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st $M)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"; }
broken "имя гостя, открытое authenticated," "grant execute on function owner_private.camp_guest_name(uuid) to authenticated" "revoke execute on function owner_private.camp_guest_name(uuid) from authenticated"
# Откат отказывает, пока оплата гостя в кассовых операциях
i() { printf "md5('1325-rb/%s')::uuid" "$1"; }
q -c "set session_replication_role = replica; insert into clubs (id, name) values ($(i c), 'Откат 0491'); insert into users (id, telegram_id, is_admin, club_id) values ($(i u), 99132590, true, $(i c));
  insert into camps (id, club_id, name, starts_on, ends_on) values ($(i k), $(i c), 'С', '2027-01-01', '2027-01-02'); insert into camp_participants (id, camp_id, guest_name) values ($(i g), $(i k), 'Гость');
  insert into camp_payments (id, camp_id, participant_id, amount, paid_on, kind, method) values ($(i p), $(i k), $(i g), 50, '2026-12-01', 'payment', 'Наличные');"
before=$(state)
q -c "insert into owner_private.cash_holder_assignments (source_type, source_id, club_id, holder_id, assigned_by, reason) values ('camp_payments', $(i p), $(i c), $(i u), $(i u), 'тест')"
if q -f $RB; then bad "откат прошел при гостевой оплате в кассе"
else grep -q 'уже в кассовых операциях' "$T/err" && [ "$(state)" = "$before" ] && ok "откат с гостевой оплатой в кассе отказывает, ничего не изменено" || bad "откат: другая причина"; fi
q -c "set session_replication_role = replica; delete from owner_private.cash_holder_assignments where source_id = $(i p)"
if q -f $RB; then bad "откат прошел при обычной гостевой оплате"
else grep -q 'есть оплаты гостей' "$T/err" && [ "$(state)" = "$before" ] && ok "откат с обычной гостевой оплатой отказывает без сверки" || bad "откат: другая причина"; fi
q -c "set rollback_0491.reviewed = 'guest-payments'" -f $RB && [ "$(state)" = "$back" ] && ok "после явного подтверждения сверки откат проходит" || bad "откат после сверки"
exit $fail
