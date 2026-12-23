#!/usr/bin/env bash
# 0397: два сохранения слова тренера одновременно. Вторая транзакция ждет первую, строка остается одна, повтор ничего не меняет.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,38}$ ]] || exit 2
RB="${DB}_qnote_${BASHPID}"
T=$(mktemp -d); created=0; a=""; b=""
cleanup() {
  touch "$T/release"
  if [ -n "$a" ]; then wait "$a" 2>/dev/null || true; fi
  if [ -n "$b" ]; then wait "$b" 2>/dev/null || true; fi
  if [ "$created" = 1 ]; then $PSQL -Xq -d postgres -c "drop database \"$RB\"" >/dev/null; fi
  rm -rf "$T"
}
trap cleanup EXIT
$PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "create database \"$RB\" template \"$DB\""; created=1
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$RB" "$@"; }
id() { printf '03970000-0000-0000-0000-%012d' "$1"; }
club=$(id 1); coach=$(id 2); grp=$(id 3); kid=$(id 4)
# «Сегодня» в копии базы 2 апреля 2027: периоды считаются только с 2027 года
q >/dev/null <<SQL
create or replace function public.tbilisi_day(ts timestamptz) returns date language sql stable set search_path = '' as
  \$\$ select case when ts = now() then date '2027-04-02' else (ts at time zone 'Asia/Tbilisi')::date end \$\$;
do \$do\$ begin
  -- После 0429 функции считают день с поясом клуба: подменяется и второй вариант.
  if to_regprocedure('public.tbilisi_day(text,timestamptz)') is not null then
    execute \$f\$create or replace function public.tbilisi_day(tz text, ts timestamptz) returns date language sql stable
      set search_path = '' as 'select case when ts = now() then date ''2027-04-02'' else (ts at time zone tz)::date end'\$f\$;
  end if;
end \$do\$;
insert into clubs (id, name) values ('$club', 'Клуб');
insert into users (id, telegram_id, display_name, club_id) values ('$coach', 903970001, 'Тренер', '$club');
insert into groups (id, club_id, name) values ('$grp', '$club', 'G1');
insert into coach_groups (user_id, group_id) values ('$coach', '$grp');
insert into players (id, club_id, group_id, full_name, status) values ('$kid', '$club', '$grp', 'Тест', 'active');
SQL
login="set role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"$coach\",\"role\":\"authenticated\"}', false);"
save() { echo "$login select public.quarter_note_set('$kid', date '2027-01-01', '$1');"; }
race() {  # $1 название, $2 текст первой, $3 текст второй, $4 ожидаемый итог
  rm -f "$T/ready" "$T/release"; local waiting=0
  printf '%s\n' "set application_name = 'qnote_a';" 'begin;' "$(save "$2")" "\\! touch $T/ready" "\\! while [ ! -f $T/release ]; do sleep 0.05; done" 'commit;' >"$T/a.sql"
  printf '%s\n' "set application_name = 'qnote_b';" 'begin;' "$(save "$3")" 'commit;' >"$T/b.sql"
  q -f "$T/a.sql" >"$T/a.log" 2>&1 & a=$!
  for _ in $(seq 1 200); do [ -e "$T/ready" ] && break; sleep 0.05; done
  [ -e "$T/ready" ] || { cat "$T/a.log"; return 1; }
  q -f "$T/b.sql" >"$T/b.log" 2>&1 & b=$!
  for _ in $(seq 1 200); do
    [ "$(q -c "select count(*) from pg_stat_activity where datname = current_database() and application_name = 'qnote_b' and cardinality(pg_blocking_pids(pid)) > 0")" = 1 ] && { waiting=1; break; }
    kill -0 "$b" 2>/dev/null || break
    sleep 0.05
  done
  touch "$T/release"
  wait "$a" || { cat "$T/a.log"; return 1; }; a=""
  wait "$b" || { cat "$T/b.log"; return 1; }; b=""
  [ "$waiting" = 1 ] || { echo "not ok - $1: вторая транзакция не ждала первую"; return 1; }
  local got; got=$(q -c "select count(*) || '|' || max(note) from player_month_notes where player_id = '$kid'")
  [ "$got" = "1|$4" ] || { echo "not ok - $1: '$got'"; return 1; }
  echo "ok - $1"
}
race 'одно и то же слово дважды: одна строка' 'Молодец' 'Молодец' 'Молодец'
race 'разный текст: одна строка, остается последний' 'Первый' 'Второй' 'Второй'
