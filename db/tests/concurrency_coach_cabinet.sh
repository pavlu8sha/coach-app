#!/usr/bin/env bash
# #911 (0458, 0459): два одновременных одинаковых запроса дают одну заметку, одно удаление и одну запись об открытии доступа.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
U=00000000-0000-0000-0000-00000911a0
CL=${U}01; OW=${U}02; CO=${U}03; G=${U}04; T=${U}05; P=${U}06; N=${U}07
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
q <<SQL
insert into clubs (id, name) values ('$CL', 'Кабинет 911');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values ('$OW', 9919101, 'Владелец', true, '$CL', null), ('$CO', 9919102, 'Тренер', false, '$CL', 'coach');
insert into owner_private.grants (user_id, role, club_id, note) values ('$OW', 'owner', '$CL', 'test');
insert into groups (id, club_id, name) values ('$G', '$CL', 'CG911');
insert into coach_groups (user_id, group_id) values ('$CO', '$G');
insert into trainers (id, club_id, user_id, display_name, log_name) values ('$T', '$CL', '$CO', 'Тренер', 'Тренер911');
insert into trainer_groups (club_id, trainer_id, group_id, valid_from) values ('$CL', '$T', '$G', current_date - 30);
insert into players (id, club_id, group_id, full_name, status) values ('$P', '$CL', '$G', 'Игрок 911', 'active');
SQL
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
# twice <кто> <вызов>: второй сеанс начинает, пока первый держит блокировку
twice() {
  local t0 t1 a
  { as "$1"; echo "begin; $2; select pg_sleep(3); commit;"; } | $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>&1 & a=$!
  sleep 1; t0=$(date +%s)
  { as "$1"; echo "$2;"; } | timeout 40 $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null 2>&1 || bad "второй запрос с ошибкой: $2"
  t1=$(date +%s); wait $a || bad "первый запрос с ошибкой: $2"
  [ $((t1 - t0)) -ge 1 ] && ok "второй запрос дождался первого" || bad "второй запрос не ждал: $2"
}
twice "$CO" "select public.player_note_add('$G', '$P', '$N', 'одна заметка')"
[ "$(q -c "select count(*) from player_notes where player_id = '$P'")" = 1 ] && ok "заметка одна" || bad "заметок не одна"
twice "$CO" "select public.player_note_delete('$G', '$P', '$N')"
[ "$(q -c "select (select count(*) from player_notes where player_id = '$P') || '/' || (select count(*) from audit_log where action = 'player_note_delete' and entity_id = '$P')")" = 0/1 ] && ok "удаление записано один раз" || bad "удаление записано не один раз"
twice "$OW" "select public.owner_coach_earnings_set('$T', 1, true)"
[ "$(q -c "select (select count(*) from coach_earnings_access where trainer_id = '$T') || '/' || (select count(*) from audit_log where action = 'coach_earnings_open' and entity_id = '$T')")" = 1/1 ] && ok "доступ открыт один раз" || bad "доступ открыт не один раз"
exit $fail
