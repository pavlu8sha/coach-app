#!/usr/bin/env bash
# Гонка записи и отмены события (миграция 0270, ревью #1041 P1): состав, платёж и игра не должны появиться в событии, отменённом параллельной транзакцией.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
CL=00000000-0000-0000-0000-0000ec0000c1
AD=00000000-0000-0000-0000-0000ec0000a1
P1=00000000-0000-0000-0000-0000ec00e001
T1=00000000-0000-0000-0000-0000ec0007a1; T2=00000000-0000-0000-0000-0000ec0007a2; T3=00000000-0000-0000-0000-0000ec0007a3
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность отмены события');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 995101, 'Админ отмены', true, '$CL');
insert into players (id, club_id, full_name, status) values ('$P1', '$CL', 'Игрок 1', 'active');
insert into tournaments (id, club_id, team, kind, name, fee) values
  ('$T1', '$CL', 'U9', 'cup', 'Гонка состав', 50), ('$T2', '$CL', 'U9', 'cup', 'Гонка платёж', 50), ('$T3', '$CL', 'U9', 'cup', 'Гонка игра', 50);
insert into tournament_fees (tournament_id, player_id, amount) values ('$T2', '$P1', 50);
SQL

# отмена держит блокировку события 2 секунды; запись стартует через 0.7 с и должна дождаться отмены и получить 'event cancelled'
cancel_slow() {   # $1 событие
  { as "$AD"; echo "begin;"; echo "select event_cancel('$1', 'Гонка');"; echo "select pg_sleep(2);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 || true
}
write_try() {     # $1 sql
  sleep 0.7
  printf "%s\n" "$1" | $PSQL -q -d "$DB" >/dev/null 2>&1 || true
}
cancel_slow "$T1" & write_try "insert into tournament_fees (tournament_id, player_id, amount) values ('$T1', '$P1', 50);" &
cancel_slow "$T2" & write_try "insert into tournament_payments (tournament_id, player_id, amount, paid_on, method) values ('$T2', '$P1', 50, current_date, 'cash');" &
cancel_slow "$T3" & write_try "insert into matches (club_id, team, kind, played_on, tournament_id) values ('$CL', 'U9', 'game', current_date, '$T3');" &
wait
st=$(q -c "select count(*) from tournaments where id in ('$T1','$T2','$T3') and status = 'cancelled'")
[ "$st" = 3 ] && ok "отмена события: все три события отменены" || bad "отмена события: отменено $st из 3"
n1=$(q -c "select count(*) from tournament_fees where tournament_id = '$T1'")
n2=$(q -c "select count(*) from tournament_payments where tournament_id = '$T2'")
n3=$(q -c "select count(*) from matches where tournament_id = '$T3'")
[ "$n1" = 0 ] && ok "гонка отмены и добавления состава: запись не попала в отменённое событие" || bad "гонка отмены и состава: в отменённом событии $n1 строк состава"
[ "$n2" = 0 ] && ok "гонка отмены и платежа: платёж не попал в отменённое событие" || bad "гонка отмены и платежа: в отменённом событии $n2 платежей"
[ "$n3" = 0 ] && ok "гонка отмены и добавления игры: игра не попала в отменённое событие" || bad "гонка отмены и игры: в отменённом событии $n3 игр"
exit $fail
