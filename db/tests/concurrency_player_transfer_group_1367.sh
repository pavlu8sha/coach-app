#!/usr/bin/env bash
# Ordinary concurrent app actions on a clone of the local synthetic test DB.
set -euo pipefail
cd "$(dirname "$0")/../.."
src=${DB_NAME:-kickstart_test}
PSQL=${PSQL:-psql}
[[ "$src" =~ ^[A-Za-z_][A-Za-z0-9_]{0,42}$ ]] || exit 2
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
# GitHub passes a psql command and arguments, not a one-word executable.
# Keep the local-DB guard above and do not interpret shell syntax.
read -r -a psql_args <<< "$PSQL"
(( ${#psql_args[@]} > 0 )) || exit 2
d="${src}_pt_${BASHPID}"; tmp=$(mktemp -d)
worker=
q() { "${psql_args[@]}" -XqAt -v ON_ERROR_STOP=1 -d "$d" "$@"; }
maint() { "${psql_args[@]}" -XqAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
cleanup() {
  if [[ -n "$worker" ]]; then kill "$worker" 2>/dev/null || true; wait "$worker" 2>/dev/null || true; fi
  maint -c "drop database if exists \"$d\" with (force)" >/dev/null
  rm -rf -- "$tmp"
}
trap cleanup EXIT
maint -c "create database \"$d\" template \"$src\""
club=d1000000-0000-0000-0000-000000000001
a=d1000000-0000-0000-0000-000000000002
b=d1000000-0000-0000-0000-000000000003
p=d1000000-0000-0000-0000-000000000004
p2=d1000000-0000-0000-0000-000000000005
u1=d1000000-0000-0000-0000-000000000006
u2=d1000000-0000-0000-0000-000000000007
request=d1000000-0000-0000-0000-000000000008
auth() { printf "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"%s\",\"role\":\"authenticated\"}',false) is not null;\n" "$1"; }
q <<SQL
insert into clubs(id,name) values ('$club','Synthetic transfer club');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 ('$u1',28661001,'Synthetic operator 1',true,'$club'),('$u2',28661002,'Synthetic operator 2',true,'$club');
insert into groups(id,club_id,name) values ('$a','$club','U9-X'),('$b','$club','U12-X');
insert into players(id,club_id,group_id,full_name,status) values
 ('$p','$club','$a','Synthetic ledger player','active'),('$p2','$club','$a','Synthetic profile player','active');
insert into subscriptions(player_id,group_id,month,amount_due)
 select p,'$a',date_trunc('month',tbilisi_day(now()))::date,165 from (values ('$p'::uuid),('$p2'::uuid)) f(p);
SQL
preview() {
  { auth "$u1"; printf "select public.player_transfer_group('%s','%s',null,false)->'expectation';\n" "$1" "$b"; } | q | tail -n 1
}
writer_ready() {
  local app=$1
  for (( i=0; i<80; i++ )); do
    if [[ "$(q -c "select exists(select 1 from pg_stat_activity where datname=current_database() and application_name='$app' and wait_event='PgSleep')")" == t ]]; then
      return
    fi
    sleep 0.05
  done
  cat "$tmp/writer.log" >&2
  return 1
}
stale_wait() {
  local app=$1 code=$2 reader seen=false
  shift 2
  PGAPPNAME="$app" "${psql_args[@]}" -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$d" "$@" > "$tmp/reader.log" 2>&1 &
  reader=$!
  for ((i=0; i<60; i++)); do
    if [[ "$(q -c "select exists(select 1 from pg_stat_activity where datname=current_database() and application_name='$app' and cardinality(pg_blocking_pids(pid))>0)")" == t ]]; then
      seen=true
      break
    fi
    sleep 0.04
  done
  if wait "$reader"; then echo 'not ok - a concurrent stale request unexpectedly succeeded'; return 1; fi
  test "$seen" = true
  grep -F "40001: $code" "$tmp/reader.log" >/dev/null || { cat "$tmp/reader.log"; return 1; }
  wait "$worker"
  worker=
}
snap=$(preview "$p")
[[ -n "$snap" ]]
{
  auth "$u2"
  cat <<SQL
begin;
select public.payment_add('$request','$p',75,public.tbilisi_day(now()),'Перевод',date_trunc('month',public.tbilisi_day(now()))::date);
select pg_sleep(3);
commit;
SQL
} > "$tmp/charge.sql"
{
  auth "$u1"
  cat <<SQL
select public.player_transfer_group('$p','$b',null,true,:'snapshot'::jsonb);
SQL
} > "$tmp/stale-transfer.sql"
PGAPPNAME=pt1367_charge q -f "$tmp/charge.sql" > "$tmp/writer.log" 2>&1 & worker=$!
writer_ready pt1367_charge
stale_wait pt1367_confirm PLAYER_TRANSFER_PREVIEW_STALE -v "snapshot=$snap" -f "$tmp/stale-transfer.sql"
[[ "$(q -c "select ((select group_id from players where id='$p')='$a' and (select group_id from subscriptions where player_id='$p')='$a' and (select count(*) from player_group_history where player_id='$p')=1 and (select count(*) from payments where player_id='$p' and amount=75)=1)")" == t ]]
echo 'ok - transfer waits for concurrent canonical payment, reports stale, and leaves the committed payment/history/group intact'

s2=$(preview "$p2")
{
  auth "$u1"
  cat <<SQL
begin;
select public.player_transfer_group('$p2','$b',null,true,:'snapshot'::jsonb);
select pg_sleep(3);
commit;
SQL
} > "$tmp/move.sql"
{
  auth "$u2"
  cat <<SQL
select public.player_save_group_checked('$p2',null,
  jsonb_build_object('full_name','Stale name edit','group_id','$a','birth_date',null,'status','active'),'{}'::jsonb,'$a');
SQL
} > "$tmp/stale-profile.sql"
PGAPPNAME=pt1367_move q -v "snapshot=$s2" -f "$tmp/move.sql" > "$tmp/writer.log" 2>&1 & worker=$!
writer_ready pt1367_move
stale_wait pt1367_profile PLAYER_GROUP_CHANGED -f "$tmp/stale-profile.sql"
[[ "$(q -c "select ((select group_id from players where id='$p2')='$b' and (select full_name from players where id='$p2')='Synthetic profile player' and (select group_id from subscriptions where player_id='$p2')='$b' and (select count(*) from player_group_history where player_id='$p2')=2)")" == t ]]
echo 'ok - ordinary profile save waits on concurrent transfer and cannot revert the group/month or alter the name'

# In this same clone there is now real committed synthetic transfer and ledger
# 0428 меняет пояс в функциях перевода, а откат 0364 узнает только точные тела: сначала снимается 0428 (порядок от новых к старым).
if [ "$(q -Atc "select to_regprocedure('public.club_tz()') is not null")" = t ]; then
  q -c "update public.club_profile set time_zone = 'Asia/Tbilisi' where time_zone <> 'Asia/Tbilisi'"
  q -f db/ops/rollback-0428-club-time-zone.sql
fi
# state: a contract rollback must leave every byte of these rows alone.
state() {
  q -c "select jsonb_build_array(
   (select jsonb_agg(to_jsonb(z) order by z.id) from players z where z.id in ('$p','$p2')),
   (select jsonb_agg(to_jsonb(z) order by z.id) from subscriptions z where z.player_id in ('$p','$p2')),
   (select jsonb_agg(to_jsonb(z) order by z.id) from payments z where z.player_id in ('$p','$p2')),
   (select jsonb_agg(to_jsonb(z) order by z.id) from player_group_history z where z.player_id in ('$p','$p2')))"
}
before=$(state)
q -f db/ops/rollback-0401-transfer-next-month-subscription.sql  # 0401 дополняет тело 0364: сначала ее откат
q -f db/ops/rollback-0364-player-transfer-group.sql
[[ "$(state)" == "$before" ]]
[[ "$(q -c "select to_regprocedure('public.player_transfer_group(uuid,uuid,date,boolean,jsonb)') is null and to_regprocedure('public.player_save_group_checked(uuid,uuid,jsonb,jsonb,uuid,boolean)') is null and to_regprocedure('public.player_save(uuid,uuid,jsonb,jsonb)') is not null")" == t ]]
echo 'ok - 0364 contract rollback preserves exact committed history, payments, subscriptions and players'
