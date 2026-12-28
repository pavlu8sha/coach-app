#!/usr/bin/env bash
# 0479 (#1228): одновременные возвраты за мероприятие, повтор ключа, смена способа, общий остаток наличных. Своя копия базы. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_c479"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "${T:?}"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
clean() { rm -f "${T:?}"/*; }
q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; tail -n +1 "$T"/* 2>/dev/null || true; fail=1; }
id() { printf '04790000-0000-0000-0000-0000000000%s' "$1"; }
CL=$(id 01); AD=$(id 02); K1=$(id 11); K2=$(id 12); EV=$(id 21)
as="set role authenticated; set request.jwt.claims = '{\"sub\":\"$AD\",\"role\":\"authenticated\"}';"
q <<SQL
insert into clubs (id, name) values ('$CL', 'Гонки возвратов');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 99047950, 'Админ', true, '$CL');
insert into players (id, club_id, full_name, status) values ('$K1', '$CL', 'Игрок 1', 'active'), ('$K2', '$CL', 'Игрок 2', 'active');
insert into club_events (id, club_id, name, starts_on, base_price, status) values ('$EV', '$CL', 'Поход', current_date, 1000, 'active');
insert into club_event_participants (event_id, player_id) values ('$EV', '$K1'), ('$EV', '$K2');
SQL
pay() { q -c "$as select club_event_pay('$EV', '$1', $2, '$3', null, gen_random_uuid()) ->> 'payment_id'"; }
refund() { # игрок, платеж, сумма, способ, ключ
  printf "select club_event_record_refund('%s', '%s', '%s', %s, '%s', public.tbilisi_day((select public.club_tz()), now()), 'Болезнь', %s, %s)" "$EV" "$1" "$2" "$3" "$4" "$5" "$([ "$4" = Наличные ] && echo true || echo false)"; }
sum() { q -c "select count(*) || ':' || coalesce(sum(amount), 0) from service_payments where op = 'refund' and cancels = '$1'"; }
count() { { grep -l "$1" "$T"/* 2>/dev/null || true; } | wc -l; }
# Ждет, пока первая транзакция возьмет блокировку и уснет
held() { local i; for i in $(seq 100); do [ "$(q -c "select count(*) from pg_stat_activity where datname = '$DB' and wait_event = 'PgSleep'")" -ge 1 ] && return 0; sleep 0.05; done; echo "not ok - первая транзакция не дошла до паузы"; fail=1; }

P=$(pay "$K1" 135 Перевод)
for i in 1 2 3 4; do q -c "$as $(refund "$K1" "$P" 90 Перевод 'gen_random_uuid()')" >"$T/$i" 2>&1 & done; wait
[ "$(sum "$P")" = 1:-90.00 ] && [ "$(count 'refund exceeds remainder')" = 3 ] && ok "В2: из четырех одновременных возвратов по 90 из 135 прошел один" || bad "В2: $(sum "$P")"
clean
for i in 1 2 3 4 5 6; do q -c "$as $(refund "$K1" "$P" 45 Перевод "'$(id 31)'")" >"$T/$i" 2>&1 & done; wait
[ "$(sum "$P")" = 2:-135.00 ] && [ "$(count ERROR)" = 0 ] && ok "В3: шесть одновременных повторов без ошибок, запись одна" || bad "В3: $(sum "$P")"
clean

P=$(pay "$K1" 50 Перевод)
q -c "begin; $as $(refund "$K1" "$P" 10 Перевод 'gen_random_uuid()'); select pg_sleep(1); commit" >"$T/a" 2>&1 & held
q -c "$as select payment_method_change('service_payments', '$P', 'Наличные', 'Перевод')" >"$T/b" 2>&1 || true; wait
grep -q 'payment refunded' "$T/b" && [ "$(sum "$P")" = 1:-10.00 ] && [ "$(q -c "select method from service_payments where id = '$P'")" = Перевод ] && ok "В9: смена способа ждет возврат и отказывает" || bad "В9: возврат первым"
clean
P0=$(pay "$K1" 50 Перевод)
q -c "begin; $as select payment_method_change('service_payments', '$P0', 'Наличные', 'Перевод'); select pg_sleep(1); commit" >"$T/a" 2>&1 & held
q -c "$as $(refund "$K1" "$P0" 10 Перевод 'gen_random_uuid()')" >"$T/b" 2>&1 || true; wait
grep -q 'refund method mismatch' "$T/b" && [ "$(sum "$P0")" = 0:0 ] && [ "$(q -c "select method from service_payments where id = '$P0'")" = Наличные ] && ok "В9: возврат ждет смену способа и отказывает" || bad "В9: смена способа первой"
clean
P=$(pay "$K2" 100 Перевод); R=$(q -c "select id from club_event_participants where player_id = '$K2'")
q -c "begin; $as $(refund "$K2" "$P" 40 Перевод 'gen_random_uuid()'); select pg_sleep(1); commit" >"$T/a" 2>&1 & held
q -c "$as select club_event_participant_set_price('$R', 70, 'Скидка')" >"$T/b" 2>&1 || true; wait
grep -Eq '"counted": 60(\.00)?[,}]' "$T/b" && ok "смена цены ждет возврат и видит засчитанное после него" || bad "смена цены"
clean

# Наличные: 50 от смены способа и по 30 от двух игроков; 95 из 110 зарезервировано передачей, свободно 15
q -c "$as select club_event_participant_set_price('$R', 1000, 'Вернули цену')" >/dev/null
C1=$(pay "$K1" 30 Наличные); C2=$(pay "$K2" 30 Наличные)
q -c "$as select cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'service_payments', 'id', '$P0', 'amount', 50), jsonb_build_object('type', 'service_payments', 'id', '$C1', 'amount', 25), jsonb_build_object('type', 'service_payments', 'id', '$C2', 'amount', 20)), null, gen_random_uuid())" >"$T/h" 2>&1 || true
free=$(q -c "select owner_private.cash_admin_free('$CL', '$AD')" 2>&1 || true); [ "$free" = 15.00 ] || bad "наличные: свободно не 15: $free"
clean
q -c "$as $(refund "$K1" "$C1" 10 Наличные 'gen_random_uuid()')" >"$T/1" 2>&1 & q -c "$as $(refund "$K2" "$C2" 10 Наличные 'gen_random_uuid()')" >"$T/2" 2>&1 & wait
rows=$(q -c "select count(*) || ':' || sum(amount) from service_payments where op = 'refund' and cancels in ('$C1', '$C2')")
[ "$rows" = 1:-10.00 ] && [ "$(count ERROR)" = 1 ] && [ "$(q -c "select owner_private.cash_admin_free('$CL', '$AD')")" = 5.00 ] && ok "В5: два возврата по 10 при свободных 15: прошел один, у второго строк не осталось" || bad "В5: $rows"
clean

# Возврат против отмены записи и мероприятия
for n in 1 2 3 4 5; do
  q -c "$as $(refund "$K2" "$P" 1 Перевод 'gen_random_uuid()')" >"$T/r$n" 2>&1 &
  q -c "$as select club_event_participant_cancel('$R')" >"$T/c$n" 2>&1 &
  q -c "$as select club_event_set_status('$EV', 'cancelled')" >"$T/e$n" 2>&1 & wait
  q -c "$as select club_event_set_status('$EV', 'active')" >/dev/null 2>&1 || true
  q -c "$as select club_event_participant_restore('$R')" >/dev/null 2>&1 || true
done
[ "$(count deadlock)" = 0 ] && [ "$(sum "$P")" = 6:-45.00 ] && ok "возврат против отмены: взаимных блокировок нет, все возвраты записаны" || bad "возврат против отмены: $(sum "$P")"
clean
q -c "begin isolation level repeatable read; $as $(refund "$K2" "$P" 1 Перевод 'gen_random_uuid()'); commit" >"$T/i" 2>&1 || true
grep -q 'refund requires read committed' "$T/i" && ok "застывший снимок отклоняется" || bad "застывший снимок"
exit $fail
