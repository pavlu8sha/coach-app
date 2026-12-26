-- pgTAP: #1308 часть 2д (0468). Доп. и индивидуальная тренировка: филиал и группа дохода = снимок группы ребенка при записи.
-- Условия: docs/acceptance/training-branch-snapshot-1308.md (Т1–Т7).
begin;
create extension if not exists pgtap;
select plan(16);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0468_training_branch_snapshot.sql
\i db/migrations/0468_training_branch_snapshot.sql
select ok(not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r
  where p.oid in (to_regprocedure('owner_private.income_dims(uuid[],date,date)'), to_regprocedure('public.training_booking_branch_snap()'))
    and has_function_privilege(r, p.oid, 'execute')), 'Т7: при привилегиях по умолчанию Supabase и повторном запуске функции закрыты для клиентских ролей');
select is((select count(*)::int from pg_trigger where tgname in ('extra_bookings_branch_snap', 'individual_bookings_branch_snap') and not tgisinternal), 2, 'Т7: по одному триггеру снимка после повторного запуска');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00013101c001', 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00013101a001', 1310101, 'Владелец А', false, '00000000-0000-0000-0000-00013101c001');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00013101b001', '00000000-0000-0000-0000-00013101a001', 'owner', '00000000-0000-0000-0000-00013101c001', 'тест');
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-00013101e001', '00000000-0000-0000-0000-00013101c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-00013101e002', '00000000-0000-0000-0000-00013101c001', 'U11', 'Red Garden');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00013101d001', '00000000-0000-0000-0000-00013101c001', '00000000-0000-0000-0000-00013101e002', 'Т1 новый', 'active'),
  ('00000000-0000-0000-0000-00013101d002', '00000000-0000-0000-0000-00013101c001', '00000000-0000-0000-0000-00013101e001', 'Т2 старый', 'active'),
  ('00000000-0000-0000-0000-00013101d003', '00000000-0000-0000-0000-00013101c001', null, 'Т3 без группы', 'active');
insert into extra_sessions (id, club_id, starts_on, amount, place) values ('00000000-0000-0000-0000-00013101f001', '00000000-0000-0000-0000-00013101c001', '2026-11-07', 20, 'Vake');
insert into individual_sessions (id, club_id, external_id, starts_at) values ('00000000-0000-0000-0000-00013101f002', '00000000-0000-0000-0000-00013101c001', 'IND-2026-11-08-1000', '2026-11-08 10:00');
-- Т3: записи до миграции (триггеры выключены, снимка нет)
insert into extra_bookings (session_id, player_id) values ('00000000-0000-0000-0000-00013101f001', '00000000-0000-0000-0000-00013101d002');
insert into individual_bookings (session_id, player_id, amount) values ('00000000-0000-0000-0000-00013101f002', '00000000-0000-0000-0000-00013101d002', 50);
set local session_replication_role = origin;
-- Т1, Т4: новые записи, снимок пишет триггер; место тренировки Vake не влияет, поданные значения снимка игнорируются
insert into extra_bookings (session_id, player_id, branch_group_id, branch, branch_snap_at) values
  ('00000000-0000-0000-0000-00013101f001', '00000000-0000-0000-0000-00013101d001', '00000000-0000-0000-0000-00013101e001', 'Подмена', '2000-01-01'),
  ('00000000-0000-0000-0000-00013101f001', '00000000-0000-0000-0000-00013101d003', null, null, null);
insert into individual_bookings (session_id, player_id, amount) values ('00000000-0000-0000-0000-00013101f002', '00000000-0000-0000-0000-00013101d001', 50);

select ok((select branch_group_id = '00000000-0000-0000-0000-00013101e002' and branch = 'Red Garden' and branch_snap_at > '2020-01-01'
  from extra_bookings where session_id = '00000000-0000-0000-0000-00013101f001' and player_id = '00000000-0000-0000-0000-00013101d001'), 'Т1: доп. тренировка: снимок = группа и филиал ребенка при записи');
select ok((select branch_group_id = '00000000-0000-0000-0000-00013101e002' and branch = 'Red Garden' and branch_snap_at is not null
  from individual_bookings where session_id = '00000000-0000-0000-0000-00013101f002' and player_id = '00000000-0000-0000-0000-00013101d001'), 'Т1: индивидуальная: снимок = группа и филиал ребенка при записи');
select ok((select count(*) = 0 from extra_bookings where player_id = '00000000-0000-0000-0000-00013101d002' and branch_snap_at is not null)
  and (select count(*) = 0 from individual_bookings where player_id = '00000000-0000-0000-0000-00013101d002' and branch_snap_at is not null), 'Т3: у старых записей снимка нет');
select ok((select branch_snap_at is not null and branch_group_id is null and branch is null
  from extra_bookings where session_id = '00000000-0000-0000-0000-00013101f001' and player_id = '00000000-0000-0000-0000-00013101d003'), 'Т4: ребенок без группы: снимок есть, группы и филиала нет');

-- Т2: перевод ребенка и отметка посещения снимок не меняют
update players set group_id = '00000000-0000-0000-0000-00013101e001' where id = '00000000-0000-0000-0000-00013101d001';
update extra_bookings set attended = true, branch = 'Подмена', branch_group_id = '00000000-0000-0000-0000-00013101e001', branch_snap_at = null
 where session_id = '00000000-0000-0000-0000-00013101f001' and player_id = '00000000-0000-0000-0000-00013101d001';
select ok((select attended and branch = 'Red Garden' and branch_group_id = '00000000-0000-0000-0000-00013101e002' and branch_snap_at is not null
  from extra_bookings where session_id = '00000000-0000-0000-0000-00013101f001' and player_id = '00000000-0000-0000-0000-00013101d001'), 'Т2: отметка посещения и перевод ребенка снимок не меняют');

set local session_replication_role = replica;
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op) values
  ('00000000-0000-0000-0000-000131019001', 'extra', '00000000-0000-0000-0000-00013101f001', '00000000-0000-0000-0000-00013101d001', 20, '2026-11-07', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-000131019002', 'individual', '00000000-0000-0000-0000-00013101f002', '00000000-0000-0000-0000-00013101d001', 50, '2026-11-08', 'Перевод', 'payment'),
  ('00000000-0000-0000-0000-000131019003', 'extra', '00000000-0000-0000-0000-00013101f001', '00000000-0000-0000-0000-00013101d002', 20, '2026-11-07', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-000131019004', 'individual', '00000000-0000-0000-0000-00013101f002', '00000000-0000-0000-0000-00013101d002', 50, '2026-11-08', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-000131019005', 'extra', '00000000-0000-0000-0000-00013101f001', '00000000-0000-0000-0000-00013101d003', 20, '2026-11-07', 'Наличные', 'payment');
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op, cancels) values
  ('00000000-0000-0000-0000-000131019006', 'extra', '00000000-0000-0000-0000-00013101f001', '00000000-0000-0000-0000-00013101d001', -20, '2026-11-09', 'Наличные', 'reversal', '00000000-0000-0000-0000-000131019001');
set local session_replication_role = origin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.f(j jsonb, part text, k text, v text) returns numeric language sql as $$
  select coalesce((select (e ->> 'total_sum')::numeric from jsonb_array_elements(j -> part) e where (e ->> k) is not distinct from v), -999999)
$$;
select pg_temp.as_user('00000000-0000-0000-0000-00013101a001');
create temp table bd on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30') j;
reset role;

select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Red Garden'), 50::numeric, 'Т1, Т5: Red Garden = доп. 20 и ее отмена -20, индивидуальная 50 по снимку');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Vake'), 20::numeric, 'Т3: старая доп. тренировка как раньше: место тренировки');
select is(pg_temp.f((select j from bd), 'by_location', 'location', null), 70::numeric, 'Т3, Т4: не определен = старая индивидуальная 50 и ребенок без группы 20');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U11'), 50::numeric, 'Т2: группа по снимку U11, хотя ребенок переведен в U9');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9'), 70::numeric, 'Т3: старые записи как раньше: текущая группа');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', null), 20::numeric, 'Т4: группа не определена');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_location') e), 140::numeric, 'Т6: сумма по филиалам = итогу');
select is((select (j -> 'current' ->> 'total_sum')::numeric from bd), 140::numeric, 'Т6: итог периода не изменился');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013101c001'::uuid], '2026-11-01', '2026-11-30')), 6,
  'Т6: строк столько же, сколько поступлений');

select * from finish();
rollback;
