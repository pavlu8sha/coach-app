#!/usr/bin/env bash
# #1444 (0436): два окна с одним и тем же переносом. Первое привязывает его к другому дню и держит блокировку,
# второе удаляет или перепривязывает по старому ключу: ждет, получает session changed, данные и журнал не меняются.
# Запуск из scripts/run-db-tests.sh после миграций: DB_NAME и PSQL берутся оттуда.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }
CL=00000000-0000-0000-0000-00001444c001
CO=00000000-0000-0000-0000-00001444a001
G=00000000-0000-0000-0000-00001444e001
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(q -c "select tbilisi_day(now())")
day() { q -c "select (date '$T' + ($1))::text"; }
O1=$(day 5); O2=$(day 12); O3=$(day 19); D=$(day 6)
q <<SQL
insert into clubs (id, name) values ('$CL', 'Устаревшее окно');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$CO', 9914441, 'Тренер', false, '$CL');
insert into groups (id, club_id, name) values ('$G', '$CL', 'CG1444');
insert into coach_groups (user_id, group_id) values ('$CO', '$G');
insert into weekly_schedule (group_id, weekday, starts_at, kind) values ('$G', extract(isodow from date '$O1')::int, '17:00', 'Групповая');
SQL
plan() { { as "$CO"; echo "select public.session_move_plan('$G', date '$D', '18:00', date '$1', false)->>'id';"; } | $PSQL -q -t -A -d "$DB" | tail -1; }
race() { # $1 название, $2 запрос второго окна
  local mv key a out t0 t1 n
  mv=$(plan "$O1"); key=$(q -c "select source_key from sessions where id = '$mv'")
  { as "$CO"; echo "begin;"; echo "select public.session_move_relink('$mv', date '$O2', false, '$G', '$key');"; echo "select pg_sleep(3);"; echo "commit;"; } | $PSQL -q -d "$DB" >/dev/null 2>&1 & a=$!
  sleep 1; t0=$(date +%s)
  out=$( { as "$CO"; echo "select public.${2//KEY/$key};" | sed "s/MV/$mv/"; } | timeout 40 $PSQL -q -t -A -d "$DB" 2>&1 || true )
  t1=$(date +%s); wait "$a"
  echo "$out" | grep -q "session changed" && ok "$1 по старому ключу отклонено" || bad "$1 не отклонено: $out"
  [ $((t1 - t0)) -ge 1 ] && ok "$1 дождалось первого окна" || bad "$1 не ждало"
  n=$(q -c "select moved_from || '|' || (select count(*) from session_move_log l where l.session_id = s.id) from sessions s where id = '$mv'")
  [ "$n" = "$O2|2" ] && ok "$1: перенос у нового дня, лишних записей журнала нет" || bad "$1: $n"
  q -c "delete from sessions where id = '$mv'"
}
race "удаление" "session_special_delete('MV', false, '$G', 'KEY')"
race "перепривязка" "session_move_relink('MV', date '$O3', false, '$G', 'KEY')"
q -c "delete from session_move_log where group_id = '$G'" -c "delete from sessions where group_id = '$G'"
exit $fail
