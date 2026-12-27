#!/usr/bin/env bash
# Только одноразовая база из scripts/run-db-tests.sh.
set -euo pipefail
source scripts/lib/local-db-guard.sh
local_db_guard "${PSQL:-psql}" || exit 2
[[ ${DB_NAME:-} =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
q() { "${PSQL:-psql}" -XqAt -v ON_ERROR_STOP=1 -d "${DB_NAME:?}" "$@"; }
q -1 -f db/tests/visit_payments_1429.sql
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
id=14291000-0000-0000-0000-0000000000
login="set timezone='Asia/Tbilisi'; set role authenticated; set request.jwt.claims='{\"sub\":\"${id}11\",\"role\":\"authenticated\"}'; set statement_timeout='20s';"

# Второй вызов обязан ждать именно первую транзакцию.
race() {
  local call=$1 pid owner ready blocked=0 other i
  coproc FIRST { q; }
  pid=$FIRST_PID
  printf '%s\nbegin; select pg_backend_pid();\nselect %s;\n\\echo ready\n' "$login" "$call" >&"${FIRST[1]}"
  read -rt 15 -u "${FIRST[0]}" owner
  read -rt 15 -u "${FIRST[0]}" result
  read -rt 15 -u "${FIRST[0]}" ready
  [[ $ready == ready ]]
  PGAPPNAME="visits_$$" q -v VERBOSITY=verbose -c "$login select $call;" >"$tmp/out" 2>&1 &
  other=$!
  for ((i=0;i<100;i++)); do
    blocked=$(q -c "select count(*) from pg_stat_activity where application_name='visits_$$' and $owner=any(pg_blocking_pids(pid))")
    [[ $blocked == 1 ]] && break
    sleep .05
  done
  printf 'commit;\n\\q\n' >&"${FIRST[1]}"
  wait "$pid"
  wait "$other" || { cat "$tmp/out"; exit 1; }
  [[ $blocked == 1 ]] || { echo "Нет блокировки ${call%%(*}"; exit 1; }
}

check_visit() {
  local kind=$1 table=$2 sid=$3 player=$4 amount=$5 pay=$6 undo=$7
  local key="ref_id='$sid' and player_id='$player' and kind='$kind'"
  local booking="session_id='$sid' and player_id='$player'"
  race "$pay"
  [[ $(q -c "select paid from $table where $booking") == t &&
     $(q -c "select count(*)=1 and sum(amount)=$amount from service_payments where $key") == t ]] ||
    { echo "Ошибка двойной оплаты $kind"; exit 1; }
  race "$undo"
  [[ $(q -c "select paid from $table where $booking") == f &&
     $(q -c "with ledger as (select * from service_payments where $key)
             select (select count(*) from ledger)=2 and exists (
               select from ledger p join ledger r on r.cancels=p.id
               where p.amount=$amount and r.amount=-p.amount and p.method=r.method)") == t ]] ||
    { echo "Ошибка двойной отмены $kind"; exit 1; }
  echo "ok - $kind: одна оплата и одна связанная отмена"
}

check_visit individual individual_bookings "${id}41" "${id}31" 40 \
  "ind_set_paid('${id}41','${id}31',true,'Наличные')" "ind_set_paid('${id}41','${id}31',false)"
check_visit extra extra_bookings "${id}42" "${id}31" 25 \
  "extra_set_paid('${id}42','${id}31',true,'Наличные')" "extra_set_paid('${id}42','${id}31',false)"
check_visit visit session_guests "${id}51" "${id}33" 20 \
  "session_guest_set_paid('${id}51','${id}33',true,'Наличные')" "session_guest_set_paid('${id}51','${id}33',false)"
check_visit own_visit own_visits "${id}51" "${id}31" 15 \
  "own_visit_set_paid('${id}51','${id}31',true,'Наличные')" "own_visit_set_paid('${id}51','${id}31',false)"
