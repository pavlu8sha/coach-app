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
select player_manual_telegram_contact('$PL','confirm','SyntheticOfflineParent',true);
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
select player_manual_telegram_contact('$PL','confirm','SyntheticOfflineParent',true)->>'state';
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
