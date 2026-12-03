#!/usr/bin/env bash
# Конкурентность заказа экипировки родителем и откат 0238 (#652): параллельные вызовы с одним ключом дают один заказ;
# два пакета с общими детьми в противоположном порядке не блокируют друг друга; откат и повторное применение не меняют заказы.
# Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
CL=00000000-0000-0000-0000-0000ee6540c1
P1=00000000-0000-0000-0000-0000ee6540b1
P2=00000000-0000-0000-0000-0000ee6540b2
KA=00000000-0000-0000-0000-0000ee65d401
KB=00000000-0000-0000-0000-0000ee65d402
KC=00000000-0000-0000-0000-0000ee65d403
KD=00000000-0000-0000-0000-0000ee65d404
GR=00000000-0000-0000-0000-0000ee6540e1
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность заказа родителем');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('$P1', 996540, 'Родитель 1', false, '$CL'), ('$P2', 996541, 'Родитель 2', false, '$CL');
insert into groups (id, club_id, name, location) values ('$GR', '$CL', 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values ('$KA', '$CL', 'Аня', 'active', '$GR'), ('$KB', '$CL', 'Боря', 'active', '$GR'), ('$KC', '$CL', 'Вика', 'active', '$GR'), ('$KD', '$CL', 'Гена', 'active', '$GR');
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at) values
  ('$KA', '$P1', 'parent', 'v1', now()), ('$KB', '$P1', 'parent', 'v1', now()), ('$KA', '$P2', 'parent', 'v1', now()), ('$KB', '$P2', 'parent', 'v1', now()),
  ('$KC', '$P1', 'parent', 'v1', now()), ('$KD', '$P1', 'parent', 'v1', now());
insert into equipment_catalog (club_id, kit, price, valid_from) values ('$CL', 'Конкурентная форма', 300, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort) values ('$CL', 'Конкурентная форма', 'M', 1), ('$CL', 'Конкурентная форма', 'L', 2);
insert into club_settings (club_id, key, value) values ('$CL', 'equipment.parent_order', 'on');
SQL
LINES='[{"kit":"Конкурентная форма","size":"M","quantity":1}]'

# 1. Шесть одновременных вызовов с одним ключом
for i in 1 2 3 4 5 6; do
  { as "$P1"; echo "select pg_sleep(0.1); select eq_parent_create_order('$KA', '$LINES'::jsonb, null, null, '00000000-0000-0000-0000-0000ee654a01');"; } > "$T/s$i.sql"
done
for i in 1 2 3 4 5 6; do $PSQL -q -t -A -d "$DB" -f "$T/s$i.sql" > "$T/s$i.out" 2>&1 & done; wait
errs=$(cat "$T"/s*.out | grep -c "ERROR" || true)
n=$(q -c "select count(*) from equipment_orders where created_by = '$P1' and request_id = '00000000-0000-0000-0000-0000ee654a01'")
ids=$(cat "$T"/s*.out | grep -o '"order_id": *"[0-9a-f-]*"' | sort -u | wc -l)
dups=$(cat "$T"/s*.out | grep -c '"duplicate": *true' || true)
[ "$errs" = 0 ] && ok "параллельные вызовы с одним ключом без ошибок" || { bad "ошибок $errs"; cat "$T"/s*.out; }
[ "$n" = 1 ] && ok "заказ ровно один" || bad "заказов $n"
[ "$ids" = 1 ] && ok "все вызовы вернули один и тот же заказ" || bad "разных заказов в ответах: $ids"
[ "$dups" = 5 ] && ok "пять повторов помечены duplicate" || bad "duplicate у $dups из 5"

# 2. Два пакета с общими детьми в противоположном порядке, одновременно (без взаимной блокировки)
B1="[{\"player_id\":\"$KA\",\"lines\":$LINES},{\"player_id\":\"$KB\",\"lines\":$LINES}]"
B2="[{\"player_id\":\"$KB\",\"lines\":$LINES},{\"player_id\":\"$KA\",\"lines\":$LINES}]"
{ as "$P1"; echo "select pg_sleep(0.1); select eq_parent_create_batch('$B1'::jsonb, '00000000-0000-0000-0000-0000ee654b01');"; } > "$T/b1.sql"
{ as "$P2"; echo "select pg_sleep(0.1); select eq_parent_create_batch('$B2'::jsonb, '00000000-0000-0000-0000-0000ee654b02');"; } > "$T/b2.sql"
$PSQL -q -t -A -d "$DB" -f "$T/b1.sql" > "$T/b1.out" 2>&1 & $PSQL -q -t -A -d "$DB" -f "$T/b2.sql" > "$T/b2.out" 2>&1 & wait
errs=$(cat "$T"/b1.out "$T"/b2.out | grep -c "ERROR" || true)
[ "$errs" = 0 ] && ok "два встречных пакета без взаимной блокировки и ошибок" || { bad "ошибок $errs"; cat "$T"/b1.out "$T"/b2.out; }
[ "$(q -c "select count(*) from equipment_orders where request_id in (select md5('00000000-0000-0000-0000-0000ee654b01:' || x)::uuid from unnest(array['$KA', '$KB']) x union all select md5('00000000-0000-0000-0000-0000ee654b02:' || x)::uuid from unnest(array['$KA', '$KB']) x)")" = 4 ] && ok "созданы четыре заказа (по два на пакет)" || bad "заказов в пакетах не четыре"

# 2б. Один ключ пакета и два РАЗНЫХ состава одновременно (ревью #935, TECH-02): создаётся ровно один пакет, второй состав отклоняется
X="[{\"player_id\":\"$KA\",\"lines\":$LINES},{\"player_id\":\"$KB\",\"lines\":$LINES}]"
Y="[{\"player_id\":\"$KC\",\"lines\":$LINES},{\"player_id\":\"$KD\",\"lines\":$LINES}]"
RQ=00000000-0000-0000-0000-0000ee654c01
for i in 1 2 3 4; do
  { as "$P1"; echo "select pg_sleep(0.1); select eq_parent_create_batch('$X'::jsonb, '$RQ');"; } > "$T/x$i.sql"
  { as "$P1"; echo "select pg_sleep(0.1); select eq_parent_create_batch('$Y'::jsonb, '$RQ');"; } > "$T/y$i.sql"
done
for i in 1 2 3 4; do $PSQL -q -t -A -d "$DB" -f "$T/x$i.sql" > "$T/x$i.out" 2>&1 & $PSQL -q -t -A -d "$DB" -f "$T/y$i.sql" > "$T/y$i.out" 2>&1 & done; wait
okx=$(cat "$T"/x?.out | grep -c '"orders"' || true); oky=$(cat "$T"/y?.out | grep -c '"orders"' || true)
nb=$(q -c "select count(*) from equipment_order_batches where created_by = '$P1' and request_id = '$RQ'")
no=$(q -c "select count(*) from equipment_orders where created_by = '$P1' and request_id in (select md5('$RQ:' || x)::uuid from unnest(array['$KA', '$KB', '$KC', '$KD']) x)")
{ [ "$okx" = 4 ] && [ "$oky" = 0 ]; } || { [ "$okx" = 0 ] && [ "$oky" = 4 ]; } && ok "конкурирующие составы под одним ключом: проходит только один состав целиком (x=$okx, y=$oky)" || bad "прошли оба состава (x=$okx, y=$oky)"
[ "$nb" = 1 ] && [ "$no" = 2 ] && ok "отпечаток один, заказов ровно два (один пакет)" || bad "отпечатков $nb, заказов $no"
losers=$(cat "$T"/x?.out "$T"/y?.out | grep -c "request id reused" || true)
[ "$losers" = 4 ] && ok "все четыре вызова чужого состава отклонены: request id reused" || bad "отклонено $losers из 4"

# 2в. Шесть одновременных вызовов пакета с ОДИНАКОВЫМ составом и одним ключом (ревью #935, TECH-04): один пакет, один набор заказов
RQ2=00000000-0000-0000-0000-0000ee654d01
for i in 1 2 3 4 5 6; do
  { as "$P1"; echo "select pg_sleep(0.1); select eq_parent_create_batch('$X'::jsonb, '$RQ2');"; } > "$T/z$i.sql"
done
for i in 1 2 3 4 5 6; do $PSQL -q -t -A -d "$DB" -f "$T/z$i.sql" > "$T/z$i.out" 2>&1 & done; wait
errs=$(cat "$T"/z?.out | grep -c "ERROR" || true)
newc=$(cat "$T"/z?.out | grep -c '"duplicate": *false' || true)
dupc=$(cat "$T"/z?.out | grep -c '"duplicate": *true' || true)
sets=$(for i in 1 2 3 4 5 6; do grep -o '"order_id": *"[0-9a-f-]*"' "$T/z$i.out" | sort | tr -d '\n'; echo; done | sort -u | wc -l)
nb=$(q -c "select count(*) from equipment_order_batches where created_by = '$P1' and request_id = '$RQ2'")
keys=$(q -c "select count(*) from equipment_orders where created_by = '$P1' and request_id in (select md5('$RQ2:' || x)::uuid from unnest(array['$KA', '$KB']) x)")
nl=$(q -c "select count(*) from equipment_order_lines where order_id in (select id from equipment_orders where created_by = '$P1' and request_id in (select md5('$RQ2:' || x)::uuid from unnest(array['$KA', '$KB']) x))")
[ "$errs" = 0 ] && ok "одинаковые пакеты с одним ключом: ни одной ошибки" || { bad "ошибок $errs"; cat "$T"/z?.out; }
[ "$newc" = 1 ] && [ "$dupc" = 5 ] && ok "ровно один вызов duplicate = false, пять duplicate = true" || bad "false: $newc, true: $dupc"
[ "$sets" = 1 ] && ok "во всех ответах один и тот же набор order_id" || bad "разных наборов order_id: $sets"
[ "$nb" = 1 ] && [ "$keys" = 2 ] && [ "$nl" = 2 ] && ok "один отпечаток, два заказа, две строки: дополнительных записей нет" || bad "отпечатков $nb, заказов $keys, строк $nl"

# 3. Откат 0238 и повторное применение не меняют заказы
fp() { q -c "select md5(coalesce((select string_agg(concat_ws('|', id, total, paid, location, status, source), ',' order by id) from equipment_orders), '') || coalesce((select string_agg(concat_ws('|', order_id, kit, size, quantity, unit_price), ',' order by order_id, kit, size) from equipment_order_lines), ''))"; }
before=$(fp)
# Откат выполняется в сеансе, где pg_temp идёт первым и содержит одноимённые временные функции: они не должны подменить удаляемые public.*.
cat > "$T/rollback-shadow.sql" <<SQL
set search_path = pg_temp, public;
create function pg_temp.eq_parent_create_order(uuid, jsonb, text, text, uuid) returns int language sql as 'select 1';
\\i db/ops/rollback-0238-eq-parent-order.sql
select to_regprocedure('pg_temp.eq_parent_create_order(uuid,jsonb,text,text,uuid)') is not null as shadow_kept;
SQL
shadow=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f "$T/rollback-shadow.sql" | tail -1) && ok "откат 0238 выполнен" || bad "откат 0238 не выполнился"
[ "$shadow" = t ] && ok "откат удалил public.*, а не функцию-тень в pg_temp" || bad "откат тронул тень в pg_temp ($shadow)"
gone=$(q -c "select (to_regprocedure('public.eq_parent_create_order(uuid,jsonb,text,text,uuid)') is null and to_regprocedure('public.eq_parent_create_batch(jsonb,uuid)') is null and to_regprocedure('public.eq_parent_make_order(uuid,jsonb,text,text,uuid)') is null and to_regprocedure('public.eq_parent_batch_key(uuid,uuid)') is null and to_regclass('public.equipment_order_batches') is null)::text")
[ "$gone" = true ] && ok "после отката функций 0238 нет" || bad "после отката остались функции"
[ "$(q -c "select (to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)') is not null and to_regprocedure('public.eq_kit_sizes()') is not null)::text")" = true ] && ok "админская eq_create_order и 0237 на месте" || bad "откат задел чужие функции"
[ "$(fp)" = "$before" ] && ok "откат не меняет заказы, строки и локации" || bad "откат изменил заказы"
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0238_eq_parent_order.sql >/dev/null && ok "повторное применение 0238 после отката" || bad "повторное применение не удалось"
[ "$(fp)" = "$before" ] && ok "повторное применение не меняет заказы" || bad "повторное применение изменило заказы"
exit $fail
