-- pgTAP: #269 шаг 3, отчёт «Итоги за период» (0267). Условия: docs/acceptance/owner-finance-269-report-2026-12-10.md (Д1–Д8).
begin;
create extension if not exists pgtap;
select plan(40);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0267_owner_report.sql
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('owner_report_summary', 'owner_report_set_complete') and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')), 2, 'Д1: два RPC SECURITY DEFINER с пустым search_path, исполняет только authenticated (при привилегиях Supabase по умолчанию)');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr where n.nspname = 'owner_private' and c.relname = 'report_sources' and has_table_privilege(r, c.oid, pr)), 0, 'Д1: у таблицы отметки полноты нет прав у anon, authenticated, service_role');
\i db/migrations/0267_owner_report.sql
select is((select count(*)::int from pg_proc p where p.oid in (to_regprocedure('public.owner_report_summary(date,date)'), to_regprocedure('public.owner_report_set_complete(boolean)')) and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'Д2: нет динамического SQL и обработчиков исключений; повторный запуск миграции проходит');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269c0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269c0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269c0a01', 930841, 'Админ',   true,  '00000000-0000-0000-0000-0000269c0c01'),
  ('00000000-0000-0000-0000-0000269c0a03', 930843, 'Тренер',  false, '00000000-0000-0000-0000-0000269c0c01'),
  ('00000000-0000-0000-0000-0000269c0a04', 930844, 'Родитель', false, '00000000-0000-0000-0000-0000269c0c01'),
  ('00000000-0000-0000-0000-0000269c0a05', 930845, 'Гость',   false, null),
  ('00000000-0000-0000-0000-0000269c0a06', 930846, 'Владелец А', false, '00000000-0000-0000-0000-0000269c0c01'),
  ('00000000-0000-0000-0000-0000269c0a07', 930847, 'Владелец Б', false, '00000000-0000-0000-0000-0000269c0c02'),
  ('00000000-0000-0000-0000-0000269c0a08', 930848, 'Бывший владелец', false, '00000000-0000-0000-0000-0000269c0c01'),
  ('00000000-0000-0000-0000-0000269c0a09', 930849, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000269c0b01', '00000000-0000-0000-0000-0000269c0a06', 'owner', '00000000-0000-0000-0000-0000269c0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269c0b02', '00000000-0000-0000-0000-0000269c0a07', 'owner', '00000000-0000-0000-0000-0000269c0c02', 'тест'),
  ('00000000-0000-0000-0000-0000269c0b03', '00000000-0000-0000-0000-0000269c0a08', 'owner', '00000000-0000-0000-0000-0000269c0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269c0b04', '00000000-0000-0000-0000-0000269c0a09', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000269c0b03';
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-0000269c0d01', '00000000-0000-0000-0000-0000269c0c01', 'Игрок А1', 'active'),
  ('00000000-0000-0000-0000-0000269c0d03', '00000000-0000-0000-0000-0000269c0c02', 'Игрок Б1', 'active');
insert into payments (id, player_id, amount, paid_on, method, cancels) values
  ('00000000-0000-0000-0000-0000269c2001', '00000000-0000-0000-0000-0000269c0d01', 100, '2026-11-05', 'Наличные', null),
  ('00000000-0000-0000-0000-0000269c2002', '00000000-0000-0000-0000-0000269c0d01', 100, '2026-11-05', 'Наличные', null),
  ('00000000-0000-0000-0000-0000269c2003', '00000000-0000-0000-0000-0000269c0d01', -100, '2026-11-06', 'Наличные', '00000000-0000-0000-0000-0000269c2001'),
  ('00000000-0000-0000-0000-0000269c2005', '00000000-0000-0000-0000-0000269c0d01', 7, '2026-10-01', 'Наличные', null),
  ('00000000-0000-0000-0000-0000269c2006', '00000000-0000-0000-0000-0000269c0d03', 500, '2026-11-05', 'Перевод', null);
insert into owner_private.expense_categories (id, club_id, name) values
  ('00000000-0000-0000-0000-0000269c3001', '00000000-0000-0000-0000-0000269c0c01', 'Аренда'),
  ('00000000-0000-0000-0000-0000269c3002', '00000000-0000-0000-0000-0000269c0c02', 'Аренда Б');
insert into owner_private.expenses (id, club_id, category_id, spent_on, amount) values
  ('00000000-0000-0000-0000-0000269c3101', '00000000-0000-0000-0000-0000269c0c01', '00000000-0000-0000-0000-0000269c3001', '2026-11-10', 30),
  ('00000000-0000-0000-0000-0000269c3102', '00000000-0000-0000-0000-0000269c0c01', '00000000-0000-0000-0000-0000269c3001', '2026-11-11', 999),
  ('00000000-0000-0000-0000-0000269c3103', '00000000-0000-0000-0000-0000269c0c01', '00000000-0000-0000-0000-0000269c3001', '2026-10-11', 5),
  ('00000000-0000-0000-0000-0000269c3104', '00000000-0000-0000-0000-0000269c0c02', '00000000-0000-0000-0000-0000269c3002', '2026-11-10', 77);
update owner_private.expenses set voided_at = now(), void_reason = 'тест' where id = '00000000-0000-0000-0000-0000269c3102';
insert into owner_private.salary_accruals (id, club_id, staff, period, kind, amount, basis) values
  ('00000000-0000-0000-0000-0000269c4001', '00000000-0000-0000-0000-0000269c0c01', 'Иванов Иван', '2026-11-01', 'fixed', 400, 'адм'),
  ('00000000-0000-0000-0000-0000269c4002', '00000000-0000-0000-0000-0000269c0c01', 'Иванов Иван', '2026-10-01', 'fixed', 100, 'адм'),
  ('00000000-0000-0000-0000-0000269c4003', '00000000-0000-0000-0000-0000269c0c01', 'Иванов Иван', '2026-11-01', 'bonus', 50, 'отменено'),
  ('00000000-0000-0000-0000-0000269c4004', '00000000-0000-0000-0000-0000269c0c02', 'Сидоров', '2026-11-01', 'fixed', 900, 'чужой');
update owner_private.salary_accruals set voided_at = now(), void_reason = 'тест' where id = '00000000-0000-0000-0000-0000269c4003';
insert into owner_private.salary_payments (id, club_id, staff, paid_on, amount, method) values
  ('00000000-0000-0000-0000-0000269c5001', '00000000-0000-0000-0000-0000269c0c01', 'Иванов Иван', '2026-11-20', 200, 'Перевод'),
  ('00000000-0000-0000-0000-0000269c5002', '00000000-0000-0000-0000-0000269c0c01', 'Иванов Иван', '2026-12-05', 40, 'Перевод'),
  ('00000000-0000-0000-0000-0000269c5003', '00000000-0000-0000-0000-0000269c0c02', 'Сидоров', '2026-11-20', 600, 'Перевод');
set local session_replication_role = origin;

create function audit_n(a text) returns int language sql security definer as $$ select count(*)::int from public.audit_log where entity = 'owner_report_sources' and action = a $$;
grant execute on function audit_n(text) to authenticated;
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;
create or replace function closes_count() returns int language sql security definer as $$ select count(*)::int from owner_private.salary_period_closes $$;
grant execute on function closes_count() to authenticated;

select as_user('00000000-0000-0000-0000-0000269c0a06');
create temp table r1 on commit drop as select public.owner_report_summary(date '2026-11-01', date '2026-11-30') j;
grant select on r1 to authenticated;
select is((select (j ->> 'received')::numeric from r1), 100::numeric, 'Д2: получено = два платежа по 100 минус отмена 100 (клуб А, период ноябрь)');
select is((select (j ->> 'expenses')::numeric from r1), 30::numeric, 'Д2: расходы: отменённый и вне периода и чужого клуба не считаются');
select is((select (j ->> 'salary_paid')::numeric from r1), 200::numeric, 'Д2: выплачено за период по дате выплаты (декабрьская и чужая не входят)');
select is((select (j ->> 'salary_accrued')::numeric from r1), 400::numeric, 'Д3: начислено по месяцу работы (отменённое и чужое не входят)');
select is((select (j ->> 'salary_balance_end')::numeric from r1), 300::numeric, 'Д3: остаток накопленный: 400 + 100 начислено, 200 выплачено до конца периода');
select is((select (j ->> 'sources_complete')::boolean from r1), false, 'Д5: по умолчанию источники не подтверждены полными');
select ok((select j -> 'net' = 'null'::jsonb from r1), 'Д5: чистое движение скрыто (null) без подтверждения полноты');
select is((select jsonb_array_length(j -> 'received_by_method') from r1), 1, 'Д2: поступления по способу оплаты: один способ (чужой клуб не входит)');
select is((select (j -> 'received_by_method' -> 0 ->> 'total_sum')::numeric from r1), 100::numeric, 'Д2: способ «Наличные» 100 с учётом отмены');
select is((select jsonb_array_length(j -> 'expenses_by_category') from r1), 1, 'Д2: расходы по категориям: одна категория');
select is((select (j -> 'expenses_by_category' -> 0 ->> 'total_sum')::numeric from r1), 30::numeric, 'Д2: категория «Аренда» 30');
select is((select (public.owner_report_summary(date '2026-12-01', date '2026-12-31') ->> 'salary_paid')::numeric), 40::numeric, 'Д3: декабрь: выплата 40');
select is((select (public.owner_report_summary(date '2026-12-01', date '2026-12-31') ->> 'salary_balance_end')::numeric), 260::numeric, 'Д3: остаток на конец декабря 500 − 240 = 260');
select is((select (public.owner_report_summary(date '2026-11-01', date '2026-11-30') ->> 'received')::numeric), 100::numeric, 'Д2: повторный вызов даёт то же (чтение)');
select is(audit_n('owner_report.sources'), 0, 'Д2: чтение ничего не пишет в журнал');
select throws_ok($$select public.owner_report_summary(date '2026-11-30', date '2026-11-01')$$, '22023', 'bad period', 'Д7: начало позже конца');
select throws_ok($$select public.owner_report_summary(null, date '2026-11-01')$$, '22023', 'bad period', 'Д7: нет даты');
select throws_ok($$select public.owner_report_summary(date '2024-01-01', date '2026-11-01')$$, '22023', 'bad period', 'Д7: период длиннее допустимого');
select throws_ok($$select public.owner_report_set_complete(null)$$, '22023', 'bad value', 'Д5: пустое значение отметки');
select is((select (public.owner_report_set_complete(true) ->> 'sources_complete')::boolean), true, 'Д5: владелец подтверждает полноту источников');
select is((select (public.owner_report_summary(date '2026-11-01', date '2026-11-30') ->> 'net')::numeric), -130::numeric, 'Д5: чистое движение = 100 − 30 − 200');
select is(audit_n('owner_report.sources'), 1, 'Д5: отметка записана в журнал');
select is((select (public.owner_report_set_complete(false) ->> 'sources_complete')::boolean), false, 'Д5: отметку можно снять');
select ok((select public.owner_report_summary(date '2026-11-01', date '2026-11-30') -> 'net' = 'null'::jsonb), 'Д5: после снятия отметки итог снова скрыт');
select throws_ok($$select * from owner_private.report_sources$$, '42501', null, 'Д1: прямое чтение таблицы отметки от authenticated отклонено');

reset role;
select as_user('00000000-0000-0000-0000-0000269c0a07');
select is((select (public.owner_report_summary(date '2026-11-01', date '2026-11-30') ->> 'received')::numeric), 500::numeric, 'Д1: владелец Б видит только свой клуб (получено 500)');
select is((select (public.owner_report_summary(date '2026-11-01', date '2026-11-30') ->> 'salary_paid')::numeric), 600::numeric, 'Д1: владелец Б: выплаты только своего клуба');
select is((select (public.owner_report_summary(date '2026-11-01', date '2026-11-30') ->> 'expenses')::numeric), 77::numeric, 'Д1: владелец Б: расходы только своего клуба');
select is((select (public.owner_report_summary(date '2026-11-01', date '2026-11-30') ->> 'sources_complete')::boolean), false, 'Д1: отметка клуба А не действует на клуб Б');

reset role;
select as_user('00000000-0000-0000-0000-0000269c0a01');
select throws_ok($$select public.owner_report_summary(date '2026-11-01', date '2026-11-30')$$, '42501', 'forbidden', 'Д1: администратор: отказ');
select throws_ok($$select public.owner_report_set_complete(true)$$, '42501', 'forbidden', 'Д1: администратор не отмечает полноту');
reset role;
select as_user('00000000-0000-0000-0000-0000269c0a03');
select throws_ok($$select public.owner_report_summary(date '2026-11-01', date '2026-11-30')$$, '42501', 'forbidden', 'Д1: тренер: отказ');
reset role;
select as_user('00000000-0000-0000-0000-0000269c0a04');
select throws_ok($$select public.owner_report_summary(date '2026-11-01', date '2026-11-30')$$, '42501', 'forbidden', 'Д1: родитель: отказ');
reset role;
select as_user('00000000-0000-0000-0000-0000269c0a08');
select throws_ok($$select public.owner_report_summary(date '2026-11-01', date '2026-11-30')$$, '42501', 'forbidden', 'Д1: бывший владелец: отказ');
reset role;
select as_user('00000000-0000-0000-0000-0000269c0a09');
select throws_ok($$select public.owner_report_summary(date '2026-11-01', date '2026-11-30')$$, '42501', 'forbidden', 'Д1: super_admin без клуба: отказ');
reset role;
select as_user('00000000-0000-0000-0000-0000269c0a05');
select throws_ok($$select public.owner_report_summary(date '2026-11-01', date '2026-11-30')$$, '42501', 'forbidden', 'Д1: гость: отказ');
reset role;
set local role anon;
select throws_ok($$select public.owner_report_summary(date '2026-11-01', date '2026-11-30')$$, '42501', null, 'Д1: anon не исполняет');
reset role;

select * from finish();
rollback;
