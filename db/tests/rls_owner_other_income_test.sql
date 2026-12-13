-- pgTAP: #269 шаг 4б, прочие поступления вручную (0275). Условия: docs/acceptance/owner-finance-269-other-income-2026-12-11.md (П1–П7).
begin;
create extension if not exists pgtap;
select plan(48);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0275_owner_other_income.sql
select is((select count(*)::int from pg_proc p where p.oid in (to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid)'), to_regprocedure('public.owner_other_income_void(uuid,text)'), to_regprocedure('public.owner_other_income_list(date,date,boolean)'), to_regprocedure('public.owner_report_summary(date,date)'), to_regprocedure('public.owner_event_budget(text,uuid)'), to_regprocedure('public.owner_direction_report(date,date)')) and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')), 6, 'П1: шесть RPC SECURITY DEFINER с пустым search_path, исполняет только authenticated (при привилегиях Supabase по умолчанию)');
\i db/migrations/0275_owner_other_income.sql
-- 0278 (#1023) пересоздаёт функции с p_request и удаляет прежние сигнатуры, которые вернул повтор старой миграции
\i db/migrations/0278_owner_request_id.sql
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('owner_other_income_add', 'owner_other_income_void', 'owner_other_income_list', 'owner_report_summary', 'owner_event_budget', 'owner_direction_report') and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'П1: нет динамического SQL и обработчиков исключений; повторный запуск миграции проходит');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269d0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269d0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269d0a01', 940941, 'Админ',   true,  '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a03', 940943, 'Тренер',  false, '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a06', 940946, 'Владелец А', false, '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a07', 940947, 'Владелец Б', false, '00000000-0000-0000-0000-0000269d0c02');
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
-- строки бюджета
set local session_replication_role = replica;
insert into owner_private.event_budget_lines (id, club_id, target_kind, target_id, name, line_type, planned) values
  ('00000000-0000-0000-0000-0000269d4001', '00000000-0000-0000-0000-0000269d0c01', 'event', '00000000-0000-0000-0000-0000269d1001', 'Спонсор', 'income', 500),
  ('00000000-0000-0000-0000-0000269d4002', '00000000-0000-0000-0000-0000269d0c01', 'event', '00000000-0000-0000-0000-0000269d1001', 'Аренда', 'expense', 100),
  ('00000000-0000-0000-0000-0000269d4003', '00000000-0000-0000-0000-0000269d0c01', 'event', '00000000-0000-0000-0000-0000269d1001', 'Старая', 'income', 50),
  ('00000000-0000-0000-0000-0000269d4004', '00000000-0000-0000-0000-0000269d0c01', 'camp', '00000000-0000-0000-0000-0000269d1101', 'Спонсор сбора', 'income', 300);
update owner_private.event_budget_lines set archived_at = now() where id = '00000000-0000-0000-0000-0000269d4003';
set local session_replication_role = origin;

select as_user('00000000-0000-0000-0000-0000269d0a06');
create temp table a1 on commit drop as select public.owner_other_income_add(date '2026-12-10', 300, 'Спонсор Альфа', 'Перевод', 'на кубок', 'event', '00000000-0000-0000-0000-0000269d1001', '00000000-0000-0000-0000-0000269d4001') j;
grant select on a1 to authenticated;
create temp table a2 on commit drop as select public.owner_other_income_add(date '2026-12-09', 100, 'Друг клуба', 'Наличные', null, null, null, null) j;
grant select on a2 to authenticated;
create temp table a3 on commit drop as select public.owner_other_income_add(date '2026-12-10', 80, 'Спонсор сбора', null, null, 'camp', '00000000-0000-0000-0000-0000269d1101', null) j;
grant select on a3 to authenticated;
select is((select (j ->> 'amount')::numeric from a1), 300::numeric, 'П2: поступление записано с привязкой к мероприятию и строке дохода');
select is((select j ->> 'target_name' from a1), 'Пикник А', 'П5: в ответе название цели');
select is((select j ->> 'target_kind' from a2), null, 'П2: без привязки к цели допустимо');
select is(audit_n('owner_other_income.add'), 3, 'П1: три записи в журнале изменений');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 0, 'x', null, null, null, null, null)$$, '22023', 'bad amount', 'П2: сумма 0');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10000000.01, 'x', null, null, null, null, null)$$, '22023', 'bad amount', 'П2: сумма больше предела');
select throws_ok($$select public.owner_other_income_add(date '2099-01-01', 10, 'x', null, null, null, null, null)$$, '22023', 'bad date', 'П2: дата в будущем');
select throws_ok($$select public.owner_other_income_add(((now() at time zone 'Asia/Tbilisi')::date + 1), 10, 'x', null, null, null, null, null)$$, '22023', 'bad date', 'П2: завтрашняя дата отклоняется (не в будущем)');
select throws_ok($$select public.owner_other_income_add(date '2000-01-01', 10, 'x', null, null, null, null, null)$$, '22023', 'bad date', 'П2: дата старше пяти лет');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, '   ', null, null, null, null, null)$$, '22023', 'bad source', 'П2: пустой источник');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, repeat('я', 121), null, null, null, null, null)$$, '22023', 'bad source', 'П2: источник длиннее 120');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, 'x', 'Карта', null, null, null, null)$$, '22023', 'bad method', 'П2: неизвестный способ');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, 'x', null, null, 'event', null, null)$$, '22023', 'bad target', 'П5: вид без цели');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, 'x', null, null, 'event', '00000000-0000-0000-0000-0000269d1002', null)$$, '22023', 'bad target', 'П5: мероприятие чужого клуба');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, 'x', null, null, null, null, '00000000-0000-0000-0000-0000269d4001')$$, '22023', 'bad line', 'П5: строка без цели');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, 'x', null, null, 'event', '00000000-0000-0000-0000-0000269d1001', '00000000-0000-0000-0000-0000269d4002')$$, '22023', 'bad line', 'П5: строка типа «расход»');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, 'x', null, null, 'event', '00000000-0000-0000-0000-0000269d1001', '00000000-0000-0000-0000-0000269d4003')$$, '22023', 'bad line', 'П5: строка в архиве');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, 'x', null, null, 'event', '00000000-0000-0000-0000-0000269d1001', '00000000-0000-0000-0000-0000269d4004')$$, '22023', 'bad line', 'П5: строка другой цели');
select throws_ok($$select * from owner_private.other_income$$, '42501', null, 'П1: таблица закрыта для authenticated');
select throws_ok($$update owner_private.other_income set amount = 1$$, '42501', null, 'П1: прямая правка запрещена');

-- отчёты (владелец клуба А)
create temp table rp on commit drop as select public.owner_report_summary(date '2026-12-01', date '2026-12-31') j;
grant select on rp to authenticated;
select is((select (j ->> 'other_income')::numeric from rp), 480::numeric, 'П3: прочие в «Итогах за период»: 300 + 100 + 80');
select is((select (j ->> 'received')::numeric from rp), 300::numeric, 'П3: «Получено» от родителей не изменилось (150 + 150)');
select is((select j -> 'net' from rp), 'null'::jsonb, 'П3: чистое движение скрыто без отметки полноты');
select public.owner_report_set_complete(true);
select is((select (public.owner_report_summary(date '2026-12-01', date '2026-12-31') ->> 'net')::numeric), 300::numeric + 480 - 140, 'П3: чистое движение = получено + прочие − расходы (300 + 480 − 140)');
create temp table bd on commit drop as select public.owner_event_budget('event', '00000000-0000-0000-0000-0000269d1001') j;
grant select on bd to authenticated;
select is((select (j ->> 'fact_other_income')::numeric from bd), 300::numeric, 'П3: карточка мероприятия: прочие 300');
select is((select (j ->> 'fact_income')::numeric from bd), 150::numeric, 'П3: платежи участников отдельно (150)');
select is((select (j ->> 'result_fact')::numeric from bd), 150::numeric + 300 - 40, 'П3: результат карточки учитывает прочие (150 + 300 − 40)');
select is((select (x ->> 'fact_other')::numeric from bd, jsonb_array_elements(bd.j -> 'lines') x where x ->> 'name' = 'Спонсор'), 300::numeric, 'П3: у строки дохода виден факт прочих');
create temp table dr on commit drop as select public.owner_direction_report(date '2026-12-01', date '2026-12-31') j;
grant select on dr to authenticated;
select is((select (j ->> 'other_income_total')::numeric from dr), 480::numeric, 'П4: направления: прочие 480');
select is((select (j ->> 'other_income_unlinked')::numeric from dr), 100::numeric, 'П4: из них без привязки 100');
select is((select (x ->> 'result')::numeric from dr, jsonb_array_elements(dr.j -> 'items') x where x ->> 'kind' = 'event'), 150::numeric + 300 - 40, 'П4: результат мероприятия включает привязанные прочие');
select is((select (x ->> 'result')::numeric from dr, jsonb_array_elements(dr.j -> 'items') x where x ->> 'kind' = 'camp'), 150::numeric + 80 - 25, 'П4: результат сбора включает прочие 80');
select is((select (j ->> 'received_total')::numeric from dr), 300::numeric, 'П4: «Получено» в направлениях не изменилось');

-- список и отмена
select is((select (public.owner_other_income_list(date '2026-12-01', date '2026-12-31', false) ->> 'total_sum')::numeric), 480::numeric, 'П1: журнал: сумма за месяц');
select throws_ok(format($$select public.owner_other_income_void(%L, '')$$, (select j ->> 'id' from a2)), '22023', 'reason required', 'П1: отмена без причины');
select lives_ok(format($$select public.owner_other_income_void(%L, 'ошибочно')$$, (select j ->> 'id' from a2)), 'П1: отмена с причиной');
select throws_ok(format($$select public.owner_other_income_void(%L, 'ещё раз')$$, (select j ->> 'id' from a2)), '22023', 'voided', 'П1: повторная отмена');
select is((select (public.owner_report_summary(date '2026-12-01', date '2026-12-31') ->> 'other_income')::numeric), 380::numeric, 'П3: отменённое нигде не считается (итоги)');
select is((select (public.owner_direction_report(date '2026-12-01', date '2026-12-31') ->> 'other_income_total')::numeric), 380::numeric, 'П3: отменённое не считается (направления)');
select is((select jsonb_array_length(public.owner_other_income_list(date '2026-12-01', date '2026-12-31', true) -> 'items')), 3, 'П1: с отменёнными в журнале три записи');
select is(audit_n('owner_other_income.void'), 1, 'П1: отмена записана в журнал изменений');

select lives_ok($$select public.owner_other_income_add(((now() at time zone 'Asia/Tbilisi')::date), 1, 'Сегодня', null, null, null, null, null)$$, 'П2: сегодняшняя дата принимается');

-- изоляция и права
select as_user('00000000-0000-0000-0000-0000269d0a07');
select is((select (public.owner_report_summary(date '2026-12-01', date '2026-12-31') ->> 'other_income')::numeric), 0::numeric, 'П1: владелец другого клуба не видит чужие поступления');
select throws_ok(format($$select public.owner_other_income_void(%L, 'чужое')$$, (select j ->> 'id' from a1)), '22023', 'not found', 'П1: чужое поступление не отменить');
select as_user('00000000-0000-0000-0000-0000269d0a01');
select throws_ok($$select public.owner_other_income_add(date '2026-12-10', 10, 'x', null, null, null, null, null)$$, '42501', null, 'П1: администратор не владелец, отказ');
select as_user('00000000-0000-0000-0000-0000269d0a03');
select throws_ok($$select public.owner_other_income_list(date '2026-12-01', date '2026-12-31', false)$$, '42501', null, 'П1: тренер, отказ');
select * from finish();
rollback;
