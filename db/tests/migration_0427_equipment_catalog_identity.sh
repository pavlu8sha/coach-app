#!/usr/bin/env bash
# Disposable local clone only. Never run against a remote PostgreSQL server.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,45}$ ]] || exit 2
RB="${DB}_0427proof"
created=0
cleanup() { if [ "$created" = 1 ]; then $PSQL -q -d postgres -c "drop database \"$RB\"" >/dev/null; fi; }
trap cleanup EXIT
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "create database \"$RB\" template \"$DB\""
created=1
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$RB" "$@"; }
pf() { q -f db/ops/preflight.sql | awk -F'|' '$1=="0427_equipment_catalog_identity" {print $3}'; }
identity() { q -f db/ops/backup-equipment-identity-state.sql; }
initial=$(identity)
[[ "$initial" == PRESENT\|* ]]
[[ "$(pf)" == APPLIED ]]
q -c 'grant execute on function public.equipment_catalog_identity(uuid,uuid) to service_role'
[[ "$(pf)" == UNKNOWN ]]
q -c 'revoke execute on function public.equipment_catalog_identity(uuid,uuid) from service_role'
[[ "$(pf)" == APPLIED ]]
q -f db/ops/rollback-0427-equipment-catalog-identity.sql
[[ "$(pf)" == NOT_APPLIED ]]
[[ "$(identity)" == "$initial" ]]
q -c 'create table public.equipment_product_photos(product_id uuid)'
if q -f db/migrations/0427_equipment_catalog_identity.sql >/dev/null 2>&1; then
  echo 'not ok - 0427 accepted unexpected photo table'; exit 1
fi
[[ "$(pf)" == NOT_APPLIED ]]
q -c 'drop table public.equipment_product_photos'
q -f db/migrations/0427_equipment_catalog_identity.sql
[[ "$(pf)" == APPLIED ]]
[[ "$(identity)" == "$initial" ]]
out=$(q -f db/tests/rls_equipment_catalog_identity_test.sql)
if grep -Eq 'not ok|Looks like you (failed|planned)' <<<"$out"; then echo "$out"; exit 1; fi
echo 'ok - 0427 rollback, ACL drift, old-photo refusal and identity digest unchanged'
