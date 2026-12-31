#!/usr/bin/env bash
# 0413: повторное применение, повтор после 0398, откат: раздел выключен, функции совпадают с 0398 до последнего знака.
set -uo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"; T="${DB}_hwpilot"; fail=0
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$T" "$@"; }
f() { q -f "$1" >/dev/null 2>&1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v n="$1" '$1 == n {print $3}'; }
bodies() { q -c "select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p where p.proname like 'homework\_%' and p.proname not in ('homework_show', 'homework_audience', 'homework_admin_still', 'homework_on_for', 'homework_pilot_groups')"; }
check() { if [ "$1" = 0 ]; then echo "ok - 0413: $2"; else echo "not ok - 0413: $2"; fail=1; fi; }
$PSQL -q -d postgres -c "drop database if exists $T" -c "create database $T template $DB"
# 0430 стоит на 0413: её откат идёт первым, иначе откат 0413 отказывает
if [ "$(st 0430_remote_coach)" = APPLIED ]; then ! f db/ops/rollback-0413-homework-pilot-groups.sql && f db/ops/rollback-0430-remote-coach.sql; check $? "сначала откатывается 0430"; fi
now=$(bodies); f db/migrations/0413_homework_pilot_groups.sql && [ "$(bodies)" = "$now" ]; check $? "повторное применение ничего не меняет"
f db/migrations/0398_homework.sql && [ "$(st 0413_homework_pilot_groups)" = NOT_APPLIED ]; check $? "после повтора 0398 preflight просит применить 0413"
base=$(bodies); f db/migrations/0413_homework_pilot_groups.sql && [ "$(st 0413_homework_pilot_groups) $(st 0398_homework)" = "APPLIED APPLIED" ]; check $? "0413 снова применена"
q -c "insert into clubs (id, name) values ('00000000-0000-0000-0415-0000000000c1', 'Клуб')" -c "insert into club_settings (club_id, key, scope, value) values
  ('00000000-0000-0000-0415-0000000000c1', 'homework.enabled', '', 'on'), ('00000000-0000-0000-0415-0000000000c1', 'homework.groups', '', 'x')" >/dev/null
f db/ops/rollback-0413-homework-pilot-groups.sql && [ "$(bodies)" = "$base" ] && [ "$(st 0413_homework_pilot_groups) $(st 0398_homework)" = "NOT_APPLIED APPLIED" ]; check $? "откат возвращает функции 0398"
[ "$(q -c "select string_agg(key || '=' || value, ',') from club_settings where club_id = '00000000-0000-0000-0415-0000000000c1'")" = "homework.enabled=off" ]; check $? "откат выключает раздел, а не открывает его всему клубу"
$PSQL -q -d postgres -c "drop database if exists $T"
exit $fail
