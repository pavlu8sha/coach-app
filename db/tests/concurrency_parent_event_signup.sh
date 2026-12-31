#!/usr/bin/env bash
# #1353 (0438, Р5): последнее место. Два родителя и администратор одновременно записывают разных детей: занято ровно одно место.
# Повтор одного и того же запроса родителя не создает вторую запись. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
id() { printf '13530000-0000-0000-0000-%012d' "$1"; }
CL=$(id 1); AD=$(id 21); P1=$(id 22); P2=$(id 23); K1=$(id 31); K2=$(id 32); K3=$(id 33)
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
q <<SQL
insert into clubs (id, name) values ('$CL', 'Запись родителями');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 9135301, 'Админ', true, '$CL'), ('$P1', 9135302, 'Р1', false, '$CL'), ('$P2', 9135303, 'Р2', false, '$CL');
insert into players (id, club_id, full_name, status) values ('$K1', '$CL', 'И1', 'active'), ('$K2', '$CL', 'И2', 'active'), ('$K3', '$CL', 'И3', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('$K1', '$P1', 'test', now()), ('$K2', '$P2', 'test', now());
insert into club_events (club_id, name, starts_on, base_price, capacity, status, parent_signup)
  select '$CL', 'М-' || g, date '2099-01-01' + g, 10, 1, 'active', true from generate_series(1, 30) g;
SQL
EVS=$(q -c "select id from club_events where club_id = '$CL' order by starts_on")
parent() { { as "$1"; for e in $EVS; do echo "select public.parent_event_join('$e', '$2');"; done; } | $PSQL -q -d "$DB" >/dev/null 2>&1 || true; }
admin() { { as "$AD"; for e in $EVS; do echo "select public.club_event_participant_add('$e', '$K3');"; done; } | $PSQL -q -d "$DB" >/dev/null 2>&1 || true; }
parent "$P1" "$K1" & A=$!; parent "$P1" "$K1" & B=$!; parent "$P2" "$K2" & C=$!; admin & D=$!
wait $A; wait $B; wait $C; wait $D
n=$(q -c "select count(*) || '|' || count(distinct p.event_id) from club_event_participants p join club_events e on e.id = p.event_id where e.club_id = '$CL' and p.status = 'active'")
[ "$n" = "30|30" ] && ok "на каждом мероприятии занято ровно одно место" || bad "занято|мероприятий: $n"
n=$(q -c "select count(*) from club_event_participant_log l join club_events e on e.id = l.event_id where e.club_id = '$CL'")
[ "$n" = 30 ] && ok "повтор запроса не добавил записей в историю" || bad "записей истории: $n"
# отмена двумя одинаковыми запросами: одна запись в истории
leave() { { as "$1"; for e in $EVS; do echo "select public.parent_event_leave('$e', '$2');"; done; } | $PSQL -q -d "$DB" >/dev/null 2>&1 || true; }
leave "$P1" "$K1" & A=$!; leave "$P1" "$K1" & B=$!; wait $A; wait $B
n=$(q -c "select count(*) filter (where l.to_status = 'cancelled') = count(distinct p.id) filter (where p.status = 'cancelled') from club_event_participants p join club_events e on e.id = p.event_id join club_event_participant_log l on l.participant_id = p.id where e.club_id = '$CL'")
[ "$n" = t ] && ok "двойная отмена записана один раз" || bad "двойная отмена задвоила историю"
# одно и то же изменение настройки двумя окнами: одна запись в истории мероприятия
EV=$(echo "$EVS" | head -1)
toggle() { { as "$AD"; echo "select public.club_event_signup_set('$EV', false, null);"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>&1; }
toggle & A=$!; toggle & B=$!; wait $A; wait $B
n=$(q -c "select (select count(*) from club_event_log where event_id = '$EV' and action = 'updated') || '|' || parent_signup from club_events where id = '$EV'")
[ "$n" = "1|false" ] && ok "двойное изменение настройки записано один раз" || bad "настройка: $n"
exit $fail
