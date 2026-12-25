#!/usr/bin/env bash
# 0455 (Н8): одновременные нажатия «Отправить» с одним и с разными ключами дают одно сообщение на родителя. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
id() { printf '04550000-0000-0000-0000-%012d' "$1"; }
CL=$(id 1); AD=$(id 2); fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
q <<SQL
insert into clubs (id, name) values ('$CL', 'Долги');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 9455001, 'Админ', true, '$CL');
insert into groups (id, club_id, name) values ('$(id 3)', '$CL', 'Т-0455c');
insert into extra_sessions (id, club_id, starts_on, amount) values ('$(id 4)', '$CL', tbilisi_day(now()) - 1, 25);
insert into users (id, telegram_id, display_name, club_id) select ('04550000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 9455100 + g, 'Р' || g, '$CL' from generate_series(1, 100) g;
insert into players (id, club_id, full_name, status, group_id, external_id) select ('04550000-0000-0000-0002-' || lpad(g::text, 12, '0'))::uuid, '$CL', 'И' || g, 'active', '$(id 3)', 'C455-' || g from generate_series(1, 100) g;
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) select ('04550000-0000-0000-0002-' || lpad(g::text, 12, '0'))::uuid, ('04550000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'v', now() from generate_series(1, 100) g;
insert into extra_bookings (session_id, player_id) select '$(id 4)', ('04550000-0000-0000-0002-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 100) g;
SQL
out=$(mktemp); trap 'rm -f "$out"' EXIT
press() {
  $PSQL -q -t -A -d "$DB" >>"$out" 2>&1 <<SQL
select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$AD','role','authenticated')::text, false);
select 'R:' || (j->>'bot') || '|' || (j->>'recent') from public.debt_notice_send(array['extra'], null, null, '{долги}', (select array_agg(('04550000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid) from generate_series(1, 100) g), '$(id "$1")') j;
SQL
}
press 1001 & A=$!; press 1001 & B=$!; press 1002 & C=$!; press 1003 & D=$!
wait $A; wait $B; wait $C; wait $D
n=$(q -c "select count(*) || '|' || count(distinct user_id) from notifications where kind = 'debt_reminder' and user_id::text like '04550000-0000-0000-0001-%'")
[ "$n" = "100|100" ] && ok "четыре одновременных нажатия: у каждого родителя одно сообщение" || bad "сообщений|родителей: $n"
n=$(q -c "select count(*) from debt_reminders where club_id = '$CL'")
[ "$n" = 3 ] && ok "один ключ дает одну рассылку" || bad "рассылок: $n"
[ "$(grep -c '^R:' "$out")" = 4 ] && ! grep -q ERROR "$out" && ok "все четыре ответа получены без ошибок" || { cat "$out"; bad "ответы с ошибками"; }
# за собой: другие проверки считают напоминания во всей базе
q -c "delete from notifications where user_id::text like '04550000-0000-0000-0001-%'" -c "delete from debt_reminders where club_id = '$CL'"
exit $fail
