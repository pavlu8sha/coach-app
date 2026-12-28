-- pgTAP: #1308 часть 2е (0469). Взнос за турнир: филиал и группа дохода = снимок группы ребенка при назначении взноса.
-- Условия: docs/acceptance/tournament-fee-branch-snapshot-1308.md (Ф1–Ф7).
begin;
create extension if not exists pgtap;
select plan(21);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0469_tournament_fee_branch_snapshot.sql
\i db/migrations/0469_tournament_fee_branch_snapshot.sql
select ok(not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r
  where p.oid in (to_regprocedure('owner_private.income_dims(uuid[],date,date)'), to_regprocedure('public.tournament_fee_branch_snap()'))
    and has_function_privilege(r, p.oid, 'execute')), 'Ф7: при привилегиях по умолчанию Supabase и повторном запуске функции закрыты для клиентских ролей');
select is((select count(*)::int from pg_trigger where tgname = 'tournament_fees_branch_snap' and tgrelid = 'public.tournament_fees'::regclass and not tgisinternal), 1, 'Ф7: один триггер снимка после повторного запуска');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00013069c001', 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00013069a001', 1307091, 'Владелец А', false, '00000000-0000-0000-0000-00013069c001'),
  ('00000000-0000-0000-0000-00013069a002', 1307092, 'Админ А', true, '00000000-0000-0000-0000-00013069c001');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00013069b001', '00000000-0000-0000-0000-00013069a001', 'owner', '00000000-0000-0000-0000-00013069c001', 'тест');
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-00013069e001', '00000000-0000-0000-0000-00013069c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-00013069e002', '00000000-0000-0000-0000-00013069c001', 'U11', 'Red Garden');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00013069d001', '00000000-0000-0000-0000-00013069c001', '00000000-0000-0000-0000-00013069e002', 'Ф1 новый', 'active'),
  ('00000000-0000-0000-0000-00013069d002', '00000000-0000-0000-0000-00013069c001', '00000000-0000-0000-0000-00013069e001', 'Ф2 старый', 'active'),
  ('00000000-0000-0000-0000-00013069d003', '00000000-0000-0000-0000-00013069c001', null, 'Ф3 без группы', 'active'),
  ('00000000-0000-0000-0000-00013069d004', '00000000-0000-0000-0000-00013069c001', '00000000-0000-0000-0000-00013069e002', 'Ф8 состав', 'active');
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values ('00000000-0000-0000-0000-00013069f001', '00000000-0000-0000-0000-00013069c001', 'U11', 'cup', 'Кубок', 30, '2026-11-08');
-- Ф3: взнос до миграции (триггеры выключены, снимка нет)
insert into tournament_fees (tournament_id, player_id, amount) values ('00000000-0000-0000-0000-00013069f001', '00000000-0000-0000-0000-00013069d002', 30);
set local session_replication_role = origin;
-- Ф1, Ф4: новые взносы, снимок пишет триггер; поданные значения снимка игнорируются
insert into tournament_fees (tournament_id, player_id, amount, branch_group_id, branch, branch_snap_at) values
  ('00000000-0000-0000-0000-00013069f001', '00000000-0000-0000-0000-00013069d001', 30, '00000000-0000-0000-0000-00013069e001', 'Подмена', '2000-01-01'),
  ('00000000-0000-0000-0000-00013069f001', '00000000-0000-0000-0000-00013069d003', 30, null, null, null);

select ok((select branch_group_id = '00000000-0000-0000-0000-00013069e002' and branch = 'Red Garden' and branch_snap_at > '2020-01-01'
  from tournament_fees where tournament_id = '00000000-0000-0000-0000-00013069f001' and player_id = '00000000-0000-0000-0000-00013069d001'), 'Ф1: снимок = группа и филиал ребенка при назначении, а не поданные клиентом');
select ok((select branch_snap_at is null from tournament_fees where tournament_id = '00000000-0000-0000-0000-00013069f001' and player_id = '00000000-0000-0000-0000-00013069d002'), 'Ф3: у старого взноса снимка нет');
select ok((select branch_snap_at is not null and branch_group_id is null and branch is null
  from tournament_fees where tournament_id = '00000000-0000-0000-0000-00013069f001' and player_id = '00000000-0000-0000-0000-00013069d003'), 'Ф4: ребенок без группы: снимок есть, группы и филиала нет');

-- Ф2: перевод ребенка и обновление строки (сумма, отметка оплаты) снимок не меняют
update players set group_id = '00000000-0000-0000-0000-00013069e001' where id = '00000000-0000-0000-0000-00013069d001';
update tournament_fees set amount = 35, branch = 'Подмена', branch_group_id = '00000000-0000-0000-0000-00013069e001', branch_snap_at = null
 where tournament_id = '00000000-0000-0000-0000-00013069f001' and player_id = '00000000-0000-0000-0000-00013069d001';
select ok((select amount = 35 and branch = 'Red Garden' and branch_group_id = '00000000-0000-0000-0000-00013069e002' and branch_snap_at is not null
  from tournament_fees where tournament_id = '00000000-0000-0000-0000-00013069f001' and player_id = '00000000-0000-0000-0000-00013069d001'), 'Ф2: сумма меняется, снимок нет');

set local session_replication_role = replica;
insert into tournament_payments (id, tournament_id, player_id, amount, paid_on, method, cancels) values
  ('00000000-0000-0000-0000-00013070a001', '00000000-0000-0000-0000-00013069f001', '00000000-0000-0000-0000-00013069d001', 35, '2026-11-10', 'Наличные', null),
  ('00000000-0000-0000-0000-00013070a002', '00000000-0000-0000-0000-00013069f001', '00000000-0000-0000-0000-00013069d001', -35, '2026-11-11', 'Наличные', '00000000-0000-0000-0000-00013070a001'),
  ('00000000-0000-0000-0000-00013070a003', '00000000-0000-0000-0000-00013069f001', '00000000-0000-0000-0000-00013069d001', 35, '2026-11-12', 'Перевод', null),
  ('00000000-0000-0000-0000-00013070a004', '00000000-0000-0000-0000-00013069f001', '00000000-0000-0000-0000-00013069d002', 30, '2026-11-10', 'Наличные', null),
  ('00000000-0000-0000-0000-00013070a005', '00000000-0000-0000-0000-00013069f001', '00000000-0000-0000-0000-00013069d003', 30, '2026-11-10', 'Наличные', null);
set local session_replication_role = origin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.f(j jsonb, part text, k text, v text) returns numeric language sql as $$
  select coalesce((select (e ->> 'total_sum')::numeric from jsonb_array_elements(j -> part) e where (e ->> k) is not distinct from v), -999999)
$$;
select pg_temp.as_user('00000000-0000-0000-0000-00013069a001');
create temp table bd on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30') j;
reset role;

select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Red Garden'), 35::numeric, 'Ф1, Ф5: Red Garden = оплата 35, ее отмена -35 и новая оплата 35 по снимку взноса');
select is(pg_temp.f((select j from bd), 'by_location', 'location', null), 60::numeric, 'Ф3, Ф4: филиал не определен = старый взнос 30 и ребенок без группы 30');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U11'), 35::numeric, 'Ф2: группа по снимку U11, хотя ребенок переведен в U9');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9'), 30::numeric, 'Ф3: старый взнос как раньше: текущая группа');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', null), 30::numeric, 'Ф4: группа не определена');
select is((select (e ->> 'reversals_sum')::numeric from bd, jsonb_array_elements(j -> 'by_location') e where e ->> 'location' = 'Red Garden'), -35::numeric, 'Ф5: отмена наследует филиал взноса');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_location') e), 95::numeric, 'Ф6: сумма по филиалам = итогу');
select is((select (j -> 'current' ->> 'total_sum')::numeric from bd), 95::numeric, 'Ф6: итог периода не изменился');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013069c001'::uuid], '2026-11-01', '2026-11-30')), 5,
  'Ф6: строк столько же, сколько поступлений');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013069c001'::uuid], '2026-11-01', '2026-11-30') d where d.source = 'tournament'), 5,
  'Ф6: все строки этого периода из взносов за турнир');

-- Ф8: взнос через состав события (живая функция event_roster_add) и вставка списком, как в копии состава event_create
select pg_temp.as_user('00000000-0000-0000-0000-00013069a002');
select public.event_roster_add('00000000-0000-0000-0000-00013069f001', array['00000000-0000-0000-0000-00013069d004'::uuid]);
reset role;
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values ('00000000-0000-0000-0000-00013069f002', '00000000-0000-0000-0000-00013069c001', 'U11', 'cup', 'Копия', 40, '2026-11-20');
insert into tournament_fees (tournament_id, player_id, amount)
  select '00000000-0000-0000-0000-00013069f002', f.player_id, 40 from tournament_fees f where f.tournament_id = '00000000-0000-0000-0000-00013069f001' on conflict do nothing;
select ok((select branch_group_id = '00000000-0000-0000-0000-00013069e002' and branch = 'Red Garden' and branch_snap_at is not null from tournament_fees
  where tournament_id = '00000000-0000-0000-0000-00013069f001' and player_id = '00000000-0000-0000-0000-00013069d004'), 'Ф8: добавление в состав пишет снимок');
select is((select count(*)::int from tournament_fees f where f.tournament_id = '00000000-0000-0000-0000-00013069f002' and f.branch_snap_at is not null), 4, 'Ф8: копия состава пишет снимок каждому');
select ok((select f.branch = 'Isani' and f.branch_group_id = '00000000-0000-0000-0000-00013069e001' from tournament_fees f
  where f.tournament_id = '00000000-0000-0000-0000-00013069f002' and f.player_id = '00000000-0000-0000-0000-00013069d001'), 'Ф8: в копии группа на момент копии, а не снимок старого события');
-- удаление оплаченного взноса запрещает страж, поэтому строка снимается при выключенных триггерах
set local session_replication_role = replica;
delete from tournament_fees where tournament_id = '00000000-0000-0000-0000-00013069f001' and player_id = '00000000-0000-0000-0000-00013069d002';
set local session_replication_role = origin;
select is((select count(*)::int || '/' || sum(d.amount)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013069c001'::uuid], '2026-11-01', '2026-11-30') d
  where d.location is null and d.group_id = '00000000-0000-0000-0000-00013069e001'), '1/30', 'Ф3: оплата, чей взнос удален: филиал не определен, группа текущая');
update groups set name = 'U11-A', location = 'Новая площадка' where id = '00000000-0000-0000-0000-00013069e002';
select ok((select branch = 'Red Garden' from tournament_fees where tournament_id = '00000000-0000-0000-0000-00013069f001' and player_id = '00000000-0000-0000-0000-00013069d004'), 'Ф2: смена филиала у группы снимок взноса не меняет');

select * from finish();
rollback;
