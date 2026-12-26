-- pgTAP: #1308 часть 2б (0465). Взнос за матч: филиал и группа дохода = снимок группы ребенка при назначении взноса.
-- Условия: docs/acceptance/match-fee-branch-snapshot-1308.md (М1–М7).
begin;
create extension if not exists pgtap;
select plan(16);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0465_match_fee_branch_snapshot.sql
\i db/migrations/0465_match_fee_branch_snapshot.sql
select ok(not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r
  where p.oid in (to_regprocedure('owner_private.income_dims(uuid[],date,date)'), to_regprocedure('public.match_fee_branch_snap()'))
    and has_function_privilege(r, p.oid, 'execute')), 'М7: при привилегиях по умолчанию Supabase и повторном запуске функции закрыты для клиентских ролей');
select is((select count(*)::int from pg_trigger where tgname = 'match_fees_branch_snap' and tgrelid = 'public.match_fees'::regclass and not tgisinternal), 1, 'М7: один триггер снимка после повторного запуска');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00013095c001', 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00013095a001', 1309501, 'Владелец А', false, '00000000-0000-0000-0000-00013095c001');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00013095b001', '00000000-0000-0000-0000-00013095a001', 'owner', '00000000-0000-0000-0000-00013095c001', 'тест');
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-00013095e001', '00000000-0000-0000-0000-00013095c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-00013095e002', '00000000-0000-0000-0000-00013095c001', 'U11', 'Red Garden');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00013095d001', '00000000-0000-0000-0000-00013095c001', '00000000-0000-0000-0000-00013095e002', 'М1 новый', 'active'),
  ('00000000-0000-0000-0000-00013095d002', '00000000-0000-0000-0000-00013095c001', '00000000-0000-0000-0000-00013095e001', 'М2 старый', 'active'),
  ('00000000-0000-0000-0000-00013095d003', '00000000-0000-0000-0000-00013095c001', null, 'М3 без группы', 'active');
insert into matches (id, club_id, played_on, team) values ('00000000-0000-0000-0000-00013095f001', '00000000-0000-0000-0000-00013095c001', '2026-11-08', 'U11');
-- М3: взнос до миграции (триггеры выключены, снимка нет)
insert into match_fees (match_id, player_id, amount) values ('00000000-0000-0000-0000-00013095f001', '00000000-0000-0000-0000-00013095d002', 30);
set local session_replication_role = origin;
-- М1, М4: новые взносы, снимок пишет триггер; поданные значения снимка игнорируются
insert into match_fees (match_id, player_id, amount, branch_group_id, branch, branch_snap_at) values
  ('00000000-0000-0000-0000-00013095f001', '00000000-0000-0000-0000-00013095d001', 30, '00000000-0000-0000-0000-00013095e001', 'Подмена', '2000-01-01'),
  ('00000000-0000-0000-0000-00013095f001', '00000000-0000-0000-0000-00013095d003', 30, null, null, null);

select ok((select branch_group_id = '00000000-0000-0000-0000-00013095e002' and branch = 'Red Garden' and branch_snap_at > '2020-01-01'
  from match_fees where match_id = '00000000-0000-0000-0000-00013095f001' and player_id = '00000000-0000-0000-0000-00013095d001'), 'М1: снимок = группа и филиал ребенка при назначении, а не поданные клиентом');
select ok((select branch_snap_at is null from match_fees where match_id = '00000000-0000-0000-0000-00013095f001' and player_id = '00000000-0000-0000-0000-00013095d002'), 'М3: у старого взноса снимка нет');
select ok((select branch_snap_at is not null and branch_group_id is null and branch is null
  from match_fees where match_id = '00000000-0000-0000-0000-00013095f001' and player_id = '00000000-0000-0000-0000-00013095d003'), 'М4: ребенок без группы: снимок есть, группы и филиала нет');

-- М2: перевод ребенка и обновление строки (сумма, отметка оплаты) снимок не меняют
update players set group_id = '00000000-0000-0000-0000-00013095e001' where id = '00000000-0000-0000-0000-00013095d001';
update match_fees set amount = 35, branch = 'Подмена', branch_group_id = '00000000-0000-0000-0000-00013095e001', branch_snap_at = null
 where match_id = '00000000-0000-0000-0000-00013095f001' and player_id = '00000000-0000-0000-0000-00013095d001';
select ok((select amount = 35 and branch = 'Red Garden' and branch_group_id = '00000000-0000-0000-0000-00013095e002' and branch_snap_at is not null
  from match_fees where match_id = '00000000-0000-0000-0000-00013095f001' and player_id = '00000000-0000-0000-0000-00013095d001'), 'М2: сумма меняется, снимок нет');

set local session_replication_role = replica;
insert into match_payments (id, match_id, player_id, amount, paid_on, method, cancels) values
  ('00000000-0000-0000-0000-00013096a001', '00000000-0000-0000-0000-00013095f001', '00000000-0000-0000-0000-00013095d001', 35, '2026-11-10', 'Наличные', null),
  ('00000000-0000-0000-0000-00013096a002', '00000000-0000-0000-0000-00013095f001', '00000000-0000-0000-0000-00013095d001', -35, '2026-11-11', 'Наличные', '00000000-0000-0000-0000-00013096a001'),
  ('00000000-0000-0000-0000-00013096a003', '00000000-0000-0000-0000-00013095f001', '00000000-0000-0000-0000-00013095d001', 35, '2026-11-12', 'Перевод', null),
  ('00000000-0000-0000-0000-00013096a004', '00000000-0000-0000-0000-00013095f001', '00000000-0000-0000-0000-00013095d002', 30, '2026-11-10', 'Наличные', null),
  ('00000000-0000-0000-0000-00013096a005', '00000000-0000-0000-0000-00013095f001', '00000000-0000-0000-0000-00013095d003', 30, '2026-11-10', 'Наличные', null);
set local session_replication_role = origin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.f(j jsonb, part text, k text, v text) returns numeric language sql as $$
  select coalesce((select (e ->> 'total_sum')::numeric from jsonb_array_elements(j -> part) e where (e ->> k) is not distinct from v), -999999)
$$;
select pg_temp.as_user('00000000-0000-0000-0000-00013095a001');
create temp table bd on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30') j;
reset role;

select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Red Garden'), 35::numeric, 'М1, М5: Red Garden = оплата 35, ее отмена -35 и новая оплата 35 по снимку взноса');
select is(pg_temp.f((select j from bd), 'by_location', 'location', null), 60::numeric, 'М3, М4: филиал не определен = старый взнос 30 и ребенок без группы 30');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U11'), 35::numeric, 'М2: группа по снимку U11, хотя ребенок переведен в U9');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9'), 30::numeric, 'М3: старый взнос как раньше: текущая группа');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', null), 30::numeric, 'М4: группа не определена');
select is((select (e ->> 'reversals_sum')::numeric from bd, jsonb_array_elements(j -> 'by_location') e where e ->> 'location' = 'Red Garden'), -35::numeric, 'М5: отмена наследует филиал взноса');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_location') e), 95::numeric, 'М6: сумма по филиалам = итогу');
select is((select (j -> 'current' ->> 'total_sum')::numeric from bd), 95::numeric, 'М6: итог периода не изменился');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013095c001'::uuid], '2026-11-01', '2026-11-30')), 5,
  'М6: строк столько же, сколько поступлений');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013095c001'::uuid], '2026-11-01', '2026-11-30') d where d.source = 'match'), 5,
  'М6: все строки этого периода из взносов за матч');

select * from finish();
rollback;
