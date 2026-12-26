-- pgTAP: #1308 часть 2а (0460). Сбор: филиал и группа дохода = снимок группы ребенка при записи на сбор.
-- Условия: docs/acceptance/camp-branch-snapshot-1308.md (С1–С7).
begin;
create extension if not exists pgtap;
select plan(18);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0460_camp_branch_snapshot.sql
\i db/migrations/0460_camp_branch_snapshot.sql
select ok(not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r
  where p.oid in (to_regprocedure('owner_private.income_dims(uuid[],date,date)'), to_regprocedure('public.camp_participant_branch_snap()'))
    and has_function_privilege(r, p.oid, 'execute')), 'С7: при привилегиях по умолчанию Supabase и повторном запуске функции закрыты для клиентских ролей');
select is((select count(*)::int from pg_trigger where tgname = 'camp_participants_branch_snap' and tgrelid = 'public.camp_participants'::regclass and not tgisinternal), 1, 'С7: один триггер снимка после повторного запуска');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00013090c001', 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00013090a001', 1309001, 'Владелец А', false, '00000000-0000-0000-0000-00013090c001');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00013090b001', '00000000-0000-0000-0000-00013090a001', 'owner', '00000000-0000-0000-0000-00013090c001', 'тест');
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-00013090e001', '00000000-0000-0000-0000-00013090c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-00013090e002', '00000000-0000-0000-0000-00013090c001', 'U11', 'Red Garden');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00013090d001', '00000000-0000-0000-0000-00013090c001', '00000000-0000-0000-0000-00013090e002', 'С1 новый', 'active'),
  ('00000000-0000-0000-0000-00013090d002', '00000000-0000-0000-0000-00013090c001', '00000000-0000-0000-0000-00013090e001', 'С2 старый', 'active'),
  ('00000000-0000-0000-0000-00013090d003', '00000000-0000-0000-0000-00013090c001', null, 'С3 без группы', 'active');
insert into camps (id, club_id, name, starts_on, ends_on, location) values
  ('00000000-0000-0000-0000-00013090f001', '00000000-0000-0000-0000-00013090c001', 'Сбор', '2026-11-10', '2026-11-20', 'Surami');
-- С3: запись до миграции (триггеры выключены, снимка нет)
insert into camp_participants (id, camp_id, player_id, amount) values
  ('00000000-0000-0000-0000-00013091b002', '00000000-0000-0000-0000-00013090f001', '00000000-0000-0000-0000-00013090d002', 300);
set local session_replication_role = origin;
-- С1, С4: новые записи, снимок пишет триггер; поданные клиентом значения снимка игнорируются
insert into camp_participants (id, camp_id, player_id, amount, branch_group_id, branch, branch_snap_at) values
  ('00000000-0000-0000-0000-00013091b001', '00000000-0000-0000-0000-00013090f001', '00000000-0000-0000-0000-00013090d001', 300, '00000000-0000-0000-0000-00013090e001', 'Подмена', '2000-01-01'),
  ('00000000-0000-0000-0000-00013091b003', '00000000-0000-0000-0000-00013090f001', '00000000-0000-0000-0000-00013090d003', 300, null, null, null);

select is((select branch_group_id from camp_participants where id = '00000000-0000-0000-0000-00013091b001'), '00000000-0000-0000-0000-00013090e002'::uuid, 'С1: снимок группы = группа ребенка при записи, а не поданная клиентом');
select is((select branch from camp_participants where id = '00000000-0000-0000-0000-00013091b001'), 'Red Garden', 'С1: снимок филиала = филиал группы');
select ok((select branch_snap_at > '2020-01-01' from camp_participants where id = '00000000-0000-0000-0000-00013091b001'), 'С1: время снимка ставит сервер');
select ok((select branch_snap_at is null from camp_participants where id = '00000000-0000-0000-0000-00013091b002'), 'С3: у старой записи снимка нет');
select ok((select branch_snap_at is not null and branch_group_id is null and branch is null from camp_participants where id = '00000000-0000-0000-0000-00013091b003'), 'С4: ребенок без группы: снимок есть, группы и филиала нет');

-- С2: перевод ребенка и попытка изменить снимок не меняют его
update players set group_id = '00000000-0000-0000-0000-00013090e001' where id = '00000000-0000-0000-0000-00013090d001';
update camp_participants set branch = 'Подмена', branch_group_id = '00000000-0000-0000-0000-00013090e001', branch_snap_at = null where id = '00000000-0000-0000-0000-00013091b001';
select ok((select branch = 'Red Garden' and branch_group_id = '00000000-0000-0000-0000-00013090e002' and branch_snap_at is not null from camp_participants where id = '00000000-0000-0000-0000-00013091b001'), 'С2: снимок не меняется ни переводом, ни обновлением строки');

set local session_replication_role = replica;
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method) values
  ('00000000-0000-0000-0000-00013092b001', '00000000-0000-0000-0000-00013090f001', '00000000-0000-0000-0000-00013091b001', '00000000-0000-0000-0000-00013090d001', 300, '2026-11-12', 'payment', 'Перевод'),
  ('00000000-0000-0000-0000-00013092b002', '00000000-0000-0000-0000-00013090f001', '00000000-0000-0000-0000-00013091b001', '00000000-0000-0000-0000-00013090d001', -50, '2026-11-20', 'refund', 'Наличные'),
  ('00000000-0000-0000-0000-00013092b003', '00000000-0000-0000-0000-00013090f001', '00000000-0000-0000-0000-00013091b002', '00000000-0000-0000-0000-00013090d002', 200, '2026-11-12', 'payment', 'Перевод'),
  ('00000000-0000-0000-0000-00013092b004', '00000000-0000-0000-0000-00013090f001', '00000000-0000-0000-0000-00013091b003', '00000000-0000-0000-0000-00013090d003', 100, '2026-11-12', 'payment', 'Наличные');
set local session_replication_role = origin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.f(j jsonb, part text, k text, v text) returns numeric language sql as $$
  select coalesce((select (e ->> 'total_sum')::numeric from jsonb_array_elements(j -> part) e where (e ->> k) is not distinct from v), -999999)
$$;
select pg_temp.as_user('00000000-0000-0000-0000-00013090a001');
create temp table bd on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30') j;
reset role;

select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Red Garden'), 250::numeric, 'С1, С5: Red Garden = взнос 300 и возврат -50 по снимку записи');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Surami'), 200::numeric, 'С3: старая запись как раньше: место сбора');
select is(pg_temp.f((select j from bd), 'by_location', 'location', null), 100::numeric, 'С4: ребенок без группы при записи: филиал не определен');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U11'), 250::numeric, 'С2: группа по снимку U11, хотя ребенок переведен в U9');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9'), 200::numeric, 'С3: старая запись как раньше: текущая группа');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', null), 100::numeric, 'С4: группа не определена');
select is((select (e ->> 'reversals_sum')::numeric from bd, jsonb_array_elements(j -> 'by_location') e where e ->> 'location' = 'Red Garden'), -50::numeric, 'С5: возврат наследует филиал записи');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_location') e), 550::numeric, 'С6: сумма по филиалам = итогу');
select is((select (j -> 'current' ->> 'total_sum')::numeric from bd), 550::numeric, 'С6: итог периода не изменился');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013090c001'::uuid], '2026-11-01', '2026-11-30')), 4,
  'С6: строк столько же, сколько поступлений');

select * from finish();
rollback;
