#!/usr/bin/env bash
# Конкурентность ключа запроса у оплаты взносов (миграция 0282, #877; условия: docs/acceptance/fee-pay-request-id-877-2026-12-11.md, П3, П4).
# Гонка детерминирована: первая сессия держит транзакцию открытой после оплаты, вторая с тем же ключом стартует внутри этого окна.
# Без блокировки по ключу вторая сессия не видит незафиксированную запись ключа и платит явную сумму второй раз. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
CL=00000000-0000-0000-0000-000000877201
AD=00000000-0000-0000-0000-0000008772a1
P1=00000000-0000-0000-0000-00000877d201; P2=00000000-0000-0000-0000-00000877d202
M1=00000000-0000-0000-0000-00000877f201; T1=00000000-0000-0000-0000-00000877a201
K1=00000000-0000-0000-0000-00000877b201; K2=00000000-0000-0000-0000-00000877b202
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$AD"; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность ключа оплат взносов');
insert into users (id, telegram_id, display_name, is_admin) values ('$AD', 990877, 'Админ', true);
-- 0363: пользователи этого клуба (в общей проверочной базе клубов много, клуб по умолчанию не определяется).
update users set club_id = '$CL' where id in ('$AD');
insert into players (id, club_id, full_name, status) values ('$P1', '$CL', 'Игрок 1', 'active'), ('$P2', '$CL', 'Игрок 2', 'active');
insert into matches (id, club_id, played_on, team, opponent, kind) values ('$M1', '$CL', '2026-11-01', 'U9', 'А', 'friendly');
insert into match_fees (match_id, player_id, amount, paid) values ('$M1', '$P1', 100, false), ('$M1', '$P2', 100, false);
insert into tournaments (id, club_id, team, kind, name, fee) values ('$T1', '$CL', 'U9', 'championship', 'Ч1', 100);
insert into tournament_fees (tournament_id, player_id, amount, paid) values ('$T1', '$P1', 100, false);
SQL

run_pair() {  # $1 label, $2 sql первого вызова, $3 sql второго
  { as; echo "begin;"; echo "$2"; echo "select pg_sleep(1.5);"; echo "commit;"; } > "$T/$1.slow.sql"
  { as; echo "select pg_sleep(0.5);"; echo "$3"; } > "$T/$1.fast.sql"
  $PSQL -q -t -A -d "$DB" -f "$T/$1.slow.sql" > "$T/$1.slow.out" 2>&1 &
  $PSQL -q -t -A -d "$DB" -f "$T/$1.fast.sql" > "$T/$1.fast.out" 2>&1 &
  wait
}
cntof() { q -c "select count(*) from $1 where $2"; }
sumof() { q -c "select coalesce(sum(amount), 0) from $1 where $2"; }

# 1. Матч: один ключ, явная сумма 30, два одновременных вызова — один платеж, второй вызов duplicate без ошибки
CALL="select match_pay_req('$K1', '$M1', array['$P1']::uuid[], 30, '2026-12-01', 'Наличные', null);"
run_pair m1 "$CALL" "$CALL"
c=$(cntof match_payments "match_id = '$M1' and player_id = '$P1'")
[ "$c" = 1 ] && ok "матч: два одновременных вызова с одним ключом дали один платеж" || bad "матч: строк $c (ожидалась 1)"
grep -q '"duplicate": true' "$T/m1.fast.out" && ok "матч: второй вызов дождался первого и вернул duplicate" || { cat "$T"/m1.*.out; bad "матч: второй вызов не вернул duplicate"; }
grep -q ERROR "$T/m1.fast.out" "$T/m1.slow.out" && { cat "$T"/m1.*.out; bad "матч: ошибка в одном из вызовов"; } || ok "матч: ошибок нет"

# 2. Событие: то же
CALL="select event_pay_req('$K2', '$T1', array['$P1']::uuid[], 40, '2026-12-01', 'Перевод', null);"
run_pair e1 "$CALL" "$CALL"
c=$(cntof tournament_payments "tournament_id = '$T1' and player_id = '$P1'")
[ "$c" = 1 ] && ok "событие: два одновременных вызова с одним ключом дали один платеж" || bad "событие: строк $c (ожидалась 1)"
grep -q '"duplicate": true' "$T/e1.fast.out" && ok "событие: второй вызов вернул duplicate" || { cat "$T"/e1.*.out; bad "событие: второй вызов не вернул duplicate"; }

# 3. Первый вызов откатился: второй с тем же ключом записывает платеж (ключ не занят)
K3=00000000-0000-0000-0000-00000877b203
{ as; echo "begin;"; echo "select match_pay_req('$K3', '$M1', array['$P2']::uuid[], 25, '2026-12-01', 'Наличные', null);"; echo "select pg_sleep(1.5);"; echo "rollback;"; } > "$T/r.slow.sql"
{ as; echo "select pg_sleep(0.5);"; echo "select match_pay_req('$K3', '$M1', array['$P2']::uuid[], 25, '2026-12-01', 'Наличные', null);"; } > "$T/r.fast.sql"
$PSQL -q -t -A -d "$DB" -f "$T/r.slow.sql" > "$T/r.slow.out" 2>&1 &
$PSQL -q -t -A -d "$DB" -f "$T/r.fast.sql" > "$T/r.fast.out" 2>&1 &
wait
c=$(cntof match_payments "match_id = '$M1' and player_id = '$P2'")
[ "$c" = 1 ] && grep -q '"duplicate": false' "$T/r.fast.out" && ok "откат первого вызова: второй с тем же ключом записал платеж" || { cat "$T"/r.*.out; bad "откат первого вызова: строк $c"; }

# 4. Шесть одновременных вызовов: три ключа по два вызова — ровно три платежа по 10 (разные ключи не склеиваются)
for i in 1 2 3; do for j in a b; do
  { as; echo "select pg_sleep(0.3); select match_pay_req('00000000-0000-0000-0000-00000877c20$i', '$M1', array['$P2']::uuid[], 10, '2026-12-02', 'Наличные', null);"; } > "$T/s$i$j.sql"
done; done
for f in "$T"/s??.sql; do $PSQL -q -t -A -d "$DB" -f "$f" > "${f%.sql}.out" 2>&1 & done; wait
s=$(sumof match_payments "match_id = '$M1' and player_id = '$P2' and paid_on = '2026-12-02'"); c=$(cntof match_payments "match_id = '$M1' and player_id = '$P2' and paid_on = '2026-12-02'")
[ "$c" = 3 ] && [ "$s" = 30.00 ] && ok "три ключа по два одновременных вызова: три платежа по 10" || { cat "$T"/s*.out; bad "три ключа: строк $c, сумма $s (ожидалось 3 и 30.00)"; }
errs=$(cat "$T"/s*.out | grep -c ERROR || true)
[ "$errs" = 0 ] && ok "шесть одновременных вызовов: ошибок нет" || { cat "$T"/s*.out; bad "шесть одновременных вызовов: ошибок $errs"; }

exit $fail
