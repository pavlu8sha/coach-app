#!/usr/bin/env bash
# #989 (0443): два администратора одновременно меняют и убирают ссылку на чат сбора. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
id() { printf '09890000-0000-0000-0000-%012d' "$1"; }
CL=$(id 1); AD=$(id 21); C1=$(id 31); fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
q <<SQL
insert into clubs (id, name) values ('$CL', 'Чат сбора');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 9098901, 'Админ', true, '$CL');
insert into camps (id, club_id, name, starts_on, ends_on) values ('$C1', '$CL', 'Сбор', '2099-01-03', '2099-01-10');
SQL
out=$(mktemp); trap 'rm -f "$out"' EXIT
press() { { as "$AD"; for g in $(seq 1 30); do echo "select 'R:' || coalesce(public.camp_chat_set('$C1', $1), 'нет');"; done; } | $PSQL -q -t -A -d "$DB" >>"$out" 2>&1; }
press "'https://t.me/one'" & A=$!; press "'https://t.me/two'" & B=$!; press "null" & C=$!
wait $A; wait $B; wait $C
[ "$(grep -c '^R:' "$out")" = 90 ] && ! grep -q ERROR "$out" && ok "90 одновременных правок ссылки прошли без ошибок" || { grep ERROR "$out" | head -3; bad "правки с ошибками"; }
n=$(q -c "select count(*) || '|' || count(*) filter (where url in ('https://t.me/one', 'https://t.me/two')) from camp_chats where camp_id = '$C1'")
case "$n" in "0|0"|"1|1") ok "у сбора не больше одной ссылки, она одна из заданных";; *) bad "строк|верных: $n";; esac
{ as "$AD"; echo "select public.camp_chat_set('$C1', 'https://t.me/last');"; } | q >/dev/null
[ "$(q -c "select url from camp_chats where camp_id = '$C1'")" = https://t.me/last ] && ok "последняя правка сохранена" || bad "последняя правка потеряна"
exit $fail
