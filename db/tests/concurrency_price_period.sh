#!/usr/bin/env bash
# Цена на период (0439): одновременные price_period_set( и price_period_cancel( не дублируют цены; создание абонементов месяца ждет сохранения цены (ЦП-09).
# Работает на своей копии тестовой базы. Первое соединение держит транзакцию, пока второе не встанет в ожидание блокировки.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,38}$ ]] || exit 2
RB="${DB}_price_${BASHPID}"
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
id() { printf '04390000-0000-0000-0000-%012d' "$1"; }
q -c "insert into clubs(id,name) values ('$(id 1)','Synthetic');
 insert into users(id,telegram_id,display_name,is_admin,club_id) values ('$(id 2)',43900901,'Admin',true,'$(id 1)');
 insert into groups(id,club_id,name) values ('$(id 4)','$(id 1)','P1');
 insert into prices(club_id,group_id,kind,amount,valid_from) values ('$(id 1)',null,'subscription',165,'2026-01-01');
 insert into players(id,club_id,group_id,full_name,status) values ('$(id 5)','$(id 1)','$(id 4)','Synthetic A','active'),('$(id 6)','$(id 1)','$(id 4)','Synthetic B','active');
 update players set created_at='2026-01-01' where club_id='$(id 1)';
 insert into subscriptions(player_id,group_id,month,amount_due) values ('$(id 5)','$(id 4)',date_trunc('month',tbilisi_day(now()))::date,165);" >/dev/null
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok - $1"; else echo "not ok - $1 (получено '$2', ожидалось '$3')"; fail=1; fi; }
state() { q -c "select (select count(*) from prices where group_id='$(id 4)') || '|' || (select string_agg(amount_due::int::text, ',' order by player_id) from subscriptions where group_id='$(id 4)') || '|' || (select count(*) from audit_log where entity_id='$(id 1)' and action like 'price_period%')"; }
race() {  # $1 первый вызов, $2 второй; result = «ответ первого|ответ второго»
  rm -f "$T/ready" "$T/release"
  local head="begin; set local role authenticated; select set_config('request.jwt.claims','{\"sub\":\"$(id 2)\",\"role\":\"authenticated\"}',true) \\g /dev/null"
  printf '%s\n' "set application_name='price_a';" "$head" "select $1;" "\\! touch $T/ready" "\\! while [ ! -f $T/release ]; do sleep 0.05; done" "commit;" >"$T/a.sql"
  printf '%s\n' "set application_name='price_b';" "$head" "select $2;" "commit;" >"$T/b.sql"
  q -f "$T/a.sql" >"$T/a.log" 2>&1 & a=$!
  for _ in $(seq 1 200); do [ -e "$T/ready" ] && break; sleep 0.05; done
  [ -e "$T/ready" ] || { cat "$T/a.log" >&2; return 1; }
  q -f "$T/b.sql" >"$T/b.log" 2>&1 & b=$!
  local waiting=0
  for _ in $(seq 1 200); do
    waiting=$(q -c "select count(*) from pg_stat_activity where datname='$RB' and application_name='price_b' and wait_event_type='Lock'")
    [ "$waiting" = 1 ] && break; sleep 0.05
  done
  touch "$T/release"
  wait "$a" || { cat "$T/a.log" >&2; return 1; }; a=""
  wait "$b" || { cat "$T/b.log" >&2; return 1; }; b=""
  [ "$waiting" = 1 ] || { echo "второе соединение не ждало блокировку" >&2; return 1; }
  result="$(tr -d '\n' <"$T/a.log")|$(tr -d '\n' <"$T/b.log")"
}
cur="date_trunc('month',tbilisi_day(now()))::date"
set_call="(price_period_set(array['$(id 4)'::uuid],$cur,$cur,100))->>'groups'"
race "$set_call" "$set_call"
check 'сохранение: из двух одновременных цену добавляет только первое' "$result" '1|0'
check 'сохранение: одна цена, строка 100, одна запись журнала' "$(state)" '1|100|1'
one="(price_period_cancel(array['$(q -c "select id from prices where group_id='$(id 4)'")'::uuid]))->>'groups'"
race "$one" "$one"
check 'отмена: из двух одновременных отменяет только первая' "$result" '1|0'
check 'отмена: цены нет, строка снова 165, вторая запись журнала' "$(state)" '0|165|2'
race "$set_call" "(create_subscription_month($cur) is not null)::text"
check 'создание абонементов месяца ждет сохранения цены: новая строка тоже 100' "$(state)" '1|100,100|3'
exit $fail
