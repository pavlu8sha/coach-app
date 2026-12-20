#!/usr/bin/env bash
# Конкурентность закрытия без оплаты (0351, #723): одновременные повторы дают одно закрытие и одну запись журнала;
# закрытие и оплата деньгами одной записи одновременно: выигрывает одна операция, состояние согласовано (не «закрыто» с деньгами).
# Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
CL=00000000-0000-0000-0000-0000723c0c01
AD=00000000-0000-0000-0000-0000723c0a01
P1=00000000-0000-0000-0000-0000723c0d01
P2=00000000-0000-0000-0000-0000723c0d02
X1=00000000-0000-0000-0000-0000723c0f01
S1=00000000-0000-0000-0000-0000723c0501
G1=00000000-0000-0000-0000-0000723c0e01
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$AD"; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность 723');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 972391, 'Админ', true, '$CL');
insert into groups (id, club_id, name, location) values ('$G1', '$CL', 'U9-723c', 'Исани');
insert into players (id, club_id, group_id, full_name, status) values ('$P1', '$CL', '$G1', 'Игрок 1', 'active'), ('$P2', '$CL', '$G1', 'Игрок 2', 'active');
insert into extra_sessions (id, club_id, starts_on, amount, place) values ('$X1', '$CL', '2026-11-10', 30, 'Исани');
insert into extra_bookings (session_id, player_id) values ('$X1', '$P1'), ('$X1', '$P2');
insert into sessions (id, group_id, starts_at, kind, source_key, class) values ('$S1', '$G1', '2026-11-10 15:00+04', 'training', 'ATT|2026-11-10|723c', 'regular');
insert into own_visits (session_id, player_id, amount) values ('$S1', '$P1', 20);
SQL

# 1. Шесть одновременных закрытий одной записи на доп. тренировку и визит
for i in 1 2 3 4 5 6; do { as; echo "select pg_sleep(0.2); select extra_waive('$X1', '$P1', 'club_free'); select own_visit_waive('$S1', '$P1', 'individual', 'Причина $i');"; } > "$T/a$i.sql"; done
for i in 1 2 3 4 5 6; do $PSQL -q -t -A -d "$DB" -f "$T/a$i.sql" > "$T/a$i.out" 2>&1 & done; wait
errs=$(cat "$T"/a*.out | grep -c "ERROR" || true)
logs=$(q -c "select count(*) from audit_log where action = 'service_waive' and entity_id in ('$X1', '$S1')")
[ "$errs" = 0 ] && ok "шесть одновременных закрытий: ошибок нет" || { cat "$T"/a*.out; bad "одновременные закрытия: ошибок $errs"; }
[ "$logs" = 2 ] && ok "шесть одновременных закрытий: по одной записи журнала на доп. тренировку и визит" || bad "одновременные закрытия: записей журнала $logs"
cm=$(q -c "select count(distinct note) from owner_private.own_visit_waivers where session_id = '$S1' and player_id = '$P1'")
[ "$cm" = 1 ] && ok "одновременные закрытия визита: сохранена одна причина" || bad "закрытие визита: причин $cm"

# 2. Закрытие и оплата деньгами одной записи одновременно
{ as; echo "select pg_sleep(0.2); select extra_waive('$X1', '$P2', 'club_free');"; } > "$T/b1.sql"
{ as; echo "select pg_sleep(0.2); select extra_set_paid('$X1', '$P2', true, 'Наличные', 30);"; } > "$T/b2.sql"
for i in 1 2; do $PSQL -q -t -A -d "$DB" -f "$T/b$i.sql" > "$T/b$i.out" 2>&1 & done; wait
st=$(q -c "select (exists (select from owner_private.extra_waivers w where w.player_id = '$P2' and w.session_id = '$X1'))::text || '|' || paid_amount::text || '|' || (select count(*) from service_payments where kind = 'extra' and ref_id = '$X1' and player_id = '$P2')::text from extra_bookings where session_id = '$X1' and player_id = '$P2'")
case "$st" in
  "true|0.00|0") ok "закрытие выиграло: денег нет, оплата ничего не записала" ;;
  "false|30.00|1") grep -q "already paid" "$T/b1.out" && ok "оплата выиграла: одна оплата 30, закрытие отклонено (already paid)" || { cat "$T"/b*.out; bad "оплата выиграла, но закрытие не отклонено"; } ;;
  *) cat "$T"/b*.out; bad "несогласованное состояние после гонки закрытия и оплаты: $st" ;;
esac
exit $fail
