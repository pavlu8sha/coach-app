#!/usr/bin/env bash
# 0351 (#723): exact guarded predecessors, clean rollback/reapply, and refusal after use.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}_w723"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
q() { $PSQL -Xq -v ON_ERROR_STOP=1 -At -d "$DB" "$@"; }
st() { q -f db/ops/preflight.sql | awk -F'|' '$1 == "0351_service_waive" {print $3}'; }
migration=db/migrations/0351_service_waive.sql
rollback=db/ops/rollback-0351-service-waive.sql
assert_stage() {
  local actual
  actual=$(st)
  [[ "$actual" == "$1" ]] || { echo "not ok - $2: $actual, expected $1"; exit 1; }
  echo "ok - $2"
}
expect_refusal() {
  local out
  if out=$(q -f "$1" 2>&1); then echo "not ok - $3 unexpectedly succeeded"; exit 1; fi
  [[ "$out" == *"$2"* ]] || { echo "not ok - $3: unexpected refusal: $out"; exit 1; }
  echo "ok - $3"
}
# No DROP of a pre-existing database, including on setup failure.
$PSQL -Xq -v ON_ERROR_STOP=1 -d postgres -c "create database \"$DB\""
trap '$PSQL -Xq -d postgres -c "drop database \"$DB\""' EXIT
q -f db/tests/setup_local.sql
q -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role" \
  -c "alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role"
for f in db/migrations/*.sql; do
  [[ "$f" =~ /(0435|0436|0474|0475)_ ]] && continue # требуют 0422, она пропускается ниже
  [[ "$f" == "$migration" ]] && continue
  # 0406 переписывает parent_dues поверх тела 0351 и без 0351 не применяется; её отдельно проверяет rls_guest_visit_waived_debt_test.sql.
  [[ "$f" == db/migrations/0406_guest_visit_waived_debt.sql ]] && continue
  # 0479 правит те же parent_dues; проверяется в migration_0479_club_event_refunds.sh.
  # 0484 дополняет функции 0479.
  [[ "$f" =~ /(0479|0484)_ ]] && continue
  # Пакет второго клуба (#1236) пересоздаёт функции, тела которых 0351 сверяет дословно: в проде он применяется после 0351. 0388, 0421-0423, 0425, 0429, 0430, 0439, 0440 и 0486 (месяц в паспорте клуба 0359) идут после пакета.
  [[ "$f" =~ /(0359|036[01237]|0368|037[6-9]|038[0-4]|0387|0388|0421|0422|0423|0425|0429|0430|0431|0432|0439|0440|0446|0447|0450|0451|0452|0455|0457|0461|0462|0463|0486|0491)_ ]] && continue
  q -f "$f" >/dev/null 2>&1 || { echo "not ok - failed to prepare $f"; exit 1; }
done

assert_stage NOT_APPLIED "0351 not applied before the guarded migration"
q -c "alter function public.booking_board() set search_path = public, pg_temp"
expect_refusal "$migration" "0351: required RPC contract differs" "changed predecessor metadata prevents installation"
assert_stage NOT_APPLIED "failed migration left no partial waiver schema"
q -c "alter function public.booking_board() set search_path = public"
q -f "$migration"
assert_stage APPLIED "0351 private schema is applied"

# Detect overexposure and prove the old compatibility projection is not the real waiver store.
q -c "grant select on owner_private.extra_waivers to authenticated"
assert_stage NOT_APPLIED "preflight rejects direct access to private waiver rows"
q -c "revoke select on owner_private.extra_waivers from authenticated"
assert_stage APPLIED "waiver ACL repaired"
q -f "$rollback"
assert_stage NOT_APPLIED "rollback succeeds with no waiver activity"
q -f "$migration"
assert_stage APPLIED "guarded reapplication succeeds"

q <<'SQL'
insert into clubs(id,name) values ('00000000-0000-0000-0000-00007231c001','Synthetic waiver club');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 ('00000000-0000-0000-0000-00007231a001',972311,'Synthetic admin',true,'00000000-0000-0000-0000-00007231c001');
insert into players(id,club_id,full_name,status) values
 ('00000000-0000-0000-0000-00007231d001','00000000-0000-0000-0000-00007231c001','Synthetic player','active');
insert into extra_sessions(id,club_id,starts_on,amount,place) values
 ('00000000-0000-0000-0000-00007231f001','00000000-0000-0000-0000-00007231c001','2026-11-10',30,'Synthetic venue');
insert into extra_bookings(session_id,player_id) values
 ('00000000-0000-0000-0000-00007231f001','00000000-0000-0000-0000-00007231d001');
select set_config('role','authenticated',false),set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00007231a001","role":"authenticated"}',false);
select extra_waive('00000000-0000-0000-0000-00007231f001','00000000-0000-0000-0000-00007231d001','individual','Synthetic note');
SQL
expect_refusal "$rollback" "0351: rollback refused after waiver activity" "rollback cannot erase an active waiver"
q <<'SQL'
select set_config('role','authenticated',false),set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-00007231a001","role":"authenticated"}',false);
select extra_set_paid('00000000-0000-0000-0000-00007231f001','00000000-0000-0000-0000-00007231d001',false);
SQL
[[ $(q -c "select (select count(*) from owner_private.extra_waivers) || '|' || (select count(*) from owner_private.service_waiver_audit)") == '0|2' ]] || exit 1
expect_refusal "$rollback" "0351: rollback refused after waiver activity" "rollback cannot erase audit history even after undo"
expect_refusal db/ops/rollback-0240-owner-foundation.sql "rollback 0240 refused: 0351 objects exist" "legacy owner rollback cannot erase private waiver history"
expect_refusal db/ops/rollback-0200-pay-per-visit.sql "rollback 0200 refused: 0351 objects exist" "legacy visit rollback cannot detach private waiver history"
[[ $(q -c "select count(*) from owner_private.service_waiver_audit where detail->>'comment' = 'Synthetic note'") == 2 ]] || {
  echo "not ok - private audit text changed after rollback attempts"; exit 1;
}
echo "ok - both historical copies of the waiver note survived legacy rollbacks"
assert_stage APPLIED "schema stayed applied after all refusals"
