#!/usr/bin/env bash
# Конкурентность выдачи возвратов (миграция 0325, #719 этап 2a, А10, А11, А17): пары операций в обоих порядках, один ключ для разных возвратов.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
U=00000000-0000-0000-0000-00007191
CL=${U}c001; AD=${U}a001; AD2=${U}a002; AD3=${U}a003; OW=${U}a004
PL=${U}d001
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
TMP=$(mktemp)

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность возвратов');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('$AD', 997201, 'Админ', true, '$CL'), ('$AD2', 997202, 'Админ 2', true, '$CL'), ('$AD3', 997203, 'Админ 3', true, '$CL'), ('$OW', 997204, 'Дима', false, '$CL');
insert into owner_private.grants (id, user_id, role, club_id, note) values ('${U}b001', '$OW', 'owner', '$CL', 'тест');
insert into owner_private.cash_receivers (club_id, user_id) values ('$CL', '$OW');
insert into players (id, club_id, full_name, status) values ('$PL', '$CL', 'Игрок конкурентности возвратов', 'active');
alter table public.payments disable trigger user;
-- X1..X8: платежи AD2 (источники возвратов R1..R8, каждая отмена на 50)
insert into payments (id, player_id, amount, paid_on, method, recorded_by, cancels)
  select ('${U}e1' || lpad(n::text, 2, '0'))::uuid, '$PL', 100, date '2026-12-01', 'Наличные', '$AD2', null from generate_series(1, 8) n;
insert into payments (id, player_id, amount, paid_on, method, recorded_by, cancels)
  select ('${U}f1' || lpad(n::text, 2, '0'))::uuid, '$PL', -50, date '2026-12-02', 'Наличные', '$AD2', ('${U}e1' || lpad(n::text, 2, '0'))::uuid from generate_series(1, 8) n;
-- AD: SA 100 (старее) и SB 40; AD3: S3 40
insert into payments (id, player_id, amount, paid_on, method, recorded_by) values
  ('${U}e201', '$PL', 100, date '2026-11-01', 'Наличные', '$AD'), ('${U}e202', '$PL', 40, date '2026-11-05', 'Наличные', '$AD'),
  ('${U}e301', '$PL', 40, date '2026-11-01', 'Наличные', '$AD3');
alter table public.payments enable trigger user;
SQL
R() { echo "${U}f1$(printf '%02d' "$1")"; }
SA=${U}e201; S3=${U}e301
iss() { echo "select public.cash_refund_issue('payments', '$1', $2, null, '$3');"; }

# pair USER1 SQL1 USER2 SQL2: первая сессия держит транзакцию 4 с, вторая стартует через 1 с; OUT1, OUT2, DT.
pair() {
  { as "$1"; echo "begin;"; echo "$2"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >"$TMP" 2>&1 & local B=$!
  sleep 1
  local t0; t0=$(date +%s)
  OUT2=$( { as "$3"; echo "$4"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
  DT=$(( $(date +%s) - t0 ))
  wait $B; OUT1=$(cat "$TMP")
}
raw() { echo "$1" | grep -qi "duplicate key\|unique constraint\|deadlock" && bad "$2: сырая ошибка или deadlock: $1" || ok "$2: нет сырой ошибки индекса и deadlock"; }

# 1. Два выдачи по одному возврату (R1 невыдано 50): 40 + 40, вторая ждет возврат и получает amount exceeds unfunded.
pair $AD "$(iss "$(R 1)" 40 ${U}0001)" $AD "$(iss "$(R 1)" 40 ${U}0002)"
echo "$OUT2" | grep -q "amount exceeds unfunded" && ok "две выдачи по одному возврату: вторая отклонена (amount exceeds unfunded)" || bad "выдачи по возврату: $OUT2"
[ "$DT" -ge 2 ] && ok "вторая выдача ждала возврат ($DT с)" || bad "вторая выдача не ждала ($DT с)"
raw "$OUT2" "по одному возврату"

# 2. Один свободный остаток (AD3: 40) для двух возвратов R2 и R3: вторая получает insufficient free balance.
pair $AD3 "$(iss "$(R 2)" 40 ${U}0003)" $AD3 "$(iss "$(R 3)" 40 ${U}0004)"
echo "$OUT2" | grep -q "insufficient free balance" && ok "один остаток на два возврата: вторая отклонена (insufficient free balance)" || bad "остаток: $OUT2"
[ "$DT" -ge 2 ] && ok "вторая выдача ждала держателя ($DT с)" || bad "вторая не ждала держателя ($DT с)"
raw "$OUT2" "по одному остатку"

# 3a. Выдача × отправка передачи (выдача первой): AD выдает 100 на R4, затем create 60 по SA (SA старее, под выдачу уйдет 100 из SA) отклонен.
pair $AD "$(iss "$(R 4)" 50 ${U}0005)" $AD "select public.cash_handover_create('[{\"type\":\"payments\",\"id\":\"$SA\",\"amount\":60}]', null, '${U}0006');"
echo "$OUT2" | grep -q "amount exceeds available" && ok "выдача, затем передача: передача отклонена (amount exceeds available)" || bad "выдача×передача: $OUT2"
[ "$DT" -ge 2 ] && ok "передача ждала выдачу ($DT с)" || bad "передача не ждала ($DT с)"
raw "$OUT2" "выдача×передача"
# 3b. Обратный порядок: передача первой (резерв 40 по SB и 10 по SA, остаток AD 140-40-50-50=0), затем выдача 50 отклонена insufficient free balance.
pair $AD "select public.cash_handover_create('[{\"type\":\"payments\",\"id\":\"${U}e202\",\"amount\":40},{\"type\":\"payments\",\"id\":\"$SA\",\"amount\":10}]', null, '${U}0007');" $AD "$(iss "$(R 5)" 50 ${U}0008)"
echo "$OUT2" | grep -q "insufficient free balance" && ok "передача, затем выдача: выдача отклонена (insufficient free balance)" || bad "передача×выдача: $OUT2"
[ "$DT" -ge 2 ] && ok "выдача ждала передачу ($DT с)" || bad "выдача не ждала ($DT с)"
raw "$OUT2" "передача×выдача"

# 4. Отмена передачи × выдача: отмена держит транзакцию, выдача ждет держателя и после отмены проходит.
HID=$(q -c "select id from owner_private.cash_handovers where request_id = '${U}0007'")
pair $AD "select public.cash_handover_cancel('$HID', '${U}0009');" $AD "$(iss "$(R 5)" 50 ${U}0010)"
echo "$OUT2" | grep -q "issued" && ok "отмена передачи, затем выдача: выдача прошла после освобождения резерва" || bad "отмена×выдача: $OUT2"
[ "$DT" -ge 2 ] && ok "выдача ждала отмену ($DT с)" || bad "выдача не ждала отмену ($DT с)"
raw "$OUT2" "отмена×выдача"

q <<SQL
alter table public.payments disable trigger user;
insert into payments (id, player_id, amount, paid_on, method, recorded_by) values ('${U}e203', '$PL', 100, date '2026-11-20', 'Наличные', '$AD');
alter table public.payments enable trigger user;
SQL
# 5. Один ключ на двух разных возвратах: вторая получает request id reused (оба порядка), не ошибку индекса.
pair $AD "$(iss "$(R 6)" 10 ${U}0011)" $AD "$(iss "$(R 7)" 10 ${U}0011)"
echo "$OUT2" | grep -q "request id reused" && ok "один ключ, два возврата (первый R6): request id reused" || bad "ключ: $OUT2"
[ "$DT" -ge 2 ] && ok "вторая ждала ключ ($DT с)" || bad "вторая не ждала ключ ($DT с)"
raw "$OUT2" "ключ, порядок 1"
pair $AD "$(iss "$(R 7)" 10 ${U}0012)" $AD "$(iss "$(R 6)" 10 ${U}0012)"
echo "$OUT2" | grep -q "request id reused" && ok "один ключ, два возврата (первый R7): request id reused" || bad "ключ, обратный порядок: $OUT2"
raw "$OUT2" "ключ, порядок 2"
# тот же ключ и те же данные параллельно: прежний результат без второй части
pair $AD "$(iss "$(R 8)" 10 ${U}0013)" $AD "$(iss "$(R 8)" 10 ${U}0013)"
n=$(q -c "select count(*) from owner_private.cash_refund_fundings where request_id = '${U}0013'")
echo "$OUT2" | grep -q "issued" && [ "$n" = 1 ] && ok "тот же ключ и данные параллельно: прежний результат, часть одна" || bad "тот же ключ: n=$n $OUT2"

# 6. Получатель: подтверждение передачи (decide) × выдача получателем. Остаток получателя 50 из подтверждения HS; выдача 80 ждет и проходит после второго подтверждения 30.
q <<SQL
alter table public.payments disable trigger user;
insert into payments (id, player_id, amount, paid_on, method, recorded_by) values ('${U}e401', '$PL', 200, date '2026-11-02', 'Наличные', '$AD2'), ('${U}e402', '$PL', 200, date '2026-11-03', 'Наличные', '$AD2');
alter table public.payments enable trigger user;
SQL
H1=$( { as $AD2; echo "select (public.cash_handover_create('[{\"type\":\"payments\",\"id\":\"${U}e401\",\"amount\":50}]', null, '${U}0014') ->> 'id');"; } | $PSQL -q -t -A -d "$DB" | tail -1 )
H2=$( { as $AD2; echo "select (public.cash_handover_create('[{\"type\":\"payments\",\"id\":\"${U}e402\",\"amount\":30}]', null, '${U}0015') ->> 'id');"; } | $PSQL -q -t -A -d "$DB" | tail -1 )
{ as $OW; echo "select public.cash_handover_decide('$H1', true, null, null, '${U}0016');"; } | $PSQL -q -d "$DB" >/dev/null 2>&1
pair $OW "select public.cash_handover_decide('$H2', true, null, null, '${U}0017');" $OW "$(iss "$(R 1)" 10 ${U}0018)"
# R1: невыдано 10 (40 уже выдано), у получателя 50 + 30 после подтверждения
echo "$OUT2" | grep -q "issued" && ok "подтверждение передачи, затем выдача получателем: проходит после подтверждения" || bad "decide×выдача: $OUT2"
[ "$DT" -ge 2 ] && ok "выдача получателя ждала подтверждение ($DT с)" || bad "выдача получателя не ждала ($DT с)"
raw "$OUT2" "decide×выдача"

# 7. Инварианты: остаток по платежам и пул получателя не отрицательны, части совпадают с распределениями.
n=$(q -c "select count(*) from owner_private.cash_state('$CL') s where s.amount - s.confirmed - s.reserved < 0")
[ "$n" = 0 ] && ok "ни один платеж не ушел в минус (amount - confirmed - reserved)" || bad "платежей в минусе: $n"
n=$(q -c "select owner_private.cash_receiver_free('$CL') < 0")
[ "$n" = f ] && ok "остаток получателя не отрицателен" || bad "остаток получателя в минусе"
n=$(q -c "select count(*) from owner_private.cash_refund_fundings f where f.status = 'issued' and f.amount <> (select coalesce(sum(a.amount), 0) from owner_private.cash_refund_allocations a where a.funding_id = f.id)")
[ "$n" = 0 ] && ok "сумма распределений равна сумме каждой части" || bad "расхождение частей и распределений: $n"
rm -f "$TMP"
exit $fail
