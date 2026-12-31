#!/usr/bin/env bash
# #1339 (0441, Н6): одновременные нажатия. Один ключ и разные ключи дают одно сообщение на человека. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
id() { printf '13390000-0000-0000-0000-%012d' "$1"; }
CL=$(id 1); AD=$(id 21); fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
q <<SQL
insert into clubs (id, name) values ('$CL', 'Напоминания');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 9133901, 'Админ', true, '$CL');
insert into users (id, telegram_id, display_name, club_id, chosen_role) select ('13390000-0000-0000-0000-' || lpad((100 + g)::text, 12, '0'))::uuid, 9133910 + g, 'Р' || g, '$CL', 'parent' from generate_series(1, 20) g;
SQL
out=$(mktemp); trap 'rm -f "$out"' EXIT
# $1: сдвиг ключа запроса. Одинаковый сдвиг у двух окон — повтор одного запроса, разный — два независимых нажатия.
press() { { as "$AD"; for g in $(seq 1 20); do echo "select 'R:' || (public.link_reminder_send('$(id $((100 + g)))', '$(id $(($1 + g)))')->>'sent');"; done; } | $PSQL -q -t -A -d "$DB" >>"$out" 2>&1; }
press 1000 & A=$!; press 1000 & B=$!; press 2000 & C=$!; press 3000 & D=$!
wait $A; wait $B; wait $C; wait $D
n=$(q -c "select count(*) || '|' || count(distinct user_id) from notifications where kind = 'link_reminder' and user_id in (select id from users where club_id = '$CL')")
[ "$n" = "20|20" ] && ok "четыре одновременных нажатия: у каждого родителя одно сообщение" || bad "сообщений|родителей: $n"
n=$(q -c "select count(*) from link_reminders where club_id = '$CL'")
[ "$n" = 20 ] && ok "история напоминаний без повторов" || bad "записей: $n"
[ "$(grep -c '^R:' "$out")" = 80 ] && ! grep -q ERROR "$out" && ok "все 80 ответов получены без ошибок" || { grep ERROR "$out" | head -3; bad "ответы с ошибками"; }
exit $fail
