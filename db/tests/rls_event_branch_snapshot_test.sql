-- pgTAP: #1308 часть 2в (0466). Мероприятие клуба: филиал и группа дохода = снимок группы ребенка при записи на мероприятие.
-- Условия: docs/acceptance/event-branch-snapshot-1308.md (Е1–Е7).
begin;
create extension if not exists pgtap;
select plan(15);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0466_event_branch_snapshot.sql
\i db/migrations/0466_event_branch_snapshot.sql
select ok(not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r
  where p.oid in (to_regprocedure('owner_private.income_dims(uuid[],date,date)'), to_regprocedure('public.club_event_participant_branch_snap()'))
    and has_function_privilege(r, p.oid, 'execute')), 'Е7: при привилегиях по умолчанию Supabase и повторном запуске функции закрыты для клиентских ролей');
select is((select count(*)::int from pg_trigger where tgname = 'club_event_participants_branch_snap' and tgrelid = 'public.club_event_participants'::regclass and not tgisinternal), 1, 'Е7: один триггер снимка после повторного запуска');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00013097c001', 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00013097a001', 1309701, 'Владелец А', false, '00000000-0000-0000-0000-00013097c001');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00013097b001', '00000000-0000-0000-0000-00013097a001', 'owner', '00000000-0000-0000-0000-00013097c001', 'тест');
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-00013097e001', '00000000-0000-0000-0000-00013097c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-00013097e002', '00000000-0000-0000-0000-00013097c001', 'U11', 'Red Garden');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00013097d001', '00000000-0000-0000-0000-00013097c001', '00000000-0000-0000-0000-00013097e002', 'Е1 новый', 'active'),
  ('00000000-0000-0000-0000-00013097d002', '00000000-0000-0000-0000-00013097c001', '00000000-0000-0000-0000-00013097e001', 'Е2 старый', 'active'),
  ('00000000-0000-0000-0000-00013097d003', '00000000-0000-0000-0000-00013097c001', null, 'Е3 без группы', 'active');
insert into club_events (id, club_id, name, starts_on, base_price, status) values
  ('00000000-0000-0000-0000-00013097f001', '00000000-0000-0000-0000-00013097c001', 'Праздник', '2026-11-08', 40, 'active');
-- Е3: запись до миграции (триггеры выключены, снимка нет)
insert into club_event_participants (id, event_id, player_id) values
  ('00000000-0000-0000-0000-00013098b002', '00000000-0000-0000-0000-00013097f001', '00000000-0000-0000-0000-00013097d002');
set local session_replication_role = origin;
-- Е1, Е4: новые записи, снимок пишет триггер; поданные значения снимка игнорируются
insert into club_event_participants (id, event_id, player_id, branch_group_id, branch, branch_snap_at) values
  ('00000000-0000-0000-0000-00013098b001', '00000000-0000-0000-0000-00013097f001', '00000000-0000-0000-0000-00013097d001', '00000000-0000-0000-0000-00013097e001', 'Подмена', '2000-01-01'),
  ('00000000-0000-0000-0000-00013098b003', '00000000-0000-0000-0000-00013097f001', '00000000-0000-0000-0000-00013097d003', null, null, null);

select ok((select branch_group_id = '00000000-0000-0000-0000-00013097e002' and branch = 'Red Garden' and branch_snap_at > '2020-01-01'
  from club_event_participants where id = '00000000-0000-0000-0000-00013098b001'), 'Е1: снимок = группа и филиал ребенка при записи, а не поданные клиентом');
select ok((select branch_snap_at is null from club_event_participants where id = '00000000-0000-0000-0000-00013098b002'), 'Е3: у старой записи снимка нет');
select ok((select branch_snap_at is not null and branch_group_id is null and branch is null
  from club_event_participants where id = '00000000-0000-0000-0000-00013098b003'), 'Е4: ребенок без группы: снимок есть, группы и филиала нет');

-- Е2: перевод ребенка, отмена записи и повторная запись снимок не меняют
update players set group_id = '00000000-0000-0000-0000-00013097e001' where id = '00000000-0000-0000-0000-00013097d001';
set local session_replication_role = replica;
update club_event_participants set status = 'cancelled' where id = '00000000-0000-0000-0000-00013098b001';
set local session_replication_role = origin;
update club_event_participants set status = 'active', branch = 'Подмена', branch_group_id = '00000000-0000-0000-0000-00013097e001', branch_snap_at = null
 where id = '00000000-0000-0000-0000-00013098b001';
select ok((select status = 'active' and branch = 'Red Garden' and branch_group_id = '00000000-0000-0000-0000-00013097e002' and branch_snap_at is not null
  from club_event_participants where id = '00000000-0000-0000-0000-00013098b001'), 'Е2: повторная запись после отмены и перевод снимок не меняют');

set local session_replication_role = replica;
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op) values
  ('00000000-0000-0000-0000-00013099a001', 'event', '00000000-0000-0000-0000-00013097f001', '00000000-0000-0000-0000-00013097d001', 25, '2026-11-05', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-00013099a002', 'event', '00000000-0000-0000-0000-00013097f001', '00000000-0000-0000-0000-00013097d001', 15, '2026-11-06', 'Перевод', 'payment'),
  ('00000000-0000-0000-0000-00013099a003', 'event', '00000000-0000-0000-0000-00013097f001', '00000000-0000-0000-0000-00013097d002', 40, '2026-11-05', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-00013099a004', 'event', '00000000-0000-0000-0000-00013097f001', '00000000-0000-0000-0000-00013097d003', 40, '2026-11-05', 'Наличные', 'payment');
set local session_replication_role = origin;

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.f(j jsonb, part text, k text, v text) returns numeric language sql as $$
  select coalesce((select (e ->> 'total_sum')::numeric from jsonb_array_elements(j -> part) e where (e ->> k) is not distinct from v), -999999)
$$;
select pg_temp.as_user('00000000-0000-0000-0000-00013097a001');
create temp table bd on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30') j;
reset role;

select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Red Garden'), 40::numeric, 'Е1, Е5: Red Garden = обе оплаты ребенка по снимку записи');
select is(pg_temp.f((select j from bd), 'by_location', 'location', null), 80::numeric, 'Е3, Е4: филиал не определен = старая запись 40 и ребенок без группы 40');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U11'), 40::numeric, 'Е2: группа по снимку U11, хотя ребенок переведен в U9');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9'), 40::numeric, 'Е3: старая запись как раньше: текущая группа');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', null), 40::numeric, 'Е4: группа не определена');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_location') e), 120::numeric, 'Е6: сумма по филиалам = итогу');
select is((select (j -> 'current' ->> 'total_sum')::numeric from bd), 120::numeric, 'Е6: итог периода не изменился');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013097c001'::uuid], '2026-11-01', '2026-11-30')), 4,
  'Е6: строк столько же, сколько поступлений');
select is((select count(*)::int from owner_private.income_dims(array['00000000-0000-0000-0000-00013097c001'::uuid], '2026-11-01', '2026-11-30') d where d.source = 'service'), 4,
  'Е6: все строки этого периода из оплат мероприятия');

select * from finish();
rollback;
