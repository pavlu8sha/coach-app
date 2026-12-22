#!/usr/bin/env bash
# Конкурентность передачи наличных (миграция 0284, #719, Н4/Н5): две параллельные передачи по одному платежу не превышают остаток;
# одновременные отмена и подтверждение: успешно только одно действие.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
CL=00000000-0000-0000-0000-00007190c001
AD=00000000-0000-0000-0000-00007190a001
OW=00000000-0000-0000-0000-00007190a002
PL=00000000-0000-0000-0000-00007190d001
PAY=00000000-0000-0000-0000-00007190e001
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность наличных');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 997191, 'Админ', true, '$CL'), ('$OW', 997192, 'Дима', false, '$CL');
insert into owner_private.grants (id, user_id, role, club_id, note) values ('00000000-0000-0000-0000-00007190b001', '$OW', 'owner', '$CL', 'тест');
insert into owner_private.cash_receivers (club_id, user_id) values ('$CL', '$OW');
insert into players (id, club_id, full_name, status) values ('$PL', '$CL', 'Игрок конкурентности', 'active');
alter table public.payments disable trigger user;
insert into payments (id, player_id, amount, paid_on, method, recorded_by) values ('$PAY', '$PL', 100, date '2026-12-01', 'Наличные', '$AD');
alter table public.payments enable trigger user;
SQL

# 1. Первая транзакция резервирует 60 и держит; вторая ждёт блокировку платежа и получает отказ (остаток 40).
{ as "$AD"; echo "begin;"; echo "select public.cash_handover_create('[{\"type\":\"payments\",\"id\":\"$PAY\",\"amount\":60}]', null, gen_random_uuid());"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & A=$!
sleep 1
t0=$(date +%s)
out=$( { as "$AD"; echo "select public.cash_handover_create('[{\"type\":\"payments\",\"id\":\"$PAY\",\"amount\":60}]', null, gen_random_uuid());"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
t1=$(date +%s)
wait $A
echo "$out" | grep -q "amount exceeds available" && ok "вторая параллельная передача отклонена (amount exceeds available)" || bad "вторая передача не отклонена: $out"
[ $((t1 - t0)) -ge 2 ] && ok "вторая передача дождалась первой (ждала $((t1 - t0)) с)" || bad "вторая передача не ждала ($((t1 - t0)) с)"
n=$(q -c "select coalesce(sum(i.declared), 0) from owner_private.cash_handover_items i where i.source_id = '$PAY'")
[ "$n" = 60.00 ] && ok "зарезервировано ровно 60" || bad "зарезервировано: $n"

# 2. Отмена и подтверждение: подтверждение держит передачу, отмена ждёт и получает not pending; итог «подтверждена».
HID=$(q -c "select id from owner_private.cash_handovers where status = 'pending' and club_id = '$CL'")
{ as "$OW"; echo "begin;"; echo "select public.cash_handover_decide('$HID', true, null, null, gen_random_uuid());"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & B=$!
sleep 1
t0=$(date +%s)
out=$( { as "$AD"; echo "select public.cash_handover_cancel('$HID', gen_random_uuid());"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
t1=$(date +%s)
wait $B
echo "$out" | grep -q "not pending" && ok "отмена после подтверждения отклонена (not pending)" || bad "отмена не отклонена: $out"
[ $((t1 - t0)) -ge 2 ] && ok "отмена дождалась подтверждения (ждала $((t1 - t0)) с)" || bad "отмена не ждала ($((t1 - t0)) с)"
s=$(q -c "select status from owner_private.cash_handovers where id = '$HID'")
[ "$s" = confirmed ] && ok "итоговый статус: подтверждена" || bad "статус: $s"
c=$(q -c "select confirmed from owner_private.cash_handover_items where handover_id = '$HID'")
[ "$c" = 60.00 ] && ok "подтверждено 60 один раз" || bad "подтверждено: $c"

# 3. Один ключ идемпотентности, непересекающиеся платежи: второй запрос ждёт ключ и получает request id reused (не unique violation).
P2=00000000-0000-0000-0000-00007190e002; P3=00000000-0000-0000-0000-00007190e003; P4=00000000-0000-0000-0000-00007190e004; P5=00000000-0000-0000-0000-00007190e005
q <<SQL
alter table public.payments disable trigger user;
insert into payments (id, player_id, amount, paid_on, method, recorded_by) values
  ('$P2', '$PL', 50, date '2026-12-01', 'Наличные', '$AD'), ('$P3', '$PL', 50, date '2026-12-01', 'Наличные', '$AD'),
  ('$P4', '$PL', 50, date '2026-12-01', 'Наличные', '$AD'), ('$P5', '$PL', 50, date '2026-12-01', 'Наличные', '$AD');
alter table public.payments enable trigger user;
SQL
mk() { echo "select public.cash_handover_create('[{\"type\":\"payments\",\"id\":\"$1\",\"amount\":50}]', null, '$2');"; }
K1=00000000-0000-0000-0000-0000719f0001
{ as "$AD"; echo "begin;"; mk $P2 $K1; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & A=$!
sleep 1
t0=$(date +%s)
out=$( { as "$AD"; mk $P3 $K1; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
t1=$(date +%s)
wait $A
echo "$out" | grep -q "request id reused" && ok "тот же ключ, другие платежи (первый P2): request id reused" || bad "ключ: $out"
echo "$out" | grep -qi "duplicate key\|unique" && bad "сырая ошибка уникального индекса: $out" || ok "без сырой ошибки уникального индекса"
[ $((t1 - t0)) -ge 2 ] && ok "второй запрос ждал ключ ($((t1 - t0)) с)" || bad "второй запрос не ждал ($((t1 - t0)) с)"
n=$(q -c "select count(*) from owner_private.cash_handovers where request_id = '$K1'")
[ "$n" = 1 ] && ok "по ключу создана одна передача" || bad "передач по ключу: $n"
# обратный порядок: первым держит запрос с P3, второй с тем же ключом берет другой свободный платеж P5 (доменных отказов нет, значит отказ только от ключа)
K2=00000000-0000-0000-0000-0000719f0002
{ as "$AD"; echo "begin;"; mk $P3 $K2; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & A=$!
sleep 1
t0=$(date +%s)
out=$( { as "$AD"; mk $P5 $K2; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
t1=$(date +%s)
wait $A
echo "$out" | grep -q "request id reused" && ok "обратный порядок: строго request id reused" || bad "обратный порядок: $out"
echo "$out" | grep -qi "duplicate key\|unique" && bad "обратный порядок: сырая ошибка индекса" || ok "обратный порядок: нет ошибки уникального индекса"
[ $((t1 - t0)) -ge 2 ] && ok "обратный порядок: второй запрос ждал ключ ($((t1 - t0)) с)" || bad "обратный порядок: не ждал ($((t1 - t0)) с)"
n=$(q -c "select count(*) from owner_private.cash_handovers where request_id = '$K2'")
[ "$n" = 1 ] && ok "по ключу K2 создана ровно одна передача" || bad "передач по K2: $n"
n=$(q -c "select count(*) from owner_private.cash_handover_items where source_id = '$P5'")
[ "$n" = 0 ] && ok "P5 не зарезервирован второй передачей" || bad "P5 зарезервирован: $n"
# тот же ключ и те же данные: второй возвращает первую передачу
K3=00000000-0000-0000-0000-0000719f0003
{ as "$AD"; echo "begin;"; mk $P4 $K3; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & A=$!
sleep 1
out=$( { as "$AD"; mk $P4 $K3; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
wait $A
n=$(q -c "select count(*) from owner_private.cash_handovers where request_id = '$K3'")
echo "$out" | grep -q "pending" && [ "$n" = 1 ] && ok "тот же ключ и данные: возвращена первая передача, запись одна" || bad "повтор данных: n=$n $out"

# 4. Решение: один ключ для двух разных передач одновременно: второй получает request id reused.
HA=$(q -c "select id from owner_private.cash_handovers where request_id = '$K1'")
HB=$(q -c "select id from owner_private.cash_handovers where request_id = '$K3'")
KD=00000000-0000-0000-0000-0000719f00d1
dc() { echo "select public.cash_handover_decide('$1', true, null, null, '$2');"; }
{ as "$OW"; echo "begin;"; dc $HA $KD; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & B=$!
sleep 1
out=$( { as "$OW"; dc $HB $KD; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
wait $B
echo "$out" | grep -q "request id reused" && ok "решение: один ключ для двух передач (первая A): request id reused" || bad "решение: $out"
echo "$out" | grep -qi "duplicate key\|unique" && bad "решение: сырая ошибка индекса" || ok "решение: нет ошибки уникального индекса"
[ "$(q -c "select status from owner_private.cash_handovers where id = '$HB'")" = pending ] && ok "вторая передача осталась ожидающей" || bad "вторая передача изменена"
# обратный порядок: первой держит передача по ключу K3 (HB), вторая (по K2) получает отказ
KE=00000000-0000-0000-0000-0000719f00d2
HC=$(q -c "select id from owner_private.cash_handovers where request_id = '00000000-0000-0000-0000-0000719f0002'")
{ as "$OW"; echo "begin;"; dc $HB $KE; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & B=$!
sleep 1
out=$( { as "$OW"; dc $HC $KE; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
wait $B
echo "$out" | grep -q "request id reused" && ok "решение, обратный порядок: request id reused" || bad "решение, обратный порядок: $out"
echo "$out" | grep -qi "duplicate key\|unique" && bad "решение, обратный порядок: сырая ошибка индекса" || ok "решение, обратный порядок: нет ошибки индекса"
[ "$(q -c "select status from owner_private.cash_handovers where id = '$HC'")" = pending ] && ok "решение, обратный порядок: вторая осталась ожидающей" || bad "вторая изменена"
exit $fail
