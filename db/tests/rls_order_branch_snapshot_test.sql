-- pgTAP: #1308 часть 2г (0467). Заказ экипировки: филиал и группа дохода = снимок группы ребенка при оформлении заказа.
-- Условия: docs/acceptance/order-branch-snapshot-1308.md (З1–З7).
begin;
create extension if not exists pgtap;
select plan(16);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0467_order_branch_snapshot.sql
\i db/migrations/0467_order_branch_snapshot.sql
select ok(not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r
  where p.oid in (to_regprocedure('owner_private.income_dims(uuid[],date,date)'), to_regprocedure('public.equipment_order_branch_snap()'))
    and has_function_privilege(r, p.oid, 'execute')), 'З7: при привилегиях по умолчанию Supabase и повторном запуске функции закрыты для клиентских ролей');
select is((select count(*)::int from pg_trigger where tgname = 'equipment_orders_branch_snap' and tgrelid = 'public.equipment_orders'::regclass and not tgisinternal), 1, 'З7: один триггер снимка после повторного запуска');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00013100c001', 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00013100a001', 1310001, 'Владелец А', false, '00000000-0000-0000-0000-00013100c001');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00013100b001', '00000000-0000-0000-0000-00013100a001', 'owner', '00000000-0000-0000-0000-00013100c001', 'тест');
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-00013100e001', '00000000-0000-0000-0000-00013100c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-00013100e002', '00000000-0000-0000-0000-00013100c001', 'U11', 'Red Garden');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00013100d001', '00000000-0000-0000-0000-00013100c001', '00000000-0000-0000-0000-00013100e002', 'З1 новый', 'active'),
  ('00000000-0000-0000-0000-00013100d002', '00000000-0000-0000-0000-00013100c001', '00000000-0000-0000-0000-00013100e001', 'З2 старый', 'active'),
  ('00000000-0000-0000-0000-00013100d003', '00000000-0000-0000-0000-00013100c001', null, 'З3 без группы', 'active');
-- З3: заказ до миграции (триггеры выключены, снимка нет), место заказа Vake
insert into equipment_orders (id, club_id, player_id, ordered_on, source, status, location) values
  ('00000000-0000-0000-0000-00013100f002', '00000000-0000-0000-0000-00013100c001', '00000000-0000-0000-0000-00013100d002', '2026-11-01', 'admin', 'accepted', 'Vake');
set local session_replication_role = origin;
-- З1, З4: новые заказы, снимок пишет триггер; место заказа (касса) Isani не влияет, поданные значения снимка игнорируются
insert into equipment_orders (id, club_id, player_id, ordered_on, source, status, location, branch_group_id, branch, branch_snap_at) values
  ('00000000-0000-0000-0000-00013100f001', '00000000-0000-0000-0000-00013100c001', '00000000-0000-0000-0000-00013100d001', '2026-11-01', 'admin', 'accepted', 'Isani', '00000000-0000-0000-0000-00013100e001', 'Подмена', '2000-01-01'),
  ('00000000-0000-0000-0000-00013100f003', '00000000-0000-0000-0000-00013100c001', '00000000-0000-0000-0000-00013100d003', '2026-11-01', 'admin', 'accepted', 'Isani', null, null, null);

select ok((select branch_group_id = '00000000-0000-0000-0000-00013100e002' and branch = 'Red Garden' and branch_snap_at > '2020-01-01' and location = 'Isani'
  from equipment_orders where id = '00000000-0000-0000-0000-00013100f001'), 'З1: снимок = группа и филиал ребенка при оформлении, место заказа не меняется');
select ok((select branch_snap_at is null from equipment_orders where id = '00000000-0000-0000-0000-00013100f002'), 'З3: у старого заказа снимка нет');
select ok((select branch_snap_at is not null and branch_group_id is null and branch is null
  from equipment_orders where id = '00000000-0000-0000-0000-00013100f003'), 'З4: ребенок без группы: снимок есть, группы и филиала нет');

-- З2: перевод ребенка и правка заказа снимок не меняют
update players set group_id = '00000000-0000-0000-0000-00013100e001' where id = '00000000-0000-0000-0000-00013100d001';
update equipment_orders set inscription = 'LEV', branch = 'Подмена', branch_group_id = '00000000-0000-0000-0000-00013100e001', branch_snap_at = null where id = '00000000-0000-0000-0000-00013100f001';
select ok((select inscription = 'LEV' and branch = 'Red Garden' and branch_group_id = '00000000-0000-0000-0000-00013100e002' and branch_snap_at is not null
  from equipment_orders where id = '00000000-0000-0000-0000-00013100f001'), 'З2: правка заказа и перевод ребенка снимок не меняют');

set local session_replication_role = replica;
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op) values
  ('00000000-0000-0000-0000-000131009001', 'equipment', '00000000-0000-0000-0000-00013100f001', '00000000-0000-0000-0000-00013100d001', 50, '2026-11-05', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-000131009002', 'equipment', '00000000-0000-0000-0000-00013100f001', '00000000-0000-0000-0000-00013100d001', -10, '2026-11-06', 'Наличные', 'refund'),
  ('00000000-0000-0000-0000-000131009003', 'equipment', '00000000-0000-0000-0000-00013100f002', '00000000-0000-0000-0000-00013100d002', 30, '2026-11-05', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-000131009004', 'equipment', '00000000-0000-0000-0000-00013100f003', '00000000-0000-0000-0000-00013100d003', 20, '2026-11-05', 'Перевод', 'payment');
set local session_replication_role = origin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.f(j jsonb, part text, k text, v text) returns numeric language sql as $$
  select coalesce((select (e ->> 'total_sum')::numeric from jsonb_array_elements(j -> part) e where (e ->> k) is not distinct from v), -999999)
$$;
select pg_temp.as_user('00000000-0000-0000-0000-00013100a001');
create temp table bd on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30') j;
reset role;

select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Red Garden'), 40::numeric, 'З1, З5: Red Garden = оплата 50 и возврат -10 по снимку заказа');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Vake'), 30::numeric, 'З3: старый заказ как раньше: место заказа');
select is(pg_temp.f((select j from bd), 'by_location', 'location', null), 20::numeric, 'З4: филиал не определен = ребенок без группы');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Isani'), -999999::numeric, 'З1: место заказа (касса) Isani не становится филиалом дохода');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U11'), 40::numeric, 'З2: группа по снимку U11, хотя ребенок переведен в U9');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9'), 30::numeric, 'З3: старый заказ как раньше: текущая группа');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', null), 20::numeric, 'З4: группа не определена');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_location') e), 90::numeric, 'З6: сумма по филиалам = итогу');
select is((select (j -> 'current' ->> 'total_sum')::numeric from bd), 90::numeric, 'З6: итог периода не изменился');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013100c001'::uuid], '2026-11-01', '2026-11-30')), 4,
  'З6: строк столько же, сколько поступлений');

select * from finish();
rollback;
