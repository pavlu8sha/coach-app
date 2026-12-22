#!/usr/bin/env bash
# #700 PR-2: two match fee saves against the same snapshot, local synthetic fixtures only.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
case "$DB" in *[!a-zA-Z0-9_]*) echo 'fixture database required' >&2; exit 2;; esac
local_db_guard "$PSQL" || exit 2
q() { $PSQL -qAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
c=70071000-0000-0000-0000-000000000c01; a=70071000-0000-0000-0000-000000000a01
p1=70071000-0000-0000-0000-000000000d01; p2=70071000-0000-0000-0000-000000000d02; p3=70071000-0000-0000-0000-000000000d03
m=70071000-0000-0000-0000-000000000001; barrier=70071030
q <<SQL
insert into clubs (id,name) values ('$c','Конкурентный взнос 700');
insert into users (id,telegram_id,display_name,club_id,is_admin) values ('$a',7007130,'Админ теста','$c',true);
insert into players (id,club_id,full_name) values ('$p1','$c','Первый'),('$p2','$c','Второй'),('$p3','$c','Третий');
insert into matches (id,club_id,played_on,team,kind,lifecycle_status) values ('$m','$c',current_date,'U9','friendly','legacy');
insert into match_fees (match_id,player_id,amount) values ('$m','$p1',30),('$m','$p2',30);
SQL
as_admin() { printf "set role authenticated; set request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}';\n" "$a"; }
snap=$({ as_admin; printf "select jsonb_object_agg(player_id, due) from match_fees_list('%s');\n" "$m"; } | q)
(
  { as_admin; cat <<SQL
begin;
select match_fee_save('$m', array['$p3']::uuid[], 40, '$snap');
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
if [[ $ready != true ]]; then wait "$first" || cat "$t/first"; echo 'not ok - match fee transaction barrier' >&2; exit 1; fi
if { as_admin; printf "\\set VERBOSITY verbose\nset statement_timeout='8s'; select match_fee_save('%s', array['%s']::uuid[], 50, '%s');\n" "$m" "$p3" "$snap"; } | q >"$t/second" 2>&1; then
  wait "$first"; echo 'not ok - stale match fee save overwrote the first one' >&2; exit 1
fi
wait "$first" || { cat "$t/first"; exit 1; }
grep -q '40001: match fees changed' "$t/second" || { cat "$t/second"; exit 1; }
state=$(q -c "select count(*) filter (where amount = 40) || '/' || count(*) from match_fees where match_id='$m'")
[[ $state == 3/3 ]] || { echo "not ok - partial match fee state $state" >&2; exit 1; }
echo 'ok - concurrent same-snapshot match fee saves applied one whole transaction only'
