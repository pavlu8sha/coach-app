#!/usr/bin/env bash
# Только одноразовая база из scripts/run-db-tests.sh.
set -euo pipefail
source scripts/lib/local-db-guard.sh
local_db_guard "${PSQL:-psql}" || exit 2
[[ ${DB_NAME:-} =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
q() { "${PSQL:-psql}" -XqAt -v ON_ERROR_STOP=1 -d "${DB_NAME:?}" "$@"; }
q -1 -f db/tests/fees_1429.sql
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
id=14290000-0000-0000-0000-0000000000
login="set role authenticated; set request.jwt.claims='{\"sub\":\"${id}11\",\"role\":\"authenticated\"}'; set statement_timeout='20s';"

# Второй вызов обязан ждать именно первую транзакцию.
race() {
  local call=$1 expected=$2 pid owner ready blocked=0 other rc=0 i
  coproc FIRST { q; }
  pid=$FIRST_PID
  printf '%s\nbegin; select pg_backend_pid();\nselect %s;\n\\echo ready\n' "$login" "$call" >&"${FIRST[1]}"
  read -rt 15 -u "${FIRST[0]}" owner
  read -rt 15 -u "${FIRST[0]}" result
  read -rt 15 -u "${FIRST[0]}" ready
  [[ $ready == ready ]]
  PGAPPNAME="fees_$$" q -v VERBOSITY=verbose -c "$login select $call;" >"$tmp/out" 2>&1 &
  other=$!
  for ((i=0;i<100;i++)); do
    blocked=$(q -c "select count(*) from pg_stat_activity where application_name='fees_$$' and $owner=any(pg_blocking_pids(pid))")
    [[ $blocked == 1 ]] && break
    sleep .05
  done
  printf 'commit;\n\\q\n' >&"${FIRST[1]}"
  wait "$pid"
  wait "$other" || rc=$?
  [[ $blocked == 1 ]] || { echo "Нет блокировки ${call%%(*}"; exit 1; }
  if [[ $expected == ok ]]; then
    [[ $rc == 0 ]] || { cat "$tmp/out"; exit 1; }
  else
    [[ $rc != 0 ]] && grep -Fq "$expected" "$tmp/out" || { cat "$tmp/out"; exit 1; }
  fi
  echo "ok - ${call%%(*} ($expected)"
}
race "camp_pay('${id}61',50,'payment',current_date,'Наличные',null)" '22023: duplicate payment'
race "camp_pay('${id}61',40,'payment',current_date,'Наличные',null,'${id}91')" ok
race "camp_refund('${id}61',20,current_date,null,'${id}92','Наличные')" ok
race "event_pay('${id}41',array['${id}31']::uuid[],10,current_date,'Наличные',null)" ok
race "event_pay_req('${id}93','${id}41',array['${id}31']::uuid[],15,current_date,'Наличные',null)" ok
race "camp_cancel_payment('${id}83')" '23505: already cancelled'
race "event_cancel_payment('${id}82')" '22023: not cancellable'
race "match_cancel_payment('${id}81')" '22023: not cancellable'

check_ledger() {
  local actual
  actual=$(q -c "select count(*)=$3 and sum(amount)=$4 from $1 where $2")
  [[ $actual == t ]] || { echo "Неверное число записей или сумма в $1"; exit 1; }
}
check_ledger camp_payments "participant_id='${id}61'" 5 70
check_ledger tournament_payments "tournament_id='${id}41'" 5 35
check_ledger match_payments "match_id='${id}71'" 2 0
