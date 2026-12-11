-- pgTAP: #269 шаг 5, результат по направлениям и филиалам (0271). Условия: docs/acceptance/owner-finance-269-directions-2026-12-11.md (Н1–Н8).
begin;
create extension if not exists pgtap;
select plan(30);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0271_owner_directions.sql
select is((select count(*)::int from pg_proc p where p.oid = to_regprocedure('public.owner_direction_report(date,date)') and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')), 1, 'Н1: RPC SECURITY DEFINER с пустым search_path, исполняет только authenticated (при привилегиях Supabase по умолчанию)');
\i db/migrations/0271_owner_directions.sql
select is((select count(*)::int from pg_proc p where p.oid = to_regprocedure('public.owner_direction_report(date,date)') and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'Н1: нет динамического SQL и обработчиков исключений; повторный запуск миграции проходит');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269d0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269d0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269d0a01', 940841, 'Админ',   true,  '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a03', 940843, 'Тренер',  false, '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a06', 940846, 'Владелец А', false, '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a07', 940847, 'Владелец Б', false, '00000000-0000-0000-0000-0000269d0c02');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000269d0b01', '00000000-0000-0000-0000-0000269d0a06', 'owner', '00000000-0000-0000-0000-0000269d0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269d0b02', '00000000-0000-0000-0000-0000269d0a07', 'owner', '00000000-0000-0000-0000-0000269d0c02', 'тест');
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-0000269d0d01', '00000000-0000-0000-0000-0000269d0c01', 'Игрок А1', 'active'),
  ('00000000-0000-0000-0000-0000269d0d02', '00000000-0000-0000-0000-0000269d0c02', 'Игрок Б1', 'active');
insert into club_events (id, club_id, name, starts_on, base_price, status) values
  ('00000000-0000-0000-0000-0000269d1001', '00000000-0000-0000-0000-0000269d0c01', 'Пикник А', '2026-12-20', 50, 'active'),
  ('00000000-0000-0000-0000-0000269d1002', '00000000-0000-0000-0000-0000269d0c02', 'Пикник Б', '2026-12-20', 50, 'active'),
  ('00000000-0000-0000-0000-0000269d1003', '00000000-0000-0000-0000-0000269d0c01', 'Без бюджета', '2026-12-21', 10, 'active');
insert into camps (id, club_id, name, starts_on, ends_on) values
  ('00000000-0000-0000-0000-0000269d1101', '00000000-0000-0000-0000-0000269d0c01', 'Сбор А', '2027-01-02', '2027-01-09');
insert into camp_participants (id, camp_id, player_id) values ('00000000-0000-0000-0000-0000269d1201', '00000000-0000-0000-0000-0000269d1101', '00000000-0000-0000-0000-0000269d0d01');
insert into service_payments (id, kind, op, ref_id, player_id, amount, paid_on, method, recorded_at) values
  ('00000000-0000-0000-0000-0000269d2001', 'event', 'payment', '00000000-0000-0000-0000-0000269d1001', '00000000-0000-0000-0000-0000269d0d01', 100, '2026-12-01', 'Наличные', now()),
  ('00000000-0000-0000-0000-0000269d2002', 'event', 'payment', '00000000-0000-0000-0000-0000269d1001', '00000000-0000-0000-0000-0000269d0d01', 50, '2026-12-02', 'Перевод', now()),
  ('00000000-0000-0000-0000-0000269d2003', 'event', 'payment', '00000000-0000-0000-0000-0000269d1002', '00000000-0000-0000-0000-0000269d0d02', 999, '2026-12-02', 'Перевод', now());
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method, recorded_at) values
  ('00000000-0000-0000-0000-0000269d2101', '00000000-0000-0000-0000-0000269d1101', '00000000-0000-0000-0000-0000269d1201', '00000000-0000-0000-0000-0000269d0d01', 200, '2026-12-03', 'payment', 'Наличные', now()),
  ('00000000-0000-0000-0000-0000269d2102', '00000000-0000-0000-0000-0000269d1101', '00000000-0000-0000-0000-0000269d1201', '00000000-0000-0000-0000-0000269d0d01', -50, '2026-12-04', 'refund', 'Наличные', now());
insert into owner_private.expense_categories (id, club_id, name) values
  ('00000000-0000-0000-0000-0000269d3001', '00000000-0000-0000-0000-0000269d0c01', 'Аренда'),
  ('00000000-0000-0000-0000-0000269d3002', '00000000-0000-0000-0000-0000269d0c02', 'Аренда Б');
insert into owner_private.expenses (id, club_id, category_id, spent_on, amount) values
  ('00000000-0000-0000-0000-0000269d3101', '00000000-0000-0000-0000-0000269d0c01', '00000000-0000-0000-0000-0000269d3001', '2026-12-05', 40),
  ('00000000-0000-0000-0000-0000269d3102', '00000000-0000-0000-0000-0000269d0c01', '00000000-0000-0000-0000-0000269d3001', '2026-12-06', 25),
  ('00000000-0000-0000-0000-0000269d3103', '00000000-0000-0000-0000-0000269d0c01', '00000000-0000-0000-0000-0000269d3001', '2026-12-07', 999),
  ('00000000-0000-0000-0000-0000269d3104', '00000000-0000-0000-0000-0000269d0c02', '00000000-0000-0000-0000-0000269d3002', '2026-12-05', 77);
update owner_private.expenses set voided_at = now(), void_reason = 'тест' where id = '00000000-0000-0000-0000-0000269d3103';
insert into owner_private.expense_targets (expense_id, club_id, target_kind, target_id) values
  ('00000000-0000-0000-0000-0000269d3101', '00000000-0000-0000-0000-0000269d0c01', 'event', '00000000-0000-0000-0000-0000269d1001'),
  ('00000000-0000-0000-0000-0000269d3102', '00000000-0000-0000-0000-0000269d0c01', 'camp', '00000000-0000-0000-0000-0000269d1101');
update camps set location = 'Red Garden' where id = '00000000-0000-0000-0000-0000269d1101';
update owner_private.expenses set location = 'Red Garden' where id = '00000000-0000-0000-0000-0000269d3101';
insert into owner_private.expenses (id, club_id, category_id, spent_on, amount, location) values
  ('00000000-0000-0000-0000-0000269d3105', '00000000-0000-0000-0000-0000269d0c01', '00000000-0000-0000-0000-0000269d3001', '2026-12-09', 60, 'Isani'),
  ('00000000-0000-0000-0000-0000269d3106', '00000000-0000-0000-0000-0000269d0c01', '00000000-0000-0000-0000-0000269d3001', '2026-12-09', 15, null),
  ('00000000-0000-0000-0000-0000269d3107', '00000000-0000-0000-0000-0000269d0c01', '00000000-0000-0000-0000-0000269d3001', '2027-02-01', 500, null);
set local session_replication_role = origin;

create function audit_n(a text) returns int language sql security definer as $$ select count(*)::int from public.audit_log where action = a $$;
grant execute on function audit_n(text) to authenticated;
create function ev_expense_total() returns numeric language sql security definer as $$ select coalesce(sum(amount), 0) from owner_private.expenses where voided_at is null and club_id = '00000000-0000-0000-0000-0000269d0c01' $$;
grant execute on function ev_expense_total() to authenticated;
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

select as_user('00000000-0000-0000-0000-0000269d0a06');
create temp table r1 on commit drop as select public.owner_direction_report(date '2026-12-01', date '2026-12-31') j;
grant select on r1 to authenticated;
select is((select (j ->> 'received_total')::numeric from r1), 300::numeric, 'Н5: получено: мероприятие 150 + сбор 150 (чужой клуб не входит), возврат учтён');
select is((select (j ->> 'expenses_total')::numeric from r1), 140::numeric, 'Н4: расходы клуба: 40 + 25 + 60 + 15 (отменённый, чужой и вне периода не входят)');
select is((select (j ->> 'expenses_direct')::numeric from r1), 65::numeric, 'Н4: прямые расходы: привязанные 40 (мероприятие) + 25 (сбор)');
select is((select (j ->> 'expenses_general')::numeric from r1), 75::numeric, 'Н4: общие расходы 140 − 65, привязанный расход не считается дважды');
select is((select (j ->> 'expenses_direct')::numeric + (j ->> 'expenses_general')::numeric - (j ->> 'expenses_total')::numeric from r1), 0::numeric, 'Н4: прямые + общие = расходы клуба');
select is((select jsonb_array_length(j -> 'directions') from r1), 2, 'Н1: два направления с деньгами (сборы и мероприятия)');
select is((select (x ->> 'received')::numeric from r1, jsonb_array_elements(r1.j -> 'directions') x where x ->> 'source' = 'camp'), 150::numeric, 'Н5: сбор: платёж 200 минус возврат 50');
select is((select (x ->> 'direct_expense')::numeric from r1, jsonb_array_elements(r1.j -> 'directions') x where x ->> 'source' = 'camp'), 25::numeric, 'Н1: прямые расходы сборов 25');
select is((select (x ->> 'direct_expense')::numeric from r1, jsonb_array_elements(r1.j -> 'directions') x where x ->> 'source' = 'service' and x ->> 'kind' = 'event'), 40::numeric, 'Н1: прямые расходы мероприятий 40');
select is((select (x ->> 'received')::numeric from r1, jsonb_array_elements(r1.j -> 'directions') x where x ->> 'source' = 'service' and x ->> 'kind' = 'event'), 150::numeric, 'Н1: мероприятия получено 150');
select is((select jsonb_array_length(j -> 'items') from r1), 2, 'Н1: список: мероприятие и сбор с данными (мероприятие без бюджета и платежей не входит)');
select is((select (x ->> 'result')::numeric from r1, jsonb_array_elements(r1.j -> 'items') x where x ->> 'kind' = 'event'), 110::numeric, 'Н1: результат мероприятия 150 − 40');
select is((select (x ->> 'result')::numeric from r1, jsonb_array_elements(r1.j -> 'items') x where x ->> 'kind' = 'camp'), 125::numeric, 'Н1: результат сбора 150 − 25');
select is((select sum((x ->> 'direct_expense')::numeric) from r1, jsonb_array_elements(r1.j -> 'items') x), 65::numeric, 'Н4: сумма прямых расходов списка равна прямым расходам отчёта');
select is((select jsonb_array_length(j -> 'expenses_by_location') from r1), 3, 'Н1: расходы по филиалам: Red Garden, Isani и без филиала');
select is((select (x ->> 'total')::numeric from r1, jsonb_array_elements(r1.j -> 'expenses_by_location') x where x ->> 'location' is null), 40::numeric, 'Н1: расходы без филиала 25 + 15');
select is((select count(*)::int from r1, jsonb_array_elements(r1.j -> 'branches') x), 2, 'Н1: филиалы по деньгам: Red Garden (сбор) и без филиала') ;
select is((select (public.owner_direction_report(date '2026-12-01', date '2026-12-31') ->> 'received_total')::numeric), 300::numeric, 'Н2: повторный вызов даёт то же (чтение)');
select is((select (public.owner_direction_report(date '2027-02-01', date '2027-02-28') ->> 'expenses_total')::numeric), 500::numeric, 'Н7: другой период: расход 500');
select is((select jsonb_array_length(public.owner_direction_report(date '2025-01-01', date '2025-01-31') -> 'directions')), 0, 'Н7: пустой период: направлений нет');
select throws_ok($$select public.owner_direction_report(date '2026-12-31', date '2026-12-01')$$, '22023', 'bad period', 'Н7: начало позже конца');
select throws_ok($$select public.owner_direction_report(null, date '2026-12-01')$$, '22023', 'bad period', 'Н7: нет даты');
select throws_ok($$select public.owner_direction_report(date '2024-01-01', date '2026-12-01')$$, '22023', 'bad period', 'Н7: период длиннее допустимого');
select as_user('00000000-0000-0000-0000-0000269d0a07');
select is((select (public.owner_direction_report(date '2026-12-01', date '2026-12-31') ->> 'received_total')::numeric), 999::numeric, 'Н1: владелец другого клуба видит только свой клуб (999)');
select is((select (public.owner_direction_report(date '2026-12-01', date '2026-12-31') ->> 'expenses_direct')::numeric), 0::numeric, 'Н1: чужие привязки не видны');
select as_user('00000000-0000-0000-0000-0000269d0a01');
select throws_ok($$select public.owner_direction_report(date '2026-12-01', date '2026-12-31')$$, '42501', null, 'Н1: администратор не владелец, отказ');
select as_user('00000000-0000-0000-0000-0000269d0a03');
select throws_ok($$select public.owner_direction_report(date '2026-12-01', date '2026-12-31')$$, '42501', null, 'Н1: тренер, отказ');
select as_user('00000000-0000-0000-0000-0000269d0a06');
select is(audit_n('owner_direction_report'), 0, 'Н2: чтение ничего не пишет в журнал');
select * from finish();
rollback;
