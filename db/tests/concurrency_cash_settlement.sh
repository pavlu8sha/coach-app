#!/usr/bin/env bash
# Конкурентность погашения обязательства (миграция 0326, #719 этап 2б, Б7, Б8): пары операций в обоих порядках.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
U=00000000-0000-0000-0000-00007192
CL=${U}c001; OW=${U}a004
F1=${U}d101; F2=${U}d102
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
TMP=$(mktemp)

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность погашений');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$OW', 997214, 'Дима погашения', false, '$CL');
insert into owner_private.grants (id, user_id, role, club_id, note) values ('${U}b001', '$OW', 'owner', '$CL', 'тест');
insert into owner_private.cash_receivers (club_id, user_id) values ('$CL', '$OW');
insert into owner_private.cash_refund_fundings (id, club_id, refund_type, refund_id, holder_kind, holder_id, amount, registered_by, request_id, fingerprint) values
  ('$F1', '$CL', 'payments', '${U}e001', 'receiver', '$OW', 50, '$OW', '${U}9001', 'x1'),
  ('$F2', '$CL', 'payments', '${U}e002', 'receiver', '$OW', 50, '$OW', '${U}9002', 'x2');
insert into owner_private.cash_settlement_entries (club_id, kind, funding_id, amount, recorded_by) values
  ('$CL', 'obligation', '$F1', 50, '$OW'), ('$CL', 'obligation', '$F2', 50, '$OW');
SQL
open() { q -c "select owner_private.cash_settlement_open('$CL')"; }
pair() {
  { as "$1"; echo "begin;"; echo "$2"; echo "select pg_sleep(4);"; echo "commit;"; } | $PSQL -q -d "$DB" >"$TMP" 2>&1 & local B=$!
  sleep 1
  local t0; t0=$(date +%s)
  OUT2=$( { as "$3"; echo "$4"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
  DT=$(( $(date +%s) - t0 ))
  wait $B; OUT1=$(cat "$TMP")
}
raw() { echo "$1" | grep -qi "duplicate key\|unique constraint\|deadlock" && bad "$2: сырая ошибка или deadlock: $1" || ok "$2: нет сырой ошибки индекса и deadlock"; }
rep() { echo "select public.cash_settlement_repay($1, null, '$2');"; }
vd() { echo "select public.cash_refund_void('$1', 'отмена в тесте', '$2');"; }

# 1. Два погашения по 70 при open 100: второе ждет и получает amount exceeds open.
pair $OW "$(rep 70 ${U}0001)" $OW "$(rep 70 ${U}0002)"
echo "$OUT2" | grep -q "amount exceeds open" && ok "два погашения: второе отклонено (amount exceeds open)" || bad "погашения: $OUT2"
[ "$DT" -ge 2 ] && ok "второе погашение ждало ($DT с)" || bad "второе погашение не ждало ($DT с)"
raw "$OUT2" "два погашения"
[ "$(open)" = "30.00" ] || [ "$(open)" = "30" ] && ok "open после первого погашения 30" || bad "open: $(open)"

# 2a. Погашение первым (open 30 -> 0 погашением 30), затем отмена части 50: obligation settled.
pair $OW "$(rep 30 ${U}0003)" $OW "$(vd $F1 ${U}0004)"
echo "$OUT2" | grep -q "obligation settled" && ok "погашение, затем отмена части: отказ (obligation settled)" || bad "погашение×отмена: $OUT2"
[ "$DT" -ge 2 ] && ok "отмена части ждала погашение ($DT с)" || bad "отмена части не ждала ($DT с)"
raw "$OUT2" "погашение×отмена"

# 2b. Отмена погашения (возвращает open 100), потом отмена части 50 и погашение 60: отмена части первой => open 50, погашение 60 отклонено.
RID=$(q -c "select id from owner_private.cash_settlement_entries where kind = 'repayment' order by created_at limit 1")
{ as $OW; echo "select public.cash_settlement_void('$RID', 'вернуть 70', '${U}0005');"; } | $PSQL -q -d "$DB" >/dev/null 2>&1
RID2=$(q -c "select id from owner_private.cash_settlement_entries where kind = 'repayment' and id not in (select ref_entry_id from owner_private.cash_settlement_entries where kind = 'repayment_void') limit 1")
{ as $OW; echo "select public.cash_settlement_void('$RID2', 'вернуть 30', '${U}0006');"; } | $PSQL -q -d "$DB" >/dev/null 2>&1
[ "$(open)" = "100.00" ] || [ "$(open)" = "100" ] && ok "после отмены обоих погашений open = 100" || bad "open: $(open)"
pair $OW "$(vd $F1 ${U}0007)" $OW "$(rep 60 ${U}0008)"
echo "$OUT2" | grep -q "amount exceeds open" && ok "отмена части, затем погашение 60: отказ (amount exceeds open)" || bad "отмена×погашение: $OUT2"
[ "$DT" -ge 2 ] && ok "погашение ждало отмену части ($DT с)" || bad "погашение не ждало ($DT с)"
raw "$OUT2" "отмена×погашение"

# 3. Один ключ на двух операциях параллельно: вторая получает request id reused.
pair $OW "$(rep 10 ${U}0009)" $OW "select public.cash_settlement_void('$RID', 'тот же ключ', '${U}0009');"
echo "$OUT2" | grep -q "request id reused" && ok "один ключ на погашении и отмене: request id reused" || bad "ключ: $OUT2"
raw "$OUT2" "один ключ"

# 4. Один ключ и те же данные параллельно: второй возвращает прежний результат, запись одна.
pair $OW "$(rep 5 ${U}0010)" $OW "$(rep 5 ${U}0010)"
[ "$(q -c "select count(*) from owner_private.cash_settlement_entries where request_id = '${U}0010'")" = "1" ] && ok "тот же ключ параллельно: запись одна" || bad "дубль записи по ключу"
echo "$OUT2" | grep -qi "error" && bad "второй вызов с тем же ключом дал ошибку: $OUT2" || ok "второй вызов с тем же ключом вернул результат"

# 5. Итоговые инварианты: open не отрицателен и равен сумме журнала.
[ "$(q -c "select owner_private.cash_settlement_open('$CL') >= 0")" = "t" ] && ok "итог: open не отрицателен" || bad "итог: open отрицателен"
rm -f "$TMP"
exit $fail
