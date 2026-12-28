#!/usr/bin/env bash
# 0472 (Т10): одновременные загрузка, замена, удаление фото и удаление позиции каталога. Запуск из scripts/run-db-tests.sh.
set -euo pipefail
SRC="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
DB="${SRC}_conc472"
$PSQL -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists \"$DB\"" -c "create database \"$DB\" template \"$SRC\"" 2>/dev/null
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
id() { printf '04720000-0000-0000-0001-%012d' "$1"; }
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; cat "$T"/*.out 2>/dev/null || true; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"; $PSQL -q -d postgres -c "drop database if exists \"$DB\"" >/dev/null 2>&1' EXIT
q <<SQL
insert into clubs (id, name) values ('$(id 1)', 'Конкурентность 0472');
insert into users (id, telegram_id, club_id, display_name, is_admin) values ('$(id 2)', 47200012, '$(id 1)', 'Админ', true), ('$(id 3)', 47200013, '$(id 1)', 'Второй админ', true);
insert into equipment_catalog (club_id, kit, price, valid_from) values ('$(id 1)', 'Гонка', 10, '2026-01-01'), ('$(id 1)', 'Гонка', 12, '2026-02-01');
-- Два настоящих JPEG 1×1: черно-белые, разные таблицы квантования
create table img472 (n int primary key, b64 text);
insert into img472 values
 (1, '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/AMyv/9k='),
 (2, '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/AOMr/9k=');
grant select on img472 to authenticated;
SQL
P=$(q -c "select id from equipment_products where club_id = '$(id 1)' and catalog_key = 'Гонка'")
as() { echo "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','$1','role','authenticated')::text, false);"; }
# Первая сессия держит транзакцию 1 с, вторая приходит в это время. $1 и $2 готовые SQL.
pair() {
  { echo "$1" | sed 's/~HOLD~/select pg_sleep(1);/'; } | $PSQL -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$DB" >"$T/1.out" 2>&1 &
  sleep 0.4
  echo "$2" | $PSQL -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d "$DB" >"$T/2.out" 2>&1 || true
  wait
}
r() { sed -n 's/^R://p' "$T/$1.out"; }
set_() { echo "select 'R:' || public.eq_product_photo_set('$P', (select b64 from public.img472 where n = $1));"; }
remove_="select 'R:' || public.eq_product_photo_remove('$P');"
tx() { echo "$1 begin; $2 ~HOLD~ commit;"; }
photos() { q -c "select count(*) || '|' || coalesce(max(version), '') || '|' || coalesce(bool_and(version = md5(image))::text, '') from equipment_product_photos where product_id = '$P'"; }
logs() { q -c "select count(*) from audit_log where entity_id = '$P' and entity = 'equipment_product_photo'"; }

pair "$(tx "$(as "$(id 2)")" "$(set_ 1)")" "$(as "$(id 3)") $(set_ 1)"
[ -n "$(r 1)" ] && [ "$(r 1)" = "$(r 2)" ] && [ "$(photos)" = "1|$(r 1)|true" ] && [ "$(logs)" = 1 ] \
  && ok "два одинаковых eq_product_photo_set( одновременно: одно фото, одна запись в журнале" || bad "повтор загрузки"
pair "$(tx "$(as "$(id 2)")" "$(set_ 2)")" "$(as "$(id 3)") $(set_ 1)"
[ "$(r 1)" != "$(r 2)" ] && [ "$(photos)" = "1|$(r 2)|true" ] && [ "$(logs)" = 3 ] \
  && ok "две разные загрузки: осталось одно целое фото последней" || bad "две разные загрузки"
pair "$(tx "$(as "$(id 2)")" "$remove_")" "$(as "$(id 3)") $remove_"
[ "$(r 1)|$(r 2)" = 'true|false' ] && [ "$(photos)" = '0||' ] && [ "$(logs)" = 4 ] \
  && ok "два eq_product_photo_remove( одновременно: удалено один раз" || bad "повтор удаления"
# Позиция удаляется, пока фото загружается: загрузка успела первой, удаление ждет ее и убирает фото
pair "$(tx "$(as "$(id 2)")" "$(set_ 1)")" "delete from equipment_catalog where club_id = '$(id 1)' and kit = 'Гонка';"
[ -n "$(r 1)" ] && [ "$(photos)" = '0||' ] && ok "загрузка, затем удаление позиции: фото не осталось" || bad "загрузка и удаление позиции"
# Наоборот: удаление первым, загрузка получает отказ
q -c "insert into equipment_catalog (club_id, kit, price, valid_from) values ('$(id 1)', 'Гонка', 10, '2026-01-01'), ('$(id 1)', 'Гонка', 12, '2026-02-01')"
pair "$(tx "" "delete from equipment_catalog where club_id = '$(id 1)' and kit = 'Гонка';")" "$(as "$(id 3)") $(set_ 1)"
grep -q 'P0002: product not found' "$T/2.out" && [ "$(photos)" = '0||' ] && ok "удаление позиции, затем загрузка: отказ, фото нет" || bad "удаление позиции и загрузка"
# Две транзакции удаляют по одной из двух последних цен
q -c "insert into equipment_catalog (club_id, kit, price, valid_from) values ('$(id 1)', 'Гонка', 10, '2026-01-01'), ('$(id 1)', 'Гонка', 12, '2026-02-01')"
q -c "$(as "$(id 2)")" -c "$(set_ 1)" >/dev/null
pair "begin; delete from equipment_catalog where club_id = '$(id 1)' and kit = 'Гонка' and price = 10; set constraints all immediate; ~HOLD~ commit;" \
  "delete from equipment_catalog where club_id = '$(id 1)' and kit = 'Гонка' and price = 12;"
[ "$(q -c "select count(*) from equipment_catalog where club_id = '$(id 1)'")" = 0 ] && [ "$(photos)" = '0||' ] \
  && ok "две последние цены удалены одновременно: фото не осталось" || bad "одновременное удаление последних цен"
exit $fail
