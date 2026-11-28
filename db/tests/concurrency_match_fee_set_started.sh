#!/usr/bin/env bash
# Конкурентность match_fee_set_started и match_pay (миграция 0234; условия: docs/MATCH_FEE_AFTER_START_ACCEPTANCE.md, п. 6, 7; ревью тестировщика PR #885, D2).
# Первая сессия платит часть взноса и держит транзакцию, вторая в этот момент меняет сумму матча. Без блокировки match_fees
# вторая не видела оплату и меняла сумму у строки с платежом. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
CL=00000000-0000-0000-0000-000000885001
AD=00000000-0000-0000-0000-0000008850a1
P1=00000000-0000-0000-0000-00000885d001; P2=00000000-0000-0000-0000-00000885d002
M1=00000000-0000-0000-0000-00000885f001
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$AD"; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность взноса после начала');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 990885, 'Админ', true, '$CL');
insert into players (id, club_id, full_name, status) values ('$P1', '$CL', 'Игрок 1', 'active'), ('$P2', '$CL', 'Игрок 2', 'active');
insert into matches (id, club_id, played_on, team, opponent, kind, lifecycle_status, starts_at, fee) values
  ('$M1', '$CL', current_date, 'U9', 'А', 'friendly', 'published', now() - interval '3 hours', 20);
insert into match_players (match_id, player_id, played) values ('$M1', '$P1', true), ('$M1', '$P2', true);
insert into match_fees (match_id, player_id, amount, paid) values ('$M1', '$P1', 20, false), ('$M1', '$P2', 20, false);
SQL

{ as; echo "begin;"; echo "select match_pay('$M1', array['$P1']::uuid[], 5, current_date, 'Наличные', null);"; echo "select pg_sleep(1.5);"; echo "commit;"; } > "$T/a.sql"
{ as; echo "select pg_sleep(0.5);"; echo "select 'N=' || match_fee_set_started('$M1', 30);"; } > "$T/b.sql"
$PSQL -q -t -A -d "$DB" -f "$T/a.sql" > "$T/a.out" 2>&1 &
$PSQL -q -t -A -d "$DB" -f "$T/b.sql" > "$T/b.out" 2>&1 &
wait

pay=$(q -c "select coalesce(sum(amount), 0) from match_payments where match_id = '$M1' and player_id = '$P1'")
a1=$(q -c "select amount from match_fees where match_id = '$M1' and player_id = '$P1'")
a2=$(q -c "select amount from match_fees where match_id = '$M1' and player_id = '$P2'")
mf=$(q -c "select fee from matches where id = '$M1'")
[ "$pay" = 5.00 ] && ok "оплата 5 записана" || { cat "$T"/*.out; bad "оплата $pay (ожидалось 5.00)"; }
[ "$a1" = 20.00 ] && ok "строка с оплатой сумму не сменила (20.00)" || bad "у игрока с оплатой сумма $a1 (ожидалось 20.00)"
[ "$a2" = 30.00 ] && ok "строка без оплаты получила 30.00" || bad "у игрока без оплаты сумма $a2 (ожидалось 30.00)"
[ "$mf" = 30.00 ] && ok "matches.fee = 30.00" || bad "matches.fee = $mf"
[ "$fail" = 0 ]
