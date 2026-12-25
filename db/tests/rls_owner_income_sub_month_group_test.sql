-- pgTAP: #1308 часть 1 (0456). Абонемент в разрезах владельца: группа и филиал абонемента оплачиваемого месяца.
-- Условия: docs/acceptance/owner-income-sub-month-group-1308.md (У1–У7).
begin;
create extension if not exists pgtap;
select plan(17);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0456_income_sub_month_group.sql
\i db/migrations/0456_income_sub_month_group.sql
select ok(not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r
  where p.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)') and has_function_privilege(r, p.oid, 'execute')),
  'У7: при привилегиях по умолчанию Supabase и повторном запуске income_dims закрыта для клиентских ролей');
select ok((select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] from pg_proc p
  where p.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)')), 'У7: security definer, stable, search_path пустой');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00013080c001', 'Клуб А'), ('00000000-0000-0000-0000-00013080c002', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00013080a001', 1308001, 'Владелец А', false, '00000000-0000-0000-0000-00013080c001'),
  ('00000000-0000-0000-0000-00013080a002', 1308002, 'Владелец Б', false, '00000000-0000-0000-0000-00013080c002');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00013080b001', '00000000-0000-0000-0000-00013080a001', 'owner', '00000000-0000-0000-0000-00013080c001', 'тест'),
  ('00000000-0000-0000-0000-00013080b002', '00000000-0000-0000-0000-00013080a002', 'owner', '00000000-0000-0000-0000-00013080c002', 'тест');
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-00013080e001', '00000000-0000-0000-0000-00013080c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-00013080e002', '00000000-0000-0000-0000-00013080c001', 'U11', 'Red Garden');
-- П1 в ноябре был в U9, потом переведен в U11; П2 сейчас в U9; П3 в U11, у ноябрьского абонемента группы нет.
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00013080d001', '00000000-0000-0000-0000-00013080c001', '00000000-0000-0000-0000-00013080e002', 'П1', 'active'),
  ('00000000-0000-0000-0000-00013080d002', '00000000-0000-0000-0000-00013080c001', '00000000-0000-0000-0000-00013080e001', 'П2', 'active'),
  ('00000000-0000-0000-0000-00013080d003', '00000000-0000-0000-0000-00013080c001', '00000000-0000-0000-0000-00013080e002', 'П3', 'active');
insert into subscriptions (id, player_id, group_id, month, amount_due) values
  ('00000000-0000-0000-0000-00013081a001', '00000000-0000-0000-0000-00013080d001', '00000000-0000-0000-0000-00013080e001', '2026-11-01', 100),
  ('00000000-0000-0000-0000-00013081a002', '00000000-0000-0000-0000-00013080d001', '00000000-0000-0000-0000-00013080e002', '2026-12-01', 200),
  ('00000000-0000-0000-0000-00013081a003', '00000000-0000-0000-0000-00013080d003', null, '2026-11-01', 30);
insert into camps (id, club_id, name, starts_on, ends_on, location) values
  ('00000000-0000-0000-0000-00013080f001', '00000000-0000-0000-0000-00013080c001', 'Сбор', '2026-11-10', '2026-11-20', 'Surami');
insert into camp_participants (id, camp_id, player_id, amount) values
  ('00000000-0000-0000-0000-00013081b001', '00000000-0000-0000-0000-00013080f001', '00000000-0000-0000-0000-00013080d001', 40);
insert into payments (id, player_id, subscription_id, amount, paid_on, for_month, method, cancels) values
  -- У1: ноябрь П1 по subscription_id: U9, хотя сейчас П1 в U11
  ('00000000-0000-0000-0000-00013082a001', '00000000-0000-0000-0000-00013080d001', '00000000-0000-0000-0000-00013081a001', 100, '2026-11-05', null, 'Наличные', null),
  -- У2: отмена без subscription_id находит абонемент по (игрок, месяц): тоже U9
  ('00000000-0000-0000-0000-00013082a002', '00000000-0000-0000-0000-00013080d001', null, -100, '2026-11-19', null, 'Наличные', '00000000-0000-0000-0000-00013082a001'),
  -- У2: оплата 25 ноября за декабрь, абонемент декабря в U11
  ('00000000-0000-0000-0000-00013082a003', '00000000-0000-0000-0000-00013080d001', null, 200, '2026-11-25', '2026-12-01', 'Перевод', null),
  -- У3: прошлый месяц без абонемента: не определено
  ('00000000-0000-0000-0000-00013082a004', '00000000-0000-0000-0000-00013080d002', null, 50, '2026-11-06', null, 'Наличные', null),
  -- У4: оплата вперед (месяц платежа позже месяца оплаты): текущая группа U9
  ('00000000-0000-0000-0000-00013082a005', '00000000-0000-0000-0000-00013080d002', null, 70, '2026-11-28', '2099-01-01', 'Перевод', null),
  -- У3: абонемент без группы: не определено
  ('00000000-0000-0000-0000-00013082a006', '00000000-0000-0000-0000-00013080d003', '00000000-0000-0000-0000-00013081a003', 30, '2026-11-07', null, 'Наличные', null);
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method) values
  ('00000000-0000-0000-0000-00013082b001', '00000000-0000-0000-0000-00013080f001', '00000000-0000-0000-0000-00013081b001', '00000000-0000-0000-0000-00013080d001', 40, '2026-11-12', 'payment', 'Перевод');
set local session_replication_role = origin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.f(j jsonb, part text, k text, v text) returns numeric language sql as $$
  select coalesce((select (e ->> 'total_sum')::numeric from jsonb_array_elements(j -> part) e where (e ->> k) is not distinct from v), -999999)
$$;

select pg_temp.as_user('00000000-0000-0000-0000-00013080a001');
create temp table bd on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30') j;
select pg_temp.as_user('00000000-0000-0000-0000-00013080a002');
create temp table bd2 on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30') j;
reset role;

select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9'), 70::numeric, 'У1, У2, У4: U9 = абонемент ноября 100, его отмена -100, оплата вперед 70');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U11'), 240::numeric, 'У2, У5: U11 = оплата за декабрь 200 и сбор 40 по текущей группе');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', null), 80::numeric, 'У3: группа не определена = 50 без абонемента и 30 у абонемента без группы');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Isani'), 70::numeric, 'У1: филиал Isani по группе абонемента ноября');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Red Garden'), 200::numeric, 'У2: филиал Red Garden по абонементу декабря');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Surami'), 40::numeric, 'У5: сбор по-прежнему по месту сбора');
select is(pg_temp.f((select j from bd), 'by_location', 'location', null), 80::numeric, 'У3: филиал не определен = 80, не текущая группа');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_group') e), 390::numeric, 'У6: сумма по группам = итогу');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_location') e), 390::numeric, 'У6: сумма по филиалам = итогу');
select is((select (j -> 'current' ->> 'total_sum')::numeric from bd), 390::numeric, 'У6: итог периода не изменился');
select is((select (e ->> 'reversals_sum')::numeric from bd, jsonb_array_elements(j -> 'by_group') e where e ->> 'group_name' = 'U9'), -100::numeric, 'У2: отмена видна в той же группе, что и платеж');
select is((select jsonb_array_length(j -> 'by_group') from bd2), 0, 'У7: владелец другого клуба этих поступлений не видит');

-- У3, У4 на границе: оплата за свой месяц без абонемента не берет текущую группу, оплата вперед берет
select is((select d.group_id from owner_private.income_dims(array['00000000-0000-0000-0000-00013080c001'::uuid], '2026-11-01', '2026-11-30') d
  where d.source_id = '00000000-0000-0000-0000-00013082a004'), null::uuid, 'У3: оплата за свой месяц без абонемента: group_id null');
select is((select d.group_id from owner_private.income_dims(array['00000000-0000-0000-0000-00013080c001'::uuid], '2026-11-01', '2026-11-30') d
  where d.source_id = '00000000-0000-0000-0000-00013082a005'), '00000000-0000-0000-0000-00013080e001'::uuid, 'У4: оплата вперед: текущая группа');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013080c001'::uuid], '2026-11-01', '2026-11-30')), 7,
  'У6: строк столько же, сколько поступлений (соединение с абонементами не размножает строки)');

select * from finish();
rollback;
