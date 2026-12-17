#!/usr/bin/env bash
# #700 PR-1: two saves against the same snapshot, local synthetic fixtures only.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
case "$DB" in *[!a-zA-Z0-9_]*) echo 'fixture database required' >&2; exit 2;; esac
local_db_guard "$PSQL" || exit 2
q() { $PSQL -qAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
c=70010000-0000-0000-0000-000000000c01; a=70010000-0000-0000-0000-000000000a01
p1=70010000-0000-0000-0000-000000000d01; p2=70010000-0000-0000-0000-000000000d02
s=70010000-0000-0000-0000-000000000001; barrier=70010030
q <<SQL
insert into clubs (id,name) values ('$c','Конкурентные отметки 700');
insert into users (id,telegram_id,display_name,club_id,is_admin) values ('$a',7001030,'Админ теста','$c',true);
insert into players (id,club_id,full_name) values ('$p1','$c','Первый'),('$p2','$c','Второй');
insert into individual_sessions (id,club_id,starts_at,external_id) values ('$s','$c',localtimestamp-interval '2 days','batch-700-concurrency');
insert into individual_bookings (session_id,player_id,amount) values ('$s','$p1',50),('$s','$p2',50);
SQL
as_admin() { printf "set role authenticated; set request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}';\n" "$a"; }
before=$({ as_admin; printf "select jsonb_agg(jsonb_build_object('player_id',player_id,'version',version,'was',true)) from training_attendance_snapshot('ind','%s');\n" "$s"; } | q)
other=$({ as_admin; printf "select jsonb_agg(jsonb_build_object('player_id',player_id,'version',version,'was',false)) from training_attendance_snapshot('ind','%s');\n" "$s"; } | q)
(
  { as_admin; cat <<SQL
begin;
select count(*) from training_attendance_save_batch('ind','$s','$before');
select pg_advisory_xact_lock($barrier);
select pg_sleep(2);
commit;
SQL
  } | q >"$t/first" 2>&1
) & first=$!
ready=false
for _ in {1..75}; do
  if [[ $(q -c "select exists(select 1 from pg_locks where locktype='advisory' and objid=$barrier and granted)") == t ]]; then
    ready=true; break
  fi
  sleep .04
done
if [[ $ready != true ]]; then wait "$first" || cat "$t/first"; echo 'not ok - attendance transaction barrier' >&2; exit 1; fi
if { as_admin; printf "\\set VERBOSITY verbose\nset statement_timeout='8s'; select count(*) from training_attendance_save_batch('ind','%s','%s');\n" "$s" "$other"; } | q >"$t/second" 2>&1; then
  wait "$first"; echo 'not ok - stale batch overwrote first confirmation' >&2; exit 1
fi
wait "$first" || { cat "$t/first"; exit 1; }
grep -q '40001: attendance snapshot conflict' "$t/second" || { cat "$t/second"; exit 1; }
state=$(q -c "select count(*) from individual_bookings where session_id='$s' and attended")
[[ $state == 2 ]] || { echo 'not ok - partial attendance overwrite' >&2; exit 1; }
echo 'ok - concurrent same-snapshot attendance batches applied one whole transaction only'
