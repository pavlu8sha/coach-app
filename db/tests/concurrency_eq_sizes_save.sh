#!/usr/bin/env bash
# Конкурентность eq_sizes_save и откат 0237 (#652, каталог размеров): одновременные сохранения одной позиции дают один из списков целиком;
# откат и повторное применение 0237 не меняют заказы. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
CL=00000000-0000-0000-0000-0000ee6530c1
AD=00000000-0000-0000-0000-0000ee6530a1
PL=00000000-0000-0000-0000-0000ee65d301
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$AD"; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность каталога размеров');
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('$AD', 996530, 'Админ', true, '$CL');
insert into players (id, club_id, full_name, status) values ('$PL', '$CL', 'Игрок', 'active');
insert into equipment_catalog (club_id, kit, price, valid_from) values ('$CL', 'Конкурентная форма', 300, '2026-09-01');
insert into equipment_orders (id, club_id, player_id, ordered_on, total, paid, location) values ('00000000-0000-0000-0000-0000ee653001', '$CL', '$PL', '2026-12-01', 300, 0, 'Isani');
insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values ('00000000-0000-0000-0000-0000ee653001', 'Конкурентная форма', 'XXL', 1, 300);
SQL

# 1. Шесть одновременных сохранений двух разных списков одной позиции
for i in 1 2 3 4 5 6; do
  if [ $((i % 2)) = 0 ]; then L="array['A1','A2','A3']"; else L="array['B1','B2','B3','B4']"; fi
  { as; echo "select pg_sleep(0.1); select eq_sizes_save('Конкурентная форма', $L);"; } > "$T/s$i.sql"
done
for i in 1 2 3 4 5 6; do $PSQL -q -t -A -d "$DB" -f "$T/s$i.sql" > "$T/s$i.out" 2>&1 & done; wait
errs=$(cat "$T"/s*.out | grep -c "ERROR" || true)
res=$(q -c "select string_agg(size, ',' order by sort) from equipment_sizes where kit = 'Конкурентная форма'")
[ "$errs" = 0 ] && ok "одновременные сохранения без ошибок" || bad "ошибок $errs"
{ [ "$res" = "A1,A2,A3" ] || [ "$res" = "B1,B2,B3,B4" ]; } && ok "итог — один из списков целиком ($res)" || bad "смешанный список: $res"

# 2. Откат 0237 и повторное применение не меняют заказы
fp() { q -c "select md5(coalesce((select string_agg(concat_ws('|', id, total, paid, location), ',' order by id) from equipment_orders), '') || coalesce((select string_agg(concat_ws('|', order_id, kit, size, quantity, unit_price), ',' order by order_id, kit) from equipment_order_lines), ''))"; }
before=$(fp)
# Откат выполняется в сеансе, где pg_temp идёт первым и содержит одноимённую временную таблицу: она не должна подменить public.equipment_sizes.
cat > "$T/rollback-shadow.sql" <<SQL
set search_path = pg_temp, public;
create temp table equipment_sizes (club_id uuid);
\\i db/ops/rollback-0237-eq-sizes-location.sql
select to_regclass('pg_temp.equipment_sizes') is not null as shadow_kept;
SQL
shadow=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f "$T/rollback-shadow.sql" | tail -1) && ok "откат 0237 выполнен" || bad "откат 0237 не выполнился"
[ "$shadow" = t ] && ok "откат удалил public.equipment_sizes, а не временную таблицу-тень" || bad "откат тронул тень в pg_temp ($shadow)"
gone=$(q -c "select (to_regclass('public.equipment_sizes') is null and to_regprocedure('public.eq_kit_sizes()') is null and to_regprocedure('public.eq_sizes_save(text,text[])') is null and to_regprocedure('public.eq_size_assert(uuid,text,text)') is null and to_regprocedure('public.eq_player_location(uuid)') is null)::text")
[ "$gone" = true ] && ok "после отката объектов 0237 нет" || bad "после отката остались объекты"
[ "$(fp)" = "$before" ] && ok "откат не меняет заказы, строки и локации" || bad "откат изменил заказы"
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0237_eq_sizes_location.sql >/dev/null && ok "повторное применение 0237 после отката" || bad "повторное применение не удалось"
[ "$(fp)" = "$before" ] && ok "повторное применение не меняет заказы" || bad "повторное применение изменило заказы"
[ "$(q -c "select count(*) from equipment_sizes where club_id = '$CL'")" = 0 ] && ok "сид не создал строк для позиции вне названий каталога размеров" || bad "неожиданные строки сида"
exit $fail
