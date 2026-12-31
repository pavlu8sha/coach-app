#!/usr/bin/env bash
# Disposable-clone proof. Actual overlapping PostgreSQL transactions, no transport.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,38}$ ]] || exit 2
RB="${DB}_diary_${BASHPID}"
T=$(mktemp -d)
created=0
a=""; b=""
cleanup() {
  touch "$T/release"
  if [ -n "$a" ]; then wait "$a" 2>/dev/null || true; fi
  if [ -n "$b" ]; then wait "$b" 2>/dev/null || true; fi
  if [ "$created" = 1 ]; then
    $PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "drop database \"$RB\"" >/dev/null
  fi
  rm -rf "$T"
}
trap cleanup EXIT
$PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "create database \"$RB\" template \"$DB\""
created=1
q() { $PSQL -XqAt -v ON_ERROR_STOP=1 -d "$RB" "$@"; }
id() { printf '90510000-0000-0000-0000-%012d' "$1"; }
q -f db/tests/backup_diary_fixture.sql >/dev/null
owner=$(id 11); guardian=$(id 14); camp=$(id 20); guest=$(id 51); ordinary=$(id 88); token=$(id 87); req=$(id 90)
q -c "insert into public.camp_participants(id,camp_id,guest_name,owner_user_id) values ('$guest','$camp','Synthetic guest','$guardian');
 insert into public.notifications(id,user_id,kind,text,claimed_at,claim_token) values ('$ordinary','$guardian','synthetic_other','Test only',now(),'$token');
 update public.notifications set claimed_at=now(),claim_token='$token' where id in (select notification from diary.outbox where camp='$camp' and version=1);"
diary=$(q -c "select notification from diary.outbox where camp='$camp' and version=1")
[[ "$diary" =~ ^[0-9a-f-]{36}$ ]]
login() { printf "set role authenticated; select set_config('request.jwt.claim.sub','%s',false);" "$1"; }
race() {
  local label=$1 sql=$2 answer=$3 waiting=0
  rm -f "$T/ready" "$T/release"
  # First worker reports readiness only after its actual mutation, then keeps
  # transaction/row locks until the supervisor verifies the second blocked.
  cat >"$T/a.sql" <<SQL
set application_name='diary_contract_a';
begin;
$sql;
\! touch "$T/ready"
\! while [ ! -f "$T/release" ]; do sleep 0.05; done
commit;
SQL
  cat >"$T/b.sql" <<SQL
set application_name='diary_contract_b';
begin;
$sql;
commit;
SQL
  q -f "$T/a.sql" >"$T/a.log" 2>&1 & a=$!
  for _ in $(seq 1 200); do
    [ -e "$T/ready" ] && break
    kill -0 "$a" 2>/dev/null || break
    sleep 0.05
  done
  if [ ! -e "$T/ready" ]; then cat "$T/a.log"; return 1; fi
  q -f "$T/b.sql" >"$T/b.log" 2>&1 & b=$!
  for _ in $(seq 1 200); do
    if [ "$(q -c "select exists(select from pg_stat_activity b join pg_stat_activity a on a.pid=any(pg_blocking_pids(b.pid)) where b.datname=current_database() and a.datname=current_database() and b.application_name='diary_contract_b' and a.application_name='diary_contract_a')")" = t ]; then
      waiting=1; break
    fi
    kill -0 "$b" 2>/dev/null || break
    sleep 0.05
  done
  touch "$T/release"
  wait "$a" || { cat "$T/a.log"; return 1; }; a=""
  wait "$b" || { cat "$T/b.log"; return 1; }; b=""
  if [ "$waiting" != 1 ]; then echo "not ok - no observed overlapping lock: $label"; return 1; fi
  if [ -n "$answer" ]; then grep -Fxq "$answer" "$T/a.log"; grep -Fxq "$answer" "$T/b.log"; fi
  echo "ok - $label (observed concurrent row-lock wait)"
}
race 'same diary request revision' "$(login "$owner") select public.camp_diary_write('$camp',7,'$req','correct','{\"reason\":\"Synthetic concurrent correction\"}')" 8
[ "$(q -c "select revision from diary.books where camp='$camp'")" = 8 ]
[ "$(q -c "select count(*) from diary.audit where camp='$camp' and request='$req'")" = 1 ]
[ "$(q -c "select count(*) from diary.publications where camp='$camp'")" = 2 ]
race 'same guest consent without duplicate' "$(login "$guardian") select public.camp_diary_consent('$guest',true)" ''
[ "$(q -c "select count(*) from diary.preferences where participant='$guest' and account='$guardian' and enabled")" = 1 ]
[ "$(q -c "select count(*) from diary.outbox where camp='$camp'")" = 2 ]
race 'ordinary lease renewal same token' "set role service_role; select public.renew_notifications('$ordinary','$token')" t
race 'diary lease renewal same token' "set role service_role; select public.renew_notifications_v2('$diary','$token',9051014)" t
[ "$(q -c "select count(*) from public.notifications where id in ('$ordinary','$diary') and claim_token='$token' and state='pending'")" = 2 ]
[ "$(q -c "select count(*) from diary.outbox where camp='$camp'")" = 2 ]
# 0420: владелец и администратор с одной прочитанной ревизией оценивают одного ребёнка в пересекающихся транзакциях.
admin=$(id 12); child=$(id 50)
q -c "insert into public.users(id,telegram_id,club_id,is_admin,display_name) values ('$admin',9051012,'$(id 1)',true,'Synthetic admin')"
q -c "$(login "$owner") select public.camp_diary_write('$camp',8,'$(id 91)','publish','{\"acknowledge_warnings\":true}')" >/dev/null
q -c "update diary.books set phase='draft' where camp='$camp'"
nom=$(q -c "select id from diary.categories where camp='$camp' order by seq offset 1 limit 1")
who="set role authenticated; select set_config('request.jwt.claim.sub',case current_setting('application_name') when 'diary_contract_a' then '$owner' else '$admin' end,false);"
race 'two authors score one child from the same revision' "$who select public.camp_diary_write('$camp',9,gen_random_uuid(),'score',jsonb_build_object('subject','$child','nomination','$nom','day','2025-01-02','value',4))" ''
[ "$(q -c "select count(*) from diary.marks where camp='$camp' and nomination='$nom' and value=4")" = 2 ]
[ "$(q -c "select revision from diary.books where camp='$camp'")" = 11 ]
echo "ok - diary writes, consent and both renewals preserve their distinct concurrency contracts"
