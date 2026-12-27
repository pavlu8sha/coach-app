#!/usr/bin/env bash
# 0472 (Т11, Т12): preflight на частичной установке, старые данные и права, откат пустой и с фото, повторное применение. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
DB="${SRC}_mig472"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
T=$(mktemp -d); trap 'rm -rf "$T"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q() { $PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@" 2>"$T/err"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T/err"; fail=1; }
st() { q -f db/ops/preflight.sql | awk -F'|' -v m="$1" '$1 == m {print $3}'; }
M=0472_equipment_product_photo
RB=db/ops/rollback-0472-equipment-product-photo.sql
legacy() { q -c "select md5(jsonb_build_array(
  (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from equipment_catalog t), (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from equipment_sizes t),
  (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from equipment_orders t), (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from equipment_order_lines t),
  (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from equipment_products t),
  (select jsonb_agg(jsonb_build_array(c.relname, c.relacl, c.relrowsecurity) order by c.relname) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('equipment_catalog', 'equipment_sizes', 'equipment_orders', 'equipment_order_lines', 'equipment_products')),
  (select jsonb_agg(to_jsonb(p) order by p.tablename, p.policyname) from pg_policies p where p.tablename like 'equipment\_%'))::text)"; }
q -c "insert into clubs (id, name) values ('04720000-0000-0000-0002-000000000001', 'Миграция 0472')" \
  -c "insert into equipment_catalog (club_id, kit, price, valid_from) values ('04720000-0000-0000-0002-000000000001', 'Старая вещь', 10, '2026-01-01')"
[ "$(st $M)" = APPLIED ] && ok "0472 на полной базе APPLIED" || bad "0472 на полной базе: $(st $M)"
before=$(legacy)
q -f $RB && [ "$(st $M)" = NOT_APPLIED ] && [ "$(st 0405_equipment_product_identity)" = APPLIED ] && [ "$(legacy)" = "$before" ] \
  && ok "пустой откат: NOT_APPLIED, 0405, старые строки и права на месте" || bad "пустой откат"
q -f $RB && ok "повторный откат проходит" || bad "повторный откат"
# Права Supabase по умолчанию действуют уже во время применения
q -c "alter default privileges in schema public grant all on tables to anon, authenticated, service_role" -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role"
q -f db/migrations/$M.sql && q -f db/migrations/$M.sql && [ "$(st $M)" = APPLIED ] && [ "$(legacy)" = "$before" ] \
  && ok "двойное применение с правами Supabase: APPLIED, старые строки и права не изменились" || bad "применение с правами Supabase: $(st $M)"
broken() { # $1 что сломано, $2 сломать, $3 вернуть
  q -c "$2"; local a; a=$(st $M); q -c "$3"
  [ "$a" = UNKNOWN ] && [ "$(st $M)" = APPLIED ] && ok "preflight: $1 дает UNKNOWN" || bad "preflight: $1 дает $a"
}
broken "выключенный триггер" "alter table equipment_catalog disable trigger equipment_product_photo_cleanup" "alter table equipment_catalog enable trigger equipment_product_photo_cleanup"
broken "выключенный RLS" "alter table equipment_product_photos disable row level security" "alter table equipment_product_photos enable row level security"
broken "право на таблицу" "grant select on equipment_product_photos to service_role" "revoke select on equipment_product_photos from service_role"
broken "загрузка, открытая anon" "grant execute on function eq_product_photo_set(uuid, text) to anon" "revoke execute on function eq_product_photo_set(uuid, text) from anon"
broken "открытая служебная функция" "grant execute on function eq_product_photo_lock(uuid) to authenticated" "revoke execute on function eq_product_photo_lock(uuid) from authenticated"
broken "нет удаления" "alter function eq_product_photo_remove(uuid) rename to eq_product_photo_remove_off" "alter function eq_product_photo_remove_off(uuid) rename to eq_product_photo_remove"
if q -f db/ops/rollback-0405-equipment-product-identity.sql; then bad "откат 0405 прошел при 0472"
else grep -q '0405 rollback blocked' "$T/err" && [ "$(st 0405_equipment_product_identity)" = APPLIED ] && ok "откат 0405 при 0472 отказывает" || bad "откат 0405: другая причина"; fi
q -c "insert into equipment_product_photos (product_id, club_id, image, version) select id, club_id, '\xffd8ffd9', 'синтетика' from equipment_products where catalog_key = 'Старая вещь'"
if q -f $RB; then bad "откат удалил загруженное фото"
else grep -q '0472 rollback blocked' "$T/err" && [ "$(q -c "select count(*) from equipment_product_photos")" = 1 ] && [ "$(st $M)" = APPLIED ] && ok "откат с фото отказывает, фото на месте" || bad "откат с фото: другая причина"; fi
q -f db/migrations/$M.sql && [ "$(q -c "select version from equipment_product_photos")" = синтетика ] && ok "повторное применение сохраняет фото" || bad "повторное применение с фото"
exit $fail
