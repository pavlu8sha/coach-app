#!/usr/bin/env bash
# #846: concurrent lifecycle changes are serialized with the app's result/deletion requests.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"; PSQL="${PSQL:-psql}"
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
case "$DB" in *[!a-zA-Z0-9_]*) echo 'fixture database name required' >&2; exit 2;; esac
local_db_guard "$PSQL" || exit 2
q() { $PSQL -qAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
C=84600000-0000-0000-0000-000000000091
A=84600000-0000-0000-0000-000000000092
P=84600000-0000-0000-0000-000000000093
X=84600000-0000-0000-0000-000000000094
Y=84600000-0000-0000-0000-000000000095
q <<SQL
insert into clubs (id,name) values ('$C','Concurrency fixture');
insert into users (id,telegram_id,display_name,is_admin,club_id) values ('$A',9984601,'Fixture admin',true,'$C');
insert into players (id,club_id,full_name,status) values ('$P','$C','Fixture player','active');
insert into matches (id,club_id,team,kind,played_on,lifecycle_status,starts_at) values
 ('$X','$C','Published','friendly',current_date,'published',now()+interval '2 days'),
 ('$Y','$C','Draft','friendly',current_date,'draft',now()+interval '2 days');
insert into match_invitations (match_id,club_id,player_id) values ('$Y','$C','$P');
SQL
run_as() { { printf "set role authenticated;\nset request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}';\n" "$A"; printf '%s\n' "$1"; } | q; }
race() {
  local mark="$1" first="$2" second="$3" message="$4"
  run_as "begin; select $first; select pg_advisory_xact_lock($mark); select pg_sleep(0.9); commit;" >"$T/first-$mark" 2>&1 & local changer=$!
  local ready=0
  for _ in {1..20}; do
    if [[ "$(q -c "select not pg_try_advisory_xact_lock($mark)")" = t ]]; then ready=1; break; fi
    sleep .03
  done
  test "$ready" = 1 || { cat "$T/first-$mark"; wait "$changer" || true; return 1; }
  if run_as "select $second;" >"$T/second-$mark" 2>&1; then
    cat "$T/second-$mark"; wait "$changer"; return 1
  fi
  wait "$changer"
  grep -q "$message" "$T/second-$mark" || { cat "$T/second-$mark"; return 1; }
}
race 84603021 "public.match_rsvp_cancel('$X','fixture')" "public.set_match_technical('$X',true)" 'match is cancelled'
test "$(q -c "select lifecycle_status || '|' || technical::text from matches where id='$X'")" = 'cancelled|false'
echo 'ok - technical result waits for cancellation and cannot modify the cancelled match'
race 84603022 "public.match_rsvp_publish('$Y')" "public.delete_match('$Y')" 'published match cannot be deleted'
test "$(q -c "select lifecycle_status from matches where id='$Y'")" = 'published'
test "$(q -c "select count(*) from match_invitations where match_id='$Y'")" = 1
echo 'ok - deletion waits for publication and leaves invitations intact'
