#!/usr/bin/env bash
# Конкурентность оповещений о заказах экипировки (0241): параллельные запуски сводки не дублируют сообщения;
# параллельные отметки одних строк «передано в пошив» дают ровно одну передачу, остальные получают отказ.
# Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
CL=00000000-0000-0000-0000-0000ee66a0c1
AD=00000000-0000-0000-0000-0000ee66a0b1
OA=00000000-0000-0000-0000-0000ee66a0d1
OB=00000000-0000-0000-0000-0000ee66a0d2
OC=00000000-0000-0000-0000-0000ee66a0d3
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность оповещений');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 996610, 'Админ', true, '$CL');
insert into club_settings (club_id, key, value) values ('$CL', 'equipment.digest', 'on');
insert into equipment_orders (id, club_id, ordered_on, source, status) values ('$OA', '$CL', current_date, 'parent', 'new'), ('$OB', '$CL', current_date, 'parent', 'new'), ('$OC', '$CL', current_date, 'admin', 'new');
insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values ('$OA', 'Конк. форма', 'M', 1, 10), ('$OB', 'Конк. форма', 'M', 2, 10), ('$OC', 'Конк. шорты', 'L', 1, 10);
SQL

# 1. Шесть одновременных запусков сводки: одно сообщение, два заказа помечены один раз
for i in 1 2 3 4 5 6; do
  echo "select pg_sleep(0.1); select eq_digest_run();" > "$T/d$i.sql"
done
for i in 1 2 3 4 5 6; do $PSQL -q -t -A -d "$DB" -f "$T/d$i.sql" > "$T/d$i.out" 2>&1 & done; wait
errs=$(cat "$T"/d*.out | grep -c "ERROR" || true)
sum=$(cat "$T"/d*.out | grep -E '^[0-9]+$' | paste -sd+ | bc)
msgs=$(q -c "select count(*) from notifications where kind = 'eq_digest' and user_id = '$AD'")
marked=$(q -c "select count(*) from equipment_orders where id in ('$OA', '$OB') and digest_sent_at is not null")
[ "$errs" = 0 ] && ok "параллельные запуски сводки без ошибок" || { bad "ошибок $errs"; cat "$T"/d*.out; }
[ "$sum" = 1 ] && ok "сумма поставленных сообщений по всем запускам = 1" || bad "сумма сообщений $sum"
[ "$msgs" = 1 ] && ok "в очереди ровно одно сообщение" || bad "сообщений в очереди $msgs"
[ "$marked" = 2 ] && ok "оба родительских заказа помечены" || bad "помечено $marked из 2"

# 2. Шесть одновременных отметок одних и тех же строк (разные ключи)
ids=$(q -c "select string_agg(quote_literal(id::text) || '::uuid', ',') from equipment_order_lines where order_id in ('$OA', '$OB', '$OC')")
for i in 1 2 3 4 5 6; do
  { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$AD"
    echo "select pg_sleep(0.1); select eq_sewing_mark(array[$ids], '00000000-0000-0000-0000-0000ee66a1b$i');"; } > "$T/m$i.sql"
done
for i in 1 2 3 4 5 6; do $PSQL -q -t -A -d "$DB" -f "$T/m$i.sql" > "$T/m$i.out" 2>&1 & done; wait
okc=$(cat "$T"/m*.out | grep -c '"duplicate": *false' || true)
rej=$(cat "$T"/m*.out | grep -c "already sent" || true)
batches=$(q -c "select count(*) from equipment_sewing_batches where club_id = '$CL'")
marked=$(q -c "select count(*) from equipment_order_lines where order_id in ('$OA', '$OB', '$OC') and sewing_batch_id is not null")
[ "$okc" = 1 ] && ok "из шести параллельных отметок прошла одна" || { bad "прошло $okc"; cat "$T"/m*.out; }
[ "$rej" = 5 ] && ok "остальные пять отклонены «already sent»" || bad "отклонено $rej из 5"
[ "$batches" = 1 ] && ok "передача одна" || bad "передач $batches"
[ "$marked" = 3 ] && ok "три строки отмечены один раз" || bad "отмечено $marked из 3"

# Очередь чистим (чтобы не мешать другим проверкам); журнал событий только добавляется, остальное остаётся в одноразовой базе.
q -c "delete from notifications where user_id = '$AD'" >/dev/null
exit $fail
