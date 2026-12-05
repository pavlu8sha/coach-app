#!/usr/bin/env bash
# Конкурентность журнала правок админа и откат 0249 (#652): одинаковые параллельные правки дают одно изменение и одно событие;
# правка админом и правка родителем одновременно без взаимных блокировок, каждое изменение записано один раз;
# откат возвращает прежние тела (из 0208), оставляет события и не меняет заказы. Запуск из scripts/run-db-tests.sh после миграций.
set -euo pipefail
DB="${DB_NAME:-kickstart_test}"
PSQL="${PSQL:-psql}"
q() { $PSQL -q -v ON_ERROR_STOP=1 -t -A -d "$DB" "$@"; }
CL=00000000-0000-0000-0000-0000ee6551c1
AD=00000000-0000-0000-0000-0000ee6551a0
P1=00000000-0000-0000-0000-0000ee6551b1
GR=00000000-0000-0000-0000-0000ee6551e1
KA=00000000-0000-0000-0000-0000ee6551d1
KB=00000000-0000-0000-0000-0000ee6551d2
fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
as() { printf "select set_config('role','authenticated',false), set_config('request.jwt.claims', json_build_object('sub','%s','role','authenticated')::text, false);\n" "$1"; }

q <<SQL
insert into clubs (id, name) values ('$CL', 'Конкурентность журнала правок');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('$AD', 996560, 'Админ', true, '$CL'), ('$P1', 996561, 'Родитель', false, '$CL');
insert into groups (id, club_id, name, location) values ('$GR', '$CL', 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values ('$KA', '$CL', 'Аня', 'active', '$GR'), ('$KB', '$CL', 'Боря', 'active', '$GR');
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at) values ('$KB', '$P1', 'parent', 'v1', now());
insert into equipment_catalog (club_id, kit, price, valid_from) values ('$CL', 'Журнальная форма', 300, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort) values ('$CL', 'Журнальная форма', 'M', 1), ('$CL', 'Журнальная форма', 'L', 2);
insert into club_settings (club_id, key, value) values ('$CL', 'equipment.parent_order', 'on');
SQL
LINES='[{"kit":"Журнальная форма","size":"M","quantity":1}]'
OA=$({ as "$AD"; echo "select eq_create_order('$KA', '$LINES'::jsonb, null, null, false, 'Isani', null, '00000000-0000-0000-0000-0000ee6551f1');"; } | $PSQL -q -t -A -d "$DB" | tail -1)
OB=$({ as "$P1"; echo "select eq_parent_create_order('$KB', '$LINES'::jsonb, null, null, '00000000-0000-0000-0000-0000ee6551f2')->>'order_id';"; } | $PSQL -q -t -A -d "$DB" | tail -1)

# 1. Шесть одновременных одинаковых правок заказа админом
for i in 1 2 3 4 5 6; do { as "$AD"; echo "select pg_sleep(0.1); select eq_edit_order('$OA', 'Аня', '7', false, 'Isani', 300);"; } > "$T/a$i.sql"; done
for i in 1 2 3 4 5 6; do $PSQL -q -t -A -d "$DB" -f "$T/a$i.sql" > "$T/a$i.out" 2>&1 & done; wait
errs=$(cat "$T"/a?.out | grep -ci 'error' || true)
ne=$(q -c "select count(*) from equipment_order_events where order_id = '$OA' and event = 'edit'")
[ "$errs" = 0 ] && ok "одинаковые правки админа: ни одной ошибки" || { bad "ошибок $errs"; cat "$T"/a?.out; }
[ "$ne" = 1 ] && ok "одинаковые правки админа: одно событие edit" || bad "событий edit: $ne"

# 2. Правка админом и правка родителем одного заказа одновременно (по шесть раз)
NEW='[{"kit":"Журнальная форма","size":"L","quantity":2}]'
for i in 1 2 3; do
  { as "$AD"; echo "select pg_sleep(0.2); select eq_edit_order('$OB', 'Админ $i', null, false, 'Isani', 600);"; } > "$T/m$i.sql"
  { as "$P1"; echo "select pg_sleep(0.2); select eq_parent_edit_order('$OB', '$NEW'::jsonb, 'Родитель $i', null)->>'changed';"; } > "$T/p$i.sql"
done
for i in 1 2 3; do $PSQL -q -t -A -d "$DB" -f "$T/m$i.sql" > "$T/m$i.out" 2>&1 & $PSQL -q -t -A -d "$DB" -f "$T/p$i.sql" > "$T/p$i.out" 2>&1 & done; wait
errs=$(cat "$T"/m?.out "$T"/p?.out | grep -ci 'error\|deadlock' || true)
[ "$errs" = 0 ] && ok "админ и родитель правят заказ одновременно: ошибок и взаимных блокировок нет" || { bad "ошибок $errs"; cat "$T"/m?.out "$T"/p?.out; }
sa=$(q -c "select count(*) from equipment_order_events where order_id = '$OB' and event = 'edit' and data->>'source' = 'admin'")
sp=$(q -c "select count(*) from equipment_order_events where order_id = '$OB' and event = 'edit' and data->>'source' = 'parent'")
pc=$(cat "$T"/p?.out | grep -c '^true$' || true)
[ "$sp" = "$pc" ] && ok "событий родителя столько же, сколько успешных изменений ($sp)" || bad "событий родителя $sp, изменений $pc"
[ "$sa" -ge 1 ] && ok "события админа записаны ($sa)" || bad "событий админа нет"
chain=$(q -c "select count(*) from equipment_order_events e where order_id = '$OB' and event = 'edit' and data->'before' = data->'after'")
[ "$chain" = 0 ] && ok "в журнале нет событий без изменений (before = after)" || bad "событий без изменений: $chain"

# 3. Откат 0249 возвращает прежние тела и не меняет заказы и события
fp() { q -c "select md5(coalesce((select string_agg(concat_ws('|', id, total, paid, status, source, inscription, number), ',' order by id) from equipment_orders), '') || coalesce((select string_agg(concat_ws('|', order_id, kit, size, quantity, unit_price), ',' order by order_id, kit, size) from equipment_order_lines), '') || coalesce((select string_agg(concat_ws('|', id, order_id, event), ',' order by id) from equipment_order_events), ''))"; }
before=$(fp)
cat > "$T/rollback-shadow.sql" <<SQL
set search_path = pg_temp, public;
create function pg_temp.eq_edit_order(uuid, text, text, boolean, text, numeric) returns int language sql as 'select 1';
\\i db/ops/rollback-0249-eq-admin-edit-journal.sql
select to_regprocedure('pg_temp.eq_edit_order(uuid,text,text,boolean,text,numeric)') is not null as shadow_kept;
SQL
shadow=$($PSQL -q -At -v ON_ERROR_STOP=1 -d "$DB" -f "$T/rollback-shadow.sql" | tail -1) && ok "откат 0249 выполнен" || bad "откат 0249 не выполнился"
[ "$shadow" = t ] && ok "откат менял public.*, а не функцию-тень в pg_temp" || bad "откат тронул тень в pg_temp ($shadow)"
[ "$(q -c "select (to_regprocedure('public.eq_admin_edit_log(uuid,text,jsonb)') is null and to_regprocedure('public.eq_edit_snapshot(uuid)') is null)::text")" = true ] && ok "после отката внутренних функций журнала нет" || bad "внутренние функции журнала остались"
[ "$(q -c "select (count(*) = 4)::text from pg_proc p where p.oid in (to_regprocedure('public.eq_edit_order(uuid,text,text,boolean,text,numeric)'), to_regprocedure('public.eq_edit_line(uuid,text,int)'), to_regprocedure('public.eq_add_line(uuid,text,text,int)'), to_regprocedure('public.eq_delete_line(uuid)')) and position('eq_admin_edit_log' in p.prosrc) = 0 and p.proconfig = array['search_path=public']")" = true ] && ok "прежние тела восстановлены (без журнала, search_path = public)" || bad "тела не восстановлены"
[ "$(q -c "select (count(*) = 4)::text from pg_proc p where p.oid in (to_regprocedure('public.eq_edit_order(uuid,text,text,boolean,text,numeric)'), to_regprocedure('public.eq_edit_line(uuid,text,int)'), to_regprocedure('public.eq_add_line(uuid,text,text,int)'), to_regprocedure('public.eq_delete_line(uuid)')) and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')")" = true ] && ok "права функций после отката прежние" || bad "права функций изменились"
[ "$(fp)" = "$before" ] && ok "откат не меняет заказы, строки и события" || bad "откат изменил данные"
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f db/migrations/0249_eq_admin_edit_journal.sql >/dev/null && ok "повторное применение 0249 после отката" || bad "повторное применение не удалось"
[ "$(fp)" = "$before" ] && ok "повторное применение не меняет данные" || bad "повторное применение изменило данные"
exit $fail
