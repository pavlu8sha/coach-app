#!/usr/bin/env bash
# Каникулы индивидуальных (0440): одновременные ind_holiday_set( и ind_holiday_clear( не дублируют отмены и сообщения; начатая оплата не теряется (К-12б, К-12г).
# Работает на своей копии тестовой базы. Первое соединение держит транзакцию, пока второе не встанет в ожидание блокировки.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,38}$ ]] || exit 2
RB="${DB}_indhol_${BASHPID}"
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
id() { printf '04400000-0000-0000-0000-%012d' "$1"; }
q -c "insert into clubs(id,name) values ('$(id 1)','Synthetic');
 insert into users(id,telegram_id,display_name,is_admin,club_id) values ('$(id 2)',44000901,'Admin',true,'$(id 1)'),('$(id 3)',44000902,'Parent',false,null);
 insert into groups(id,club_id,name) values ('$(id 4)','$(id 1)','I1');
 insert into players(id,club_id,group_id,full_name,status) values ('$(id 5)','$(id 1)','$(id 4)','Synthetic child','active');
 insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values ('$(id 5)','$(id 3)','test',now());
 insert into club_settings(club_id,key,value) values ('$(id 1)','booking.notify','on');
 insert into individual_templates(club_id,isodow,start_time) values ('$(id 1)',7,'18:00');
 insert into individual_sessions(id,club_id,external_id,starts_at,auto) values ('$(id 6)','$(id 1)','IND-2099-11-07-1900','2099-11-07 19:00',true),('$(id 7)','$(id 1)','IND-2099-11-14-1900','2099-11-14 19:00',true);
 insert into individual_bookings(session_id,player_id,amount) values ('$(id 6)','$(id 5)',50),('$(id 7)','$(id 5)',50);" >/dev/null
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok - $1"; else echo "not ok - $1 (получено '$2', ожидалось '$3')"; fail=1; fi; }
state() { q -c "select (select count(*) from individual_sessions where club_id='$(id 1)') || '|' || (select count(*) from individual_skips where club_id='$(id 1)' and holiday) || '|' || (select count(*) from notifications where user_id='$(id 3)' and kind='booking_cancelled')"; }
race() {  # $1 первый вызов, $2 второй; result = «ответ первого|ответ второго»
  rm -f "$T/ready" "$T/release"
  local head="begin; set local role authenticated; select set_config('request.jwt.claims','{\"sub\":\"$(id 2)\",\"role\":\"authenticated\"}',true) \\g /dev/null"
  printf '%s\n' "set application_name='indhol_a';" "$head" "select $1;" "\\! touch $T/ready" "\\! while [ ! -f $T/release ]; do sleep 0.05; done" "commit;" >"$T/a.sql"
  printf '%s\n' "set application_name='indhol_b';" "$head" "select $2;" "commit;" >"$T/b.sql"
  q -f "$T/a.sql" >"$T/a.log" 2>&1 & a=$!
  for _ in $(seq 1 200); do [ -e "$T/ready" ] && break; sleep 0.05; done
  [ -e "$T/ready" ] || { cat "$T/a.log" >&2; return 1; }
  q -f "$T/b.sql" >"$T/b.log" 2>&1 & b=$!
  local waiting=0
  for _ in $(seq 1 200); do
    waiting=$(q -c "select count(*) from pg_stat_activity where datname='$RB' and application_name='indhol_b' and wait_event_type='Lock'")
    [ "$waiting" = 1 ] && break; sleep 0.05
  done
  touch "$T/release"
  wait "$a" || { cat "$T/a.log" >&2; return 1; }; a=""
  wait "$b" || { cat "$T/b.log" >&2; return 1; }; b=""
  [ "$waiting" = 1 ] || { echo "второе соединение не ждало блокировку" >&2; return 1; }
  result="$(tr -d '\n' <"$T/a.log")|$(tr -d '\n' <"$T/b.log")"
}
set_call="(select x->>'cancelled' || '/' || (x->>'prevented') from ind_holiday_set('2099-11-07','2099-11-08',null,true) x)"
race "$set_call" "$set_call"
check 'отмена: из двух одновременных запусков отменяет только первый' "$result" '1/1|0/0'
check 'отмена: занятие удалено, два пропуска, одно сообщение' "$(state)" '1|2|1'
clear_call="ind_holiday_clear('2099-11-07','2099-11-08')->>'restored'"
race "$clear_call" "$clear_call"
check 'снятие: из двух одновременных возвращает только первое' "$result" '2|0'
race "(ind_set_paid('$(id 7)','$(id 5)',true,'Наличные') is not null)::text" "ind_holiday_set('2099-11-14','2099-11-14',null,true)->>'kept'"
check 'оплата, начатая раньше отмены, сохраняет занятие' "${result##*|}" '1'
check 'оплаченное занятие и оплата на месте' "$(q -c "select count(*) from individual_bookings where session_id='$(id 7)' and paid")" '1'
exit $fail
