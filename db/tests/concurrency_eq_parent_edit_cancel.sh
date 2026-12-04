#!/usr/bin/env bash
# Конкурентность правки и отмены заказа родителем и откат 0244 (#652): одинаковые параллельные правки дают одно изменение и одно событие edit;
# правка и принятие заказа администратором одновременно: выигрывает первый, после принятия правка отклоняется; параллельная отмена записывается один раз;
# откат убирает функции, оставляет расширенное ограничение событий и не меняет заказы. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
CL=00000000-0000-0000-0000-0000ee6541c1
AD=00000000-0000-0000-0000-0000ee6541a0
P1=00000000-0000-0000-0000-0000ee6541b1
P2=00000000-0000-0000-0000-0000ee6541b2
GR=00000000-0000-0000-0000-0000ee6541e1
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }

# дети: 0 — для одинаковых правок, 1 — для отмены, 2..9 — для гонки правки и принятия
q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность правки родителем');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('$AD', 996550, 'Админ', true, '$CL'), ('$P1', 996551, 'Родитель 1', false, '$CL'), ('$P2', 996552, 'Родитель 2', false, '$CL');
insert into groups (id, club_id, name, location) values ('$GR', '$CL', 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id)
  select ('00000000-0000-0000-0000-0000ee6541d' || g)::uuid, '$CL', 'Ребёнок ' || g, 'active', '$GR' from generate_series(0, 9) g;
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at)
  select ('00000000-0000-0000-0000-0000ee6541d' || g)::uuid, u, 'parent', 'v1', now() from generate_series(0, 9) g cross join (values ('$P1'::uuid), ('$P2'::uuid)) v(u);
insert into equipment_catalog (club_id, kit, price, valid_from) values ('$CL', 'Конкурентная форма', 300, '2026-09-01'), ('$CL', 'Конкурентный костюм', 400, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort) values ('$CL', 'Конкурентная форма', 'M', 1), ('$CL', 'Конкурентная форма', 'L', 2), ('$CL', 'Конкурентный костюм', 'M', 1);
insert into club_settings (club_id, key, value) values ('$CL', 'equipment.parent_order', 'on');
SQL
child() { echo "00000000-0000-0000-0000-0000ee6541d$1"; }
LINES='[{"kit":"Конкурентная форма","size":"M","quantity":1}]'
NEW='[{"kit":"Конкурентная форма","size":"L","quantity":2},{"kit":"Конкурентный костюм","size":"M","quantity":1}]'
mk() { { as "$P1"; echo "select eq_parent_create_order('$(child "$1")', '$LINES'::jsonb, null, null, '00000000-0000-0000-0000-0000ee6541f$1')->>'order_id';"; } | $PSQL -q -t -A -d "$DB" | tail -1; }
O0=$(mk 0); O1=$(mk 1)

# 1. Шесть одновременных одинаковых правок одного заказа
for i in 1 2 3 4 5 6; do
  { as "$P1"; echo "select pg_sleep(0.1); select eq_parent_edit_order('$O0', '$NEW'::jsonb, 'Аня', '7')->>'changed';"; } > "$T/e$i.sql"
done
for i in 1 2 3 4 5 6; do $PSQL -q -t -A -d "$DB" -f "$T/e$i.sql" > "$T/e$i.out" 2>&1 & done; wait
tr=$(cat "$T"/e?.out | grep -c '^true$' || true); fl=$(cat "$T"/e?.out | grep -c '^false$' || true)
errs=$(cat "$T"/e?.out | grep -ci 'error' || true)
[ "$errs" = 0 ] && ok "одинаковые правки: ни одной ошибки" || { bad "ошибок $errs"; cat "$T"/e?.out; }
[ "$tr" = 1 ] && [ "$fl" = 5 ] && ok "ровно одна правка changed = true, пять changed = false" || bad "true: $tr, false: $fl"
ne=$(q -c "select count(*) from equipment_order_events where order_id = '$O0' and event = 'edit'")
nl=$(q -c "select count(*) from equipment_order_lines where order_id = '$O0'")
[ "$ne" = 1 ] && [ "$nl" = 2 ] && ok "одно событие edit, две строки состава" || bad "событий $ne, строк $nl"

# 2. Параллельная отмена двумя родителями: одна запись
for i in 1 2 3 4 5 6; do
  who=$P1; [ $((i % 2)) = 0 ] && who=$P2
  { as "$who"; echo "select pg_sleep(0.1); select eq_parent_cancel_order('$O1', 'тест')->>'already';"; } > "$T/c$i.sql"
done
for i in 1 2 3 4 5 6; do $PSQL -q -t -A -d "$DB" -f "$T/c$i.sql" > "$T/c$i.out" 2>&1 & done; wait
cf=$(cat "$T"/c?.out | grep -c '^false$' || true); ct=$(cat "$T"/c?.out | grep -c '^true$' || true); ce=$(cat "$T"/c?.out | grep -ci 'error' || true)
[ "$ce" = 0 ] && [ "$cf" = 1 ] && [ "$ct" = 5 ] && ok "отмена: один вызов already = false, пять already = true, без ошибок" || { bad "false $cf, true $ct, ошибок $ce"; cat "$T"/c?.out; }
nc=$(q -c "select count(*) from equipment_order_events where order_id = '$O1' and event = 'cancel'")
nh=$(q -c "select count(*) from equipment_order_status_history where order_id = '$O1' and status = 'cancelled'")
[ "$nc" = 1 ] && [ "$nh" = 1 ] && ok "одно событие cancel и одна запись истории" || bad "событий $nc, записей истории $nh"

# 3. Правка родителя и принятие администратором одновременно (по восемь заказов): выигрывает первый, взаимных блокировок нет
declare -a OS
for g in 2 3 4 5 6 7 8 9; do OS[$g]=$(mk $g); done
for g in 2 3 4 5 6 7 8 9; do
  { as "$P1"; echo "select pg_sleep(0.2); select eq_parent_edit_order('${OS[$g]}', '$NEW'::jsonb, null, null)->>'changed';"; } > "$T/r$g.sql"
  { as "$AD"; echo "select pg_sleep(0.2); select eq_set_order_status('${OS[$g]}', 'accepted');"; } > "$T/a$g.sql"
done
for g in 2 3 4 5 6 7 8 9; do $PSQL -q -t -A -d "$DB" -f "$T/r$g.sql" > "$T/r$g.out" 2>&1 & $PSQL -q -t -A -d "$DB" -f "$T/a$g.sql" > "$T/a$g.out" 2>&1 & done; wait
badrace=0; edited=0; locked=0
for g in 2 3 4 5 6 7 8 9; do
  o=${OS[$g]}
  st=$(q -c "select status from equipment_orders where id = '$o'")
  ev=$(q -c "select count(*) from equipment_order_events where order_id = '$o' and event = 'edit'")
  nlines=$(q -c "select count(*) from equipment_order_lines where order_id = '$o'")
  if grep -q '^true$' "$T/r$g.out"; then
    edited=$((edited + 1))
    # правка прошла: событие одно, состав новый, принятие после неё
    [ "$ev" = 1 ] && [ "$nlines" = 2 ] && [ "$st" = accepted ] || { badrace=1; echo "заказ $g: правка прошла, событий $ev, строк $nlines, статус $st"; }
  elif grep -q 'order locked' "$T/r$g.out"; then
    locked=$((locked + 1))
    [ "$ev" = 0 ] && [ "$nlines" = 1 ] && [ "$st" = accepted ] || { badrace=1; echo "заказ $g: правка отклонена, событий $ev, строк $nlines, статус $st"; }
  else
    badrace=1; echo "заказ $g: неожиданный ответ правки:"; cat "$T/r$g.out"
  fi
  grep -qi 'error\|deadlock' "$T/a$g.out" && { badrace=1; echo "заказ $g: ошибка принятия:"; cat "$T/a$g.out"; } || true
done
[ "$badrace" = 0 ] && ok "правка и принятие: исходы согласованы (правок $edited, отклонено после принятия $locked), ошибок и взаимных блокировок нет" || bad "гонка правки и принятия дала неконсистентный результат"

# 4. Откат 0244 не меняет заказы; расширенное ограничение событий остаётся; повторное применение
fp() { q -c "select md5(coalesce((select string_agg(concat_ws('|', id, total, paid, status, source), ',' order by id) from equipment_orders), '') || coalesce((select string_agg(concat_ws('|', order_id, kit, size, quantity, unit_price), ',' order by order_id, kit, size) from equipment_order_lines), '') || coalesce((select string_agg(concat_ws('|', id, order_id, event), ',' order by id) from equipment_order_events), ''))"; }
before=$(fp)
cat > "$T/rollback-shadow.sql" <<SQL
set search_path = pg_temp, public;
create function pg_temp.eq_parent_edit_order(uuid, jsonb, text, text) returns int language sql as 'select 1';
\\i db/ops/rollback-0244-eq-parent-edit-cancel.sql
select to_regprocedure('pg_temp.eq_parent_edit_order(uuid,jsonb,text,text)') is not null as shadow_kept;
SQL
shadow=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f "$T/rollback-shadow.sql" | tail -1) && ok "откат 0244 выполнен" || bad "откат 0244 не выполнился"
[ "$shadow" = t ] && ok "откат удалил public.*, а не функцию-тень в pg_temp" || bad "откат тронул тень в pg_temp ($shadow)"
gone=$(q -c "select (to_regprocedure('public.eq_parent_edit_order(uuid,jsonb,text,text)') is null and to_regprocedure('public.eq_parent_cancel_order(uuid,text)') is null and to_regprocedure('public.eq_parent_lock_order(uuid,boolean)') is null and to_regprocedure('public.eq_parent_lines_snapshot(uuid)') is null)::text")
[ "$gone" = true ] && ok "после отката функций 0244 нет" || bad "после отката остались функции"
[ "$(q -c "select (to_regprocedure('public.eq_parent_create_order(uuid,jsonb,text,text,uuid)') is not null and to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)') is not null)::text")" = true ] && ok "создание заказа (0238) и админская функция на месте" || bad "откат задел чужие функции"
[ "$(q -c "select (pg_get_constraintdef(oid) like '%''edit''%')::text from pg_constraint where conrelid = 'public.equipment_order_events'::regclass and conname = 'equipment_order_events_event_check'")" = true ] && ok "ограничение событий с edit осталось" || bad "ограничение событий потеряло edit"
[ "$(fp)" = "$before" ] && ok "откат не меняет заказы, строки и события" || bad "откат изменил заказы"
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0244_eq_parent_edit_cancel.sql >/dev/null && ok "повторное применение 0244 после отката" || bad "повторное применение не удалось"
[ "$(fp)" = "$before" ] && ok "повторное применение не меняет заказы" || bad "повторное применение изменило заказы"
exit $fail
