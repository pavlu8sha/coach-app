#!/usr/bin/env bash
# #725: two concurrent cashier requests, only against the disposable local CI DB.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. "$(dirname "$0")/../../scripts/lib/local-db-guard.sh"
case "$DB" in *[!a-zA-Z0-9_]*) echo 'fixture database name required' >&2; exit 2;; esac
local_db_guard "$PSQL" || exit 2
q() { $PSQL -qAt -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
q <<'SQL'
insert into clubs (id,name) values ('72500000-0000-0000-0000-000000000099','Concurrency fixture');
insert into users (id,telegram_id,display_name,is_admin,club_id) values ('72500000-0000-0000-0000-000000000098',972501,'Concurrency fixture admin',true,'72500000-0000-0000-0000-000000000099');
insert into camps (id,club_id,name,starts_on,ends_on) values ('72500000-0000-0000-0000-000000000097','72500000-0000-0000-0000-000000000099','Concurrency fixture','2099-01-01','2099-01-08');
insert into camp_participants (id,camp_id,guest_name,amount,status) values ('72500000-0000-0000-0000-000000000096','72500000-0000-0000-0000-000000000097','Concurrency guest',1000,'registered');
SQL
fire() {
  q > "$2" <<SQL
set role authenticated;
set request.jwt.claims = '{"sub":"72500000-0000-0000-0000-000000000098","role":"authenticated"}';
begin;
select public.camp_pay('72500000-0000-0000-0000-000000000096',100,'payment','2026-10-01','cash',null,'$1');
select pg_sleep(0.2);
commit;
SQL
}
P='72500000-0000-0000-0000-000000000091'
fire "$P" "$T/same1" & a=$!
fire "$P" "$T/same2" & b=$!
wait "$a"; wait "$b"
cat "$T"/same*
test "$(grep -h -c '"duplicate": false' "$T"/same* | sort | tail -1)" = 1
test "$(grep -h '"duplicate": true' "$T"/same* | wc -l)" = 1
test "$(q -c "select count(*) from camp_payments where request_id = '$P'")" = 1
fire '72500000-0000-0000-0000-000000000092' "$T/distinct1" & a=$!
fire '72500000-0000-0000-0000-000000000093' "$T/distinct2" & b=$!
wait "$a"; wait "$b"
test "$(grep -h '"duplicate": false' "$T"/distinct* | wc -l)" = 2
test "$(q -c "select count(*) from camp_payments where participant_id = '72500000-0000-0000-0000-000000000096'")" = 3
echo 'ok - concurrent identical retry stores once; distinct keys store both amounts'
