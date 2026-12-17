#!/usr/bin/env bash
# Against a local throwaway DB only, as in concurrency_club_event_pay.sh.
set -euo pipefail
. scripts/lib/local-db-guard.sh
PSQL=${PSQL:-psql}; DB=${DB_NAME:-kickstart_test}
local_db_guard "$PSQL" || exit 2
# CI supplies PSQL with a local -h and -U, not just the binary path.
read -r -a psql_cmd <<< "$PSQL"
q() { "${psql_cmd[@]}" -XqAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
cl=00000000-0000-0000-0000-000000122801; staff=00000000-0000-0000-0000-000000122802
kid=00000000-0000-0000-0000-000000122803; ev=00000000-0000-0000-0000-000000122804
auth="set role authenticated; set request.jwt.claims='{\"sub\":\"$staff\",\"role\":\"authenticated\"}';"
q <<SQL
insert into clubs(id,name) values('$cl','Refund race test');
insert into users(id,telegram_id,display_name,is_admin,club_id) values ('$staff',98122800,'Test admin',true,'$cl');
insert into players(id,club_id,full_name,status) values('$kid','$cl','Test player','active');
insert into club_events(id,club_id,name,starts_on,base_price,status) values('$ev','$cl','Test event',current_date,135,'active');
insert into club_event_participants(event_id,player_id) values('$ev','$kid');
SQL
receipt=$(q -c "$auth select club_event_pay('$ev','$kid',135,'Перевод',tbilisi_day(now()),gen_random_uuid())->>'payment_id'")
req="$auth select club_event_record_refund('$ev','$kid','$receipt',90,'Перевод',tbilisi_day(now()),'Actual refund',"
log=$(mktemp -d); trap 'rm -f "$log/"*; rmdir "$log"' EXIT
pids=()
for i in 1 2 3 4; do (q -c "begin; $req gen_random_uuid()); select pg_sleep(0.2); commit;" >"$log/$i" 2>&1) & pids+=($!); done
wins=0; rejected=0; for i in 0 1 2 3; do
  if wait "${pids[$i]}"; then wins=$((wins+1)); elif grep -q 'refund exceeds remainder' "$log/$((i+1))"; then rejected=$((rejected+1)); else cat "$log/$((i+1))"; exit 1; fi
done
test "$wins/$rejected" = '1/3'
test "$(q -c "select count(*)||':'||sum(amount)::integer from service_payments where cancels='$receipt'")" = '1:-90'
echo 'ok - four concurrent 90 refunds on a 135 receipt produce only one operation'
# A distinct request of 45 must succeed once; four concurrent replays get one UUID.
key=00000000-0000-0000-0000-000000122805
req="$auth select club_event_record_refund('$ev','$kid','$receipt',45,'Перевод',tbilisi_day(now()),'Actual refund','$key');"
pids=()
for i in 1 2 3 4; do (q -c "$req" >"$log/replay$i") & pids+=($!); done
for pid in "${pids[@]}"; do wait "$pid"; done
test "$(cat "$log"/replay* |sort -u|wc -l)" -eq 1
test "$(q -c "select count(*)||':'||sum(amount)::integer from service_payments where cancels='$receipt'")" = '2:-135'
echo 'ok - four concurrent identical replays return one UUID; 135 refunded exactly once'
