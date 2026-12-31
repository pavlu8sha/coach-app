#!/usr/bin/env bash
# Synthetic clone only: backfill, lock/concurrent writes, preflight and rollback.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
[[ "$DB" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,45}$ ]] || exit 2
RB="${DB}_0405proof"
T=$(mktemp -d)
created=0
cleanup() { if [ "$created" = 1 ]; then $PSQL -q -d postgres -c "drop database \"$RB\"" >/dev/null; fi; rm -rf "$T"; }
trap cleanup EXIT
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "create database \"$RB\" template \"$DB\""
created=1
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$RB" "$@"; }
pf() { q -f db/ops/preflight.sql | awk -F'|' '$1=="0405_equipment_product_identity" {print $3}'; }
legacy() {
  q -c "select md5(jsonb_build_array(
    (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_catalog t),
    (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_orders t),
    (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_order_lines t),
    (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_sizes t),
    (select jsonb_agg(to_jsonb(p) order by to_jsonb(p)::text) from pg_policies p where schemaname='public'
       and tablename in ('equipment_catalog','equipment_orders','equipment_order_lines','equipment_sizes')),
    (select jsonb_agg(jsonb_build_array(c.relname,c.relacl,c.relrowsecurity) order by c.relname) from pg_class c
       where c.relnamespace='public'::regnamespace and c.relname in ('equipment_catalog','equipment_orders','equipment_order_lines','equipment_sizes'))
    )::text)"
}
[ "$(pf)" = APPLIED ]
# 0472 (фото товара) стоит на 0405: на этой копии она пустая и откатывается первой.
q -f db/ops/rollback-0472-equipment-product-photo.sql
q -f db/ops/rollback-0405-equipment-product-identity.sql
[ "$(pf)" = NOT_APPLIED ]
q <<'SQL'
insert into public.clubs(id,name) values
 ('00000000-0000-0000-0000-000000003991','Synthetic backfill A'),
 ('00000000-0000-0000-0000-000000003992','Synthetic backfill B');
insert into public.equipment_catalog(club_id,kit,price,valid_from) values
 ('00000000-0000-0000-0000-000000003991','Synthetic old',20,'2026-01-01'),
 ('00000000-0000-0000-0000-000000003991','Synthetic old',25,'2027-01-01'),
 ('00000000-0000-0000-0000-000000003992','Synthetic old',30,'2026-01-01');
SQL
before=$(legacy)
q -f db/migrations/0405_equipment_product_identity.sql
[ "$(pf)" = APPLIED ]
[ "$before" = "$(legacy)" ]
[ "$(q -c "select count(*) from public.equipment_products where catalog_key='Synthetic old' and club_id in ('00000000-0000-0000-0000-000000003991','00000000-0000-0000-0000-000000003992')")" = 2 ]
q -c "alter table public.equipment_catalog disable trigger equipment_product_identity_sync"
[ "$(pf)" = UNKNOWN ]
q -c "alter table public.equipment_catalog enable trigger equipment_product_identity_sync"
[ "$(pf)" = APPLIED ]
# The exact schema may still look healthy with all old mappings present: new writes
# must remain possible, the trigger must actually fire, and even column-only grants are forbidden.
q -c "alter table public.equipment_products alter column id drop default"
[ "$(pf)" = UNKNOWN ]
q -c "alter table public.equipment_products alter column id set default '00000000-0000-0000-0000-000000004001'::uuid"
[ "$(pf)" = UNKNOWN ]
q -c "alter table public.equipment_products alter column id set default pg_catalog.gen_random_uuid()"
[ "$(pf)" = APPLIED ]
q -c "drop trigger equipment_product_identity_sync on public.equipment_catalog; create trigger equipment_product_identity_sync after insert or update of club_id, kit on public.equipment_catalog for each row when (false) execute function public.equipment_product_identity_sync()"
[ "$(pf)" = UNKNOWN ]
q -c "drop trigger equipment_product_identity_sync on public.equipment_catalog; create trigger equipment_product_identity_sync after insert or update of club_id, kit on public.equipment_catalog for each row execute function public.equipment_product_identity_sync()"
[ "$(pf)" = APPLIED ]
for r in anon authenticated service_role public; do
  q -c "grant select (id) on public.equipment_products to $r"
  [ "$(pf)" = UNKNOWN ]
  q -c "revoke select (id) on public.equipment_products from $r"
  [ "$(pf)" = APPLIED ]
done
q -c "alter table public.equipment_products drop constraint equipment_products_club_id_fkey; alter table public.equipment_products add constraint equipment_products_club_id_fkey foreign key (club_id) references public.clubs(id) on delete cascade not valid"
[ "$(pf)" = UNKNOWN ]
q -c "alter table public.equipment_products validate constraint equipment_products_club_id_fkey"
[ "$(pf)" = APPLIED ]
q -c "alter table public.equipment_products force row level security"
[ "$(pf)" = UNKNOWN ]
q -c "alter table public.equipment_products no force row level security"
[ "$(pf)" = APPLIED ]
echo "ok - backfill, exact legacy rows/ACL/policies and partial preflight"
# Two sessions create two dated prices of same logical product concurrently.
q -c "begin; insert into public.equipment_catalog(club_id,kit,price,valid_from) values ('00000000-0000-0000-0000-000000003991','Synthetic concurrent',20,'2026-01-01'); select pg_sleep(0.5); commit;" > "$T/a" 2>&1 & a=$!
q -c "begin; select pg_sleep(0.1); insert into public.equipment_catalog(club_id,kit,price,valid_from) values ('00000000-0000-0000-0000-000000003991','Synthetic concurrent',21,'2027-01-01'); commit;" > "$T/b" 2>&1 & b=$!
wait "$a" || { cat "$T/a"; exit 1; }
wait "$b" || { cat "$T/b"; exit 1; }
[ "$(q -c "select count(*) from public.equipment_catalog where club_id='00000000-0000-0000-0000-000000003991' and kit='Synthetic concurrent'")" = 2 ]
[ "$(q -c "select count(*) from public.equipment_products where club_id='00000000-0000-0000-0000-000000003991' and catalog_key='Synthetic concurrent'")" = 1 ]
# First insertion rolls back: the waiting writer still creates its own identity.
q -c "begin; insert into public.equipment_catalog(club_id,kit,price,valid_from) values ('00000000-0000-0000-0000-000000003991','Synthetic rollback race',20,'2026-01-01'); select pg_sleep(0.5); rollback;" > "$T/c" 2>&1 & c=$!
q -c "begin; select pg_sleep(0.1); insert into public.equipment_catalog(club_id,kit,price,valid_from) values ('00000000-0000-0000-0000-000000003991','Synthetic rollback race',21,'2027-01-01'); commit;" > "$T/d" 2>&1 & d=$!
wait "$c" || { cat "$T/c"; exit 1; }
wait "$d" || { cat "$T/d"; exit 1; }
[ "$(q -c "select count(*) from public.equipment_catalog where club_id='00000000-0000-0000-0000-000000003991' and kit='Synthetic rollback race'")" = 1 ]
[ "$(q -c "select count(*) from public.equipment_products where club_id='00000000-0000-0000-0000-000000003991' and catalog_key='Synthetic rollback race'")" = 1 ]
[ "$(pf)" = APPLIED ]
echo "ok - concurrent dates and rollback race preserve a single product UUID"
# No photo rows/bytes: an empty future dependent table must block the foundation rollback.
q -c "create table public.equipment_product_photos (product_id uuid references public.equipment_products(id))"
if q -f db/ops/rollback-0405-equipment-product-identity.sql > "$T/blocked" 2>&1; then
  echo "not ok - rollback accepted dependent photo table"; exit 1
fi
grep -q '0405 rollback blocked: product photo table exists' "$T/blocked"
[ "$(pf)" = APPLIED ]
q -c "drop table public.equipment_product_photos"
before=$(legacy)
q -f db/ops/rollback-0405-equipment-product-identity.sql
[ "$(pf)" = NOT_APPLIED ]
[ "$before" = "$(legacy)" ]
q -f db/migrations/0405_equipment_product_identity.sql
[ "$(pf)" = APPLIED ]
[ "$before" = "$(legacy)" ]
echo "ok - rollback/reapply preserves legacy rows, permissions and denies dependent photo rollback"
