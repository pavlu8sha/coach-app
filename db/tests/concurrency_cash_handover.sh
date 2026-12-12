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
out=$( { as "$AD"; echo "select public.cash_handover_cancel('$HID');"; } | timeout 40 $PSQL -q -d "$DB" 2>&1 || true )
t1=$(date +%s)
wait $B
echo "$out" | grep -q "not pending" && ok "отмена после подтверждения отклонена (not pending)" || bad "отмена не отклонена: $out"
[ $((t1 - t0)) -ge 2 ] && ok "отмена дождалась подтверждения (ждала $((t1 - t0)) с)" || bad "отмена не ждала ($((t1 - t0)) с)"
s=$(q -c "select status from owner_private.cash_handovers where id = '$HID'")
[ "$s" = confirmed ] && ok "итоговый статус: подтверждена" || bad "статус: $s"
c=$(q -c "select confirmed from owner_private.cash_handover_items where handover_id = '$HID'")
[ "$c" = 60.00 ] && ok "подтверждено 60 один раз" || bad "подтверждено: $c"
exit $fail
