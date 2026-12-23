#!/usr/bin/env bash
# Synthetic post-migration CI: legitimate admin link approval and manual contact confirmation serialize.
set -euo pipefail
DB="${DB_NAME:?test database is required}"
PSQL="${PSQL:-psql}"
# Only a plain disposable test database; no connection strings or shared app DB names.
[[ "$DB" =~ ^([[:alnum:]]+_)*test(_[[:alnum:]]+)*$ ]] || { echo "Refusing non-test DB_NAME" >&2; exit 2; }
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
local_db_guard "$PSQL" || exit 2
[[ "${PGHOST:-}${PGHOSTADDR:-}" != *,* ]] || { echo "Refusing multiple PostgreSQL hosts" >&2; exit 2; }

# Runner contract: executable followed by whitespace-separated connection flags, not shell syntax.
IFS=$' \t\n' read -r -a psql_args <<< "$PSQL"
[[ ${#psql_args[@]} -gt 0 && "$PSQL" != *$'\n'* ]] || { echo "Invalid PSQL command" >&2; exit 2; }
for ((i=1; i<${#psql_args[@]}; i++)); do
  case "${psql_args[i]}" in
    -h|--host|-U|--username|-p|--port)
      ((i+=1))
      [[ ${psql_args[i]:-} && "${psql_args[i]}" != -* && "${psql_args[i]}" != *,* ]] || { echo "Invalid PSQL connection option" >&2; exit 2; } ;;
    --host=*|--username=*|--port=*|-h?*|-U?*|-p?*)
      [[ "${psql_args[i]}" != *,* ]] || { echo "Invalid PSQL connection option" >&2; exit 2; } ;;
    *) echo "Unsupported PSQL option" >&2; exit 2 ;;
  esac
done
q() { "${psql_args[@]}" -X -qAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
work="$(mktemp -d)"
a= b=
cleanup() {
  touch "$work/proceed"
  if [[ -n "$a" ]]; then wait "$a" || true; fi
  if [[ -n "$b" ]]; then wait "$b" || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
CL=00000000-0000-0000-0000-006990000001
GP=00000000-0000-0000-0000-006990000002
AD=00000000-0000-0000-0000-006990000003
GU=00000000-0000-0000-0000-006990000004
PL=00000000-0000-0000-0000-006990000005
RQ=00000000-0000-0000-0000-006990000006
q <<SQL
insert into clubs(id,name) values ('$CL','Synthetic 699 CI');
insert into groups(id,club_id,name) values ('$GP','$CL','Synthetic 699 Group');
insert into users(id,telegram_id,is_admin,club_id,telegram_username) values
  ('$AD',699310001,true,'$CL',null),('$GU',699310002,false,'$CL','SyntheticLinkedParent');
insert into players(id,club_id,group_id,full_name,status) values
  ('$PL','$CL','$GP','Synthetic 699 Player','active');
insert into consent_versions(version,coach_contacts) values ('699-lock-fixture',true);
insert into link_requests(id,user_id,player_id,status,consent_version,consent_given_at)
 values ('$RQ','$GU','$PL','pending','699-lock-fixture',now());
begin;
select set_config('request.jwt.claims','{"sub":"$AD","role":"authenticated"}',true);
set local role authenticated;
select player_manual_telegram_contact('$PL','$CL','confirm','SyntheticOfflineParent',true,player_manual_telegram_contact('$PL','$CL','status')->>'source_version');
commit;
SQL

# Pause after taking the normal approval row lock, then let the actual approval RPC complete.
PGAPPNAME=synthetic_699_approval q > "$work/approval" 2>&1 <<SQL &
begin;
set local statement_timeout = '8s';
select id from players where id='$PL' for update;
\! touch "$work/locked"
\! timeout 8 bash -c 'while [[ ! -f "$work/proceed" ]]; do sleep 0.05; done'
select set_config('request.jwt.claims','{"sub":"$AD","role":"authenticated"}',true);
set local role authenticated;
select decide_link('$RQ',true);
commit;
SQL
a=$!
for ((i=0;i<100;i++)); do [[ ! -f "$work/locked" ]] || break; sleep 0.05; done
[[ -f "$work/locked" ]] || { cat "$work/approval"; exit 1; }

PGAPPNAME=synthetic_699_confirmation q > "$work/confirmation" 2>&1 <<SQL &
begin;
set local statement_timeout = '8s';
select set_config('request.jwt.claims','{"sub":"$AD","role":"authenticated"}',true);
set local role authenticated;
select player_manual_telegram_contact('$PL','$CL','confirm','SyntheticOfflineParent',true,player_manual_telegram_contact('$PL','$CL','status')->>'source_version')->>'state';
commit;
SQL
b=$!
waiting=f
for ((i=0;i<100;i++)); do
  waiting="$(q -c "select exists(select 1 from pg_stat_activity where application_name='synthetic_699_confirmation' and wait_event_type='Lock')")"
  [[ "$waiting" != t ]] || break
  sleep 0.05
done
[[ "$waiting" = t ]] || { cat "$work/confirmation"; exit 1; }
touch "$work/proceed"
wait "$a" || { cat "$work/approval" "$work/confirmation"; exit 1; }; a=
wait "$b" || { cat "$work/approval" "$work/confirmation"; exit 1; }; b=
grep -qx blocked "$work/confirmation"
[[ "$(q -c "select status from link_requests where id='$RQ'")" = approved ]]
[[ "$(q -c "select (username is null and revoked_at is not null and guardian_user_id='$GU') from player_manual_telegram where player_id='$PL'")" = t ]]
echo 'ok - #699: approval and manual confirmation serialize; stale offline contact is not resurrected'

# Use the actual linked account now; no Telegram request is made.
actor_q() {
  q <<SQL
begin;
set local statement_timeout='8s';
select set_config('request.jwt.claims','{"sub":"$AD","role":"authenticated"}',true);
set local role authenticated;
$1
commit;
SQL
}
reconfirm() {
  [[ "$(actor_q "select player_manual_telegram_contact('$PL','$CL','confirm','SyntheticLinkedParent',true,player_manual_telegram_contact('$PL','$CL','status')->>'source_version')->>'state';" | tail -n 1)" = ready ]]
}
# Exercise both lock orders with the real RPC, and prove the follower actually
# waits on a lock rather than simply starting later.
for first in revoke open; do
  reconfirm
  rm -f "$work/locked" "$work/proceed"
  if [[ "$first" = revoke ]]; then
    second=open
    expected_first='revoked:'
    expected_second='revoked:'
  else
    second=revoke
    expected_first='ready:SyntheticLinkedParent'
    expected_second='revoked:'
  fi
  PGAPPNAME=synthetic_699_first q > "$work/first" 2>&1 <<SQL &
begin;
set local statement_timeout='12s';
select set_config('request.jwt.claims','{"sub":"$AD","role":"authenticated"}',true);
set local role authenticated;
select (r->>'state')||':'||coalesce(r->>'username','') from player_manual_telegram_contact('$PL','$CL','$first') r;
\! touch "$work/locked"
\! timeout 10 bash -c 'while [[ ! -f "$work/proceed" ]]; do sleep 0.05; done'
commit;
SQL
  a=$!
  for ((i=0;i<100;i++)); do [[ ! -f "$work/locked" ]] || break; sleep 0.05; done
  [[ -f "$work/locked" ]] || { cat "$work/first"; exit 1; }
  PGAPPNAME=synthetic_699_second actor_q "select (r->>'state')||':'||coalesce(r->>'username','') from player_manual_telegram_contact('$PL','$CL','$second') r;" > "$work/second" 2>&1 &
  b=$!
  waiting=f
  for ((i=0;i<100;i++)); do
    waiting="$(q -c "select exists(select 1 from pg_stat_activity where application_name='synthetic_699_second' and wait_event_type='Lock')")"
    [[ "$waiting" != t ]] || break
    sleep 0.05
  done
  [[ "$waiting" = t ]] || { cat "$work/first" "$work/second"; exit 1; }
  touch "$work/proceed"
  wait "$a" || { cat "$work/first" "$work/second"; exit 1; }; a=
  wait "$b" || { cat "$work/first" "$work/second"; exit 1; }; b=
  grep -qx "$expected_first" "$work/first"
  grep -qx "$expected_second" "$work/second"
  [[ "$(q -c "select username is null and revoked_at is not null from player_manual_telegram where player_id='$PL'")" = t ]]
  echo "ok - #699: $first then $second wait and serialize without deadlock"
done

# Future document activation without any intervening mutation. All read/accept
# steps are separate transactions, since canonical consent uses transaction time.
DA=00000000-0000-0000-0000-006990000007
DB_FUTURE=00000000-0000-0000-0000-006990000008
q <<SQL
insert into club_settings(club_id,key,scope,value) values ('$CL','consent.mode','','all');
insert into consent_doc_versions(id,consent_type,version,effective_from,coach_contacts)
 values ('$DA','data_processing','699-clock-current',clock_timestamp()-interval '1 second',true);
begin;
select set_config('request.jwt.claims','{"sub":"$GU","role":"authenticated"}',true);
set local role authenticated;
select accept_consent('$PL','data_processing','$DA');
commit;
SQL
reconfirm
ticket="$(actor_q "select player_manual_telegram_contact('$PL','$CL','status')->>'source_version';" | tail -n 1)"
[[ "$ticket" =~ ^[0-9a-f]{64}$ ]]
q -c "insert into consent_doc_versions(id,consent_type,version,effective_from,coach_contacts) values ('$DB_FUTURE','data_processing','699-clock-future',clock_timestamp()+interval '10 seconds',true)"
[[ "$(actor_q "select player_manual_telegram_contact('$PL','$CL','open')->>'username';" | tail -n 1)" = SyntheticLinkedParent ]]
[[ "$(q -c "select public.consent_current_version('data_processing')")" = "$DA" ]]
q -c "select pg_sleep(greatest(0,extract(epoch from (effective_from-clock_timestamp())))+0.2) from consent_doc_versions where id='$DB_FUTURE'"
[[ "$(q -c "select public.consent_current_version('data_processing')")" = "$DB_FUTURE" ]]
[[ "$(actor_q "select (r->>'state')||':'||coalesce(r->>'username','') from player_manual_telegram_contact('$PL','$CL','open') r;" | tail -n 1)" = blocked: ]]
q <<SQL
begin;
select set_config('request.jwt.claims','{"sub":"$GU","role":"authenticated"}',true);
set local role authenticated;
select accept_consent('$PL','data_processing','$DB_FUTURE');
commit;
SQL
[[ "$(actor_q "select player_manual_telegram_contact('$PL','$CL','confirm','SyntheticLinkedParent',true,'$ticket')->>'state';" | tail -n 1)" = stale ]]
[[ "$(actor_q "select coalesce(player_manual_telegram_contact('$PL','$CL','open')->>'username','NO_ADDRESS');" | tail -n 1)" = NO_ADDRESS ]]
reconfirm
[[ "$(actor_q "select player_manual_telegram_contact('$PL','$CL','open')->>'username';" | tail -n 1)" = SyntheticLinkedParent ]]
echo 'ok - #699: future consent activation never reopens an old confirmation/ticket'


# Existing linked account is assigned to another club while a staff open waits.
# The source-version lock is acquired by its deferred trigger before commit.
CL_OTHER=00000000-0000-0000-0000-006990000009
q -c "insert into public.clubs(id,name) values ('$CL_OTHER','Synthetic 699 foreign club')"
ticket="$(actor_q "select player_manual_telegram_contact('$PL','$CL','status')->>'source_version';" | tail -n 1)"
rm -f "$work/locked" "$work/proceed"
PGAPPNAME=synthetic_699_club_change q > "$work/club-change" 2>&1 <<SQL &
begin;
set local statement_timeout='12s';
update public.users set club_id='$CL_OTHER' where id='$GU';
set constraints public.player_manual_telegram_username_changed immediate;
\! touch "$work/locked"
\! timeout 10 bash -c 'while [[ ! -f "$work/proceed" ]]; do sleep 0.05; done'
commit;
SQL
a=$!
for ((i=0;i<100;i++)); do [[ ! -f "$work/locked" ]] || break; sleep 0.05; done
[[ -f "$work/locked" ]] || { cat "$work/club-change"; exit 1; }
PGAPPNAME=synthetic_699_club_open actor_q "select (r->>'state')||':'||coalesce(r->>'username','') from player_manual_telegram_contact('$PL','$CL','open') r;" > "$work/club-open" 2>&1 &
b=$!
waiting=f
for ((i=0;i<100;i++)); do
  waiting="$(q -c "select exists(select 1 from pg_stat_activity where application_name='synthetic_699_club_open' and wait_event_type='Lock')")"
  [[ "$waiting" != t ]] || break
  sleep 0.05
done
[[ "$waiting" = t ]] || { cat "$work/club-change" "$work/club-open"; exit 1; }
touch "$work/proceed"
wait "$a" || { cat "$work/club-change" "$work/club-open"; exit 1; }; a=
wait "$b" || { cat "$work/club-change" "$work/club-open"; exit 1; }; b=
grep -qx blocked: "$work/club-open"
q -c "update public.users set club_id='$CL' where id='$GU'"
[[ "$(actor_q "select coalesce(player_manual_telegram_contact('$PL','$CL','open')->>'username','NO_ADDRESS');" | tail -n 1)" = NO_ADDRESS ]]
[[ "$(actor_q "select player_manual_telegram_contact('$PL','$CL','confirm','SyntheticLinkedParent',true,'$ticket')->>'state';" | tail -n 1)" = stale ]]
reconfirm
echo 'ok - #699: concurrent guardian club change blocks open; ABA requires fresh confirmation'

# An authoritative child binding that has already won the private source lock
# must block the waiting open; deletion cannot resurrect the address or ticket.
CHILD_PL=00000000-0000-0000-0000-006990000010
q -c "insert into public.players(id,club_id,group_id,full_name,status) values ('$CHILD_PL','$CL','$GP','Synthetic 699 child identity','active')"
q -c "update public.users set chosen_role='parent' where id='$GU'"
ticket="$(actor_q "select player_manual_telegram_contact('$PL','$CL','status')->>'source_version';" | tail -n 1)"
rm -f "$work/locked" "$work/proceed"
PGAPPNAME=synthetic_699_child_change q > "$work/child-change" 2>&1 <<SQL &
begin;
set local statement_timeout='12s';
insert into public.child_links(user_id,player_id) values ('$GU','$CHILD_PL');
set constraints public.player_manual_telegram_child_identity_changed immediate;
\! touch "$work/locked"
\! timeout 10 bash -c 'while [[ ! -f "$work/proceed" ]]; do sleep 0.05; done'
commit;
SQL
a=$!
for ((i=0;i<100;i++)); do [[ ! -f "$work/locked" ]] || break; sleep 0.05; done
[[ -f "$work/locked" ]] || { cat "$work/child-change"; exit 1; }
PGAPPNAME=synthetic_699_child_open actor_q "select (r->>'state')||':'||coalesce(r->>'username','') from player_manual_telegram_contact('$PL','$CL','open') r;" > "$work/child-open" 2>&1 &
b=$!
waiting=f
for ((i=0;i<100;i++)); do
  waiting="$(q -c "select exists(select 1 from pg_stat_activity where application_name='synthetic_699_child_open' and wait_event_type='Lock')")"
  [[ "$waiting" != t ]] || break
  sleep 0.05
done
[[ "$waiting" = t ]] || { cat "$work/child-open"; exit 1; }
touch "$work/proceed"
wait "$a" || { cat "$work/child-change" "$work/child-open"; exit 1; }; a=
wait "$b" || { cat "$work/child-change" "$work/child-open"; exit 1; }; b=
grep -qx blocked: "$work/child-open"
q -c "delete from public.child_links where user_id='$GU'"
[[ "$(actor_q "select coalesce(player_manual_telegram_contact('$PL','$CL','open')->>'username','NO_ADDRESS');" | tail -n 1)" = NO_ADDRESS ]]
[[ "$(actor_q "select player_manual_telegram_contact('$PL','$CL','confirm','SyntheticLinkedParent',true,'$ticket')->>'state';" | tail -n 1)" = stale ]]
reconfirm
echo 'ok - #699: concurrent child identity change blocks open; unlink requires fresh confirmation'
