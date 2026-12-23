#!/usr/bin/env bash
# Каникулы (0396): два одновременных запуска schedule_holiday_set( и schedule_holiday_clear( не дублируют отмены и сообщения.
# Работает на своей копии тестовой базы. Первое соединение держит транзакцию, пока второе не встанет в ожидание блокировки.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,38}$ ]] || exit 2
RB="${DB}_holiday_${BASHPID}"
T=$(mktemp -d); created=0; a=""; b=""
cleanup() {
  touch "$T/release"
  [ -z "$a" ] || wait "$a" 2>/dev/null || true
  [ -z "$b" ] || wait "$b" 2>/dev/null || true
  [ "$created" = 0 ] || $PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "drop database \"$RB\"" >/dev/null
  rm -rf "$T"
}
trap cleanup EXIT
$PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "create database \"$RB\" template \"$DB\""
created=1
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$RB" "$@"; }
id() { printf '03960000-0000-0000-0000-%012d' "$1"; }
q -c "insert into clubs(id,name) values ('$(id 1)','Synthetic');
 insert into users(id,telegram_id,display_name,is_admin,club_id) values ('$(id 2)',39600001,'Admin',true,'$(id 1)'),('$(id 3)',39600002,'Parent',false,null);
 insert into groups(id,club_id,name) values ('$(id 4)','$(id 1)','H1');
 insert into players(id,club_id,group_id,full_name,status) values ('$(id 5)','$(id 1)','$(id 4)','Synthetic child','active');
 insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values ('$(id 5)','$(id 3)','test',now());
 insert into weekly_schedule(id,group_id,weekday,starts_at,kind) values ('$(id 6)','$(id 4)',6,'17:00','Групповая');
 insert into club_settings(club_id,key,value,scope) values ('$(id 1)','schedule.notify','on','') on conflict do nothing;" >/dev/null
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok - $1"; else echo "not ok - $1 (получено '$2', ожидалось '$3')"; fail=1; fi; }
state() { q -c "select (select count(*) from schedule_day_changes where group_id='$(id 4)' and holiday and cancelled) || '|' || (select count(*) from notifications where user_id='$(id 3)' and kind='schedule_change') || '|' || (select count(*) from schedule_day_change_log where group_id='$(id 4)')"; }
race() {  # $1 вызов, $2 ключ числа изменений в ответе; печатает «число первого|число второго»
  rm -f "$T/ready" "$T/release"
  local head="begin; set local role authenticated; select set_config('request.jwt.claims','{\"sub\":\"$(id 2)\",\"role\":\"authenticated\"}',true) \\g /dev/null"
  printf "set application_name='holiday_a';\n%s\nselect (%s)->>'%s';\n\\\\! touch %s/ready\n\\\\! while [ ! -f %s/release ]; do sleep 0.05; done\ncommit;\n" "$head" "$1" "$2" "$T" "$T" >"$T/a.sql"
  printf "set application_name='holiday_b';\n%s\nselect (%s)->>'%s';\ncommit;\n" "$head" "$1" "$2" >"$T/b.sql"
  q -f "$T/a.sql" >"$T/a.log" 2>&1 & a=$!
  for _ in $(seq 1 200); do [ -e "$T/ready" ] && break; sleep 0.05; done
  [ -e "$T/ready" ] || { cat "$T/a.log" >&2; return 1; }
  q -f "$T/b.sql" >"$T/b.log" 2>&1 & b=$!
  local waiting=0
  for _ in $(seq 1 200); do
    waiting=$(q -c "select count(*) from pg_stat_activity where datname='$RB' and application_name='holiday_b' and wait_event_type='Lock'")
    [ "$waiting" = 1 ] && break; sleep 0.05
  done
  touch "$T/release"
  wait "$a" || { cat "$T/a.log" >&2; return 1; }; a=""
  wait "$b" || { cat "$T/b.log" >&2; return 1; }; b=""
  [ "$waiting" = 1 ] || { echo "второе соединение не ждало блокировку" >&2; return 1; }
  result="$(tr -d '\n' <"$T/a.log")|$(tr -d '\n' <"$T/b.log")"
}
range="array['$(id 4)'::uuid],'2099-11-07','2099-11-15'"
race "schedule_holiday_set($range,null,true)" cancelled
check 'каникулы: из двух одновременных запусков отменяет только первый' "$result" '2|0'
check 'каникулы: две отмены, одно сообщение семье, две записи журнала' "$(state)" '2|1|2'
race "schedule_holiday_clear($range,true)" cleared
check 'снятие: из двух одновременных запусков возвращает только первый' "$result" '2|0'
check 'снятие: отмен нет, одно новое сообщение, две новые записи журнала' "$(state)" '0|2|4'
exit $fail
