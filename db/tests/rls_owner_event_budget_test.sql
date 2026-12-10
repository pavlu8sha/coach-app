-- pgTAP: #269 шаг 4а, бюджет мероприятий и сборов (0269). Условия: docs/acceptance/owner-finance-269-event-budget-2026-12-10.md (Б1–Б10).
begin;
create extension if not exists pgtap;
select plan(48);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0269_owner_event_budget.sql
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('owner_event_budget', 'owner_budget_line_save', 'owner_budget_line_archive', 'owner_expense_link', 'owner_expense_unlink', 'owner_event_expense_add', 'owner_budget_expense_candidates') and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')), 7, 'Б1: семь RPC SECURITY DEFINER с пустым search_path, исполняет только authenticated (при привилегиях Supabase по умолчанию)');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr where n.nspname = 'owner_private' and c.relname in ('event_budget_lines', 'expense_targets') and has_table_privilege(r, c.oid, pr)), 0, 'Б1: у двух таблиц нет прав у anon, authenticated, service_role');
\i db/migrations/0269_owner_event_budget.sql
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'owner_private') and p.proname in ('owner_event_budget', 'owner_budget_line_save', 'owner_budget_line_archive', 'owner_expense_link', 'owner_expense_unlink', 'owner_event_expense_add', 'owner_budget_expense_candidates', 'budget_target', 'budget_line_for_expense') and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'Б1: нет динамического SQL и обработчиков исключений; повторный запуск миграции проходит');

select ok((select p.provolatile = 'v' and pg_get_functiondef(p.oid) ~* 'for share' from pg_proc p where p.oid = to_regprocedure('owner_private.budget_line_for_expense(uuid,text,uuid,uuid,uuid)')), 'Б2: проверка строки блокирует её FOR SHARE и объявлена VOLATILE (не STABLE), гонка с архивированием закрыта');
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
-- без бюджета
create temp table b0 on commit drop as select public.owner_event_budget('event', '00000000-0000-0000-0000-0000269d1003') j;
grant select on b0 to authenticated;
select is((select (j ->> 'has_budget')::boolean from b0), false, 'Б6: без бюджета has_budget = false');
select is((select (j ->> 'fact_income')::numeric from b0), 0::numeric, 'Б6: без бюджета и платежей факт 0');
-- строки бюджета
create temp table l1 on commit drop as select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', null, 'Аренда поля', 'expense', 120) j;
create temp table l2 on commit drop as select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', null, 'Питание', 'expense', 80) j;
create temp table l3 on commit drop as select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', null, 'Взносы', 'income', 500) j;
grant select on l1, l2, l3 to authenticated;
select is(audit_n('owner_budget.line_add'), 3, 'Б2: три строки записаны в журнал');
select throws_ok($$select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', null, '', 'expense', 10)$$, '22023', 'bad name', 'Б2: пустое название');
select throws_ok($$select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', null, 'X', 'other', 10)$$, '22023', 'bad type', 'Б2: неверный тип');
select throws_ok($$select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', null, 'X', 'expense', 0)$$, '22023', 'bad amount', 'Б2: нулевая сумма');
select throws_ok($$select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', null, 'X', 'expense', 20000000)$$, '22023', 'bad amount', 'Б2: слишком большая сумма');
select throws_ok($$select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1002', null, 'Чужое', 'expense', 10)$$, '22023', 'bad target', 'Б1: мероприятие другого клуба недоступно');
select throws_ok($$select public.owner_budget_line_save('camp', '00000000-0000-0000-0000-0000269d1001', null, 'Не тот вид', 'expense', 10)$$, '22023', 'bad target', 'Б1: вид и id цели должны совпадать');
select throws_ok($$select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', (select (j ->> 'id')::uuid from l1), 'Аренда', 'income', 10)$$, '22023', 'bad type', 'Б2: тип строки менять нельзя');
select is((select (public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', (select (j ->> 'id')::uuid from l1), 'Аренда поля', 'expense', 100) ->> 'planned')::numeric), 100::numeric, 'Б2: сумму строки можно править');
select is(audit_n('owner_budget.line_update'), 1, 'Б2: правка строки в журнале');
-- привязки
select is((public.owner_expense_link('00000000-0000-0000-0000-0000269d3101', 'event', '00000000-0000-0000-0000-0000269d1001', (select (j ->> 'id')::uuid from l1)) ->> 'line_id')::uuid, (select (j ->> 'id')::uuid from l1), 'Б3: расход привязан к строке «Аренда»');
select throws_ok($$select public.owner_expense_link('00000000-0000-0000-0000-0000269d3101', 'event', '00000000-0000-0000-0000-0000269d1001', (select (j ->> 'id')::uuid from l3))$$, '22023', 'bad line', 'Б3: к строке-доходу расход привязать нельзя');
select throws_ok($$select public.owner_expense_link('00000000-0000-0000-0000-0000269d3104', 'event', '00000000-0000-0000-0000-0000269d1001', null)$$, '22023', 'bad expense', 'Б3: чужой расход');
select throws_ok($$select public.owner_expense_link('00000000-0000-0000-0000-0000269d3103', 'event', '00000000-0000-0000-0000-0000269d1001', null)$$, '22023', 'bad expense', 'Б3: отменённый расход привязать нельзя');
select lives_ok($$select public.owner_expense_link('00000000-0000-0000-0000-0000269d3102', 'event', '00000000-0000-0000-0000-0000269d1001', null)$$, 'Б3: расход можно привязать без строки');
select is(audit_n('owner_budget.expense_link'), 2, 'Б3: привязки в журнале');
-- новый расход из карточки, атомарно
select is((public.owner_event_expense_add('event', '00000000-0000-0000-0000-0000269d1001', (select (j ->> 'id')::uuid from l2), '00000000-0000-0000-0000-0000269d3001', date '2026-12-08', 30, null, 'Наличные', 'обед') ->> 'target_kind'), 'event', 'Б4: расход создан и привязан одним вызовом');
select throws_ok($$select public.owner_event_expense_add('event', '00000000-0000-0000-0000-0000269d1001', null, '00000000-0000-0000-0000-0000269d3001', date '2026-12-08', -5, null, 'Наличные', null)$$, '22023', null, 'Б4: неверная сумма расхода отклонена');
select is(ev_expense_total(), 95::numeric, 'Б4: после отказа расход не создан, итог журнала 40 + 25 + 30');
select throws_ok($$select public.owner_event_expense_add('event', '00000000-0000-0000-0000-0000269d1002', null, '00000000-0000-0000-0000-0000269d3001', date '2026-12-08', 5, null, 'Наличные', null)$$, '22023', 'bad target', 'Б4: чужое мероприятие');
-- карточка
create temp table b1 on commit drop as select public.owner_event_budget('event', '00000000-0000-0000-0000-0000269d1001') j;
grant select on b1 to authenticated;
select is((select (j ->> 'has_budget')::boolean from b1), true, 'Б6: бюджет есть');
select is((select (j ->> 'planned_expense')::numeric from b1), 180::numeric, 'Б7: плановые расходы 100 + 80');
select is((select (j ->> 'planned_income')::numeric from b1), 500::numeric, 'Б7: плановые доходы 500');
select is((select (j ->> 'fact_income')::numeric from b1), 150::numeric, 'Б5: факт доходов = платежи этого мероприятия (чужое не входит)');
select is((select (j ->> 'fact_expense')::numeric from b1), 95::numeric, 'Б7: факт расходов 40 + 25 + 30 (отменённый не входит)');
select is((select (j ->> 'fact_expense_no_line')::numeric from b1), 25::numeric, 'Б7: расходы без статьи 25');
select is((select (j ->> 'result_fact')::numeric from b1), 55::numeric, 'Б7: результат факта 150 − 95');
select is((select (x ->> 'fact')::numeric from b1, jsonb_array_elements(b1.j -> 'lines') x where x ->> 'name' = 'Аренда поля'), 40::numeric, 'Б7: факт по строке «Аренда поля» 40');
-- сбор
select is((select (public.owner_event_budget('camp', '00000000-0000-0000-0000-0000269d1101') ->> 'fact_income')::numeric), 150::numeric, 'Б5: факт сбора: платёж 200 минус возврат 50');
-- архив
select is((public.owner_budget_line_archive((select (j ->> 'id')::uuid from l2), true) ->> 'archived')::boolean, true, 'Б2: строку можно архивировать');
select throws_ok($$select public.owner_expense_link('00000000-0000-0000-0000-0000269d3102', 'event', '00000000-0000-0000-0000-0000269d1001', (select (j ->> 'id')::uuid from l2))$$, '22023', 'bad line', 'Б2: к архивной строке новые привязки не предлагаются');
select is((select (public.owner_event_budget('event', '00000000-0000-0000-0000-0000269d1001') ->> 'planned_expense')::numeric), 100::numeric, 'Б2: архивная строка не входит в план');
-- кандидаты, снятие привязки
select is((select jsonb_array_length(public.owner_budget_expense_candidates(date '2026-12-01', date '2026-12-31'))), 0, 'Б3: непривязанных расходов нет (отменённый и чужой не в списке)');
select is((public.owner_expense_unlink('00000000-0000-0000-0000-0000269d3102') ->> 'unlinked')::boolean, true, 'Б3: привязку можно снять');
select is((select jsonb_array_length(public.owner_budget_expense_candidates(date '2026-12-01', date '2026-12-31'))), 1, 'Б3: после снятия расход снова в кандидатах');
select throws_ok($$select public.owner_expense_unlink('00000000-0000-0000-0000-0000269d3102')$$, '22023', 'bad expense', 'Б3: повторное снятие');
select is(audit_n('owner_budget.expense_unlink'), 1, 'Б3: снятие в журнале');

-- доступ
select as_user('00000000-0000-0000-0000-0000269d0a07');
select throws_ok($$select public.owner_event_budget('event', '00000000-0000-0000-0000-0000269d1001')$$, '22023', 'bad target', 'Б1: владелец другого клуба не видит бюджет чужого мероприятия');
select as_user('00000000-0000-0000-0000-0000269d0a01');
select throws_ok($$select public.owner_event_budget('event', '00000000-0000-0000-0000-0000269d1001')$$, '42501', null, 'Б1: администратор не владелец, отказ');
select as_user('00000000-0000-0000-0000-0000269d0a03');
select throws_ok($$select public.owner_budget_line_save('event', '00000000-0000-0000-0000-0000269d1001', null, 'X', 'expense', 10)$$, '42501', null, 'Б1: тренер не может писать');
select throws_ok($$select * from owner_private.event_budget_lines$$, '42501', null, 'Б1: прямое чтение таблицы строк от authenticated отклонено');
select throws_ok($$select * from owner_private.expense_targets$$, '42501', null, 'Б1: прямое чтение таблицы связей от authenticated отклонено');
select * from finish();
rollback;
