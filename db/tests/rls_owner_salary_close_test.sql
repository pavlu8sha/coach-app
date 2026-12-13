-- pgTAP: #269 шаг 2, этап 2в, закрытие зарплатного периода (0265). Условия: docs/acceptance/owner-finance-269-salary-close-2026-12-10.md (Г1–Г9).
begin;
create extension if not exists pgtap;
select plan(49);

create function pg_temp.leaks() returns text language sql as $$
  select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and (p.proname like 'salary\_close%' or p.proname = 'salary_period_open') and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'owner_private' and (p.proname like 'salary\_close%' or p.proname = 'salary_period_open') and a.grantee = 0
    union all
    select 'table:' || c.relname || ':' || r || ':' || pr from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr
      where n.nspname = 'owner_private' and c.relname = 'salary_period_closes' and has_table_privilege(r, c.oid, pr)
    union all
    select 'public.' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'service_role']) r
      where n.nspname = 'public' and p.proname in ('owner_salary_close_preview', 'owner_salary_close', 'owner_salary_closes', 'owner_salary_close_detail', 'owner_salary_accrual_add', 'owner_salary_accrual_void', 'owner_salary_calc_apply') and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'public.' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'public' and p.proname in ('owner_salary_close_preview', 'owner_salary_close', 'owner_salary_closes', 'owner_salary_close_detail', 'owner_salary_accrual_add', 'owner_salary_accrual_void', 'owner_salary_calc_apply') and a.grantee = 0
    union all
    select 'public.' || p.proname || ':noauth' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('owner_salary_close_preview', 'owner_salary_close', 'owner_salary_closes', 'owner_salary_close_detail', 'owner_salary_accrual_add', 'owner_salary_accrual_void', 'owner_salary_calc_apply') and not has_function_privilege('authenticated', p.oid, 'execute')
  ) q(x)
$$;

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0265_salary_period_close.sql
select is(pg_temp.leaks(), '', 'Г1: при привилегиях по умолчанию Supabase прав нет, кроме authenticated на RPC');
\i db/migrations/0265_salary_period_close.sql
-- 0278 (#1023) пересоздаёт функции с p_request и удаляет прежние сигнатуры, которые вернул повтор старой миграции
\i db/migrations/0278_owner_request_id.sql
select is(pg_temp.leaks(), '', 'Г1: повторный запуск миграции: прав по-прежнему нет');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and (p.proname like 'owner\_salary\_close%' or p.proname like 'salary\_close%' or p.proname = 'salary_period_open'
    or p.proname in ('owner_salary_accrual_add', 'owner_salary_accrual_void', 'owner_salary_calc_apply')) and not (p.prosecdef and p.proconfig = array['search_path=""'])), 0, 'Г9: все функции закрытия SECURITY DEFINER с search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and (p.proname like 'owner\_salary\_close%' or p.proname like 'salary\_close%' or p.proname = 'salary_period_open'
    or p.proname in ('owner_salary_accrual_add', 'owner_salary_accrual_void', 'owner_salary_calc_apply')) and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'Г9: нет динамического SQL и обработчиков exception when');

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
insert into training_log (id, club_id, external_id, held_on, coach, group_label, kind, held) values
  ('00000000-0000-0000-0000-0000269c1001', '00000000-0000-0000-0000-0000269c0c01', 'c1', '2026-11-03', 'Иванов Иван', 'U10', 'Групповая', true),
  ('00000000-0000-0000-0000-0000269c1002', '00000000-0000-0000-0000-0000269c0c01', 'c2', '2026-11-10', 'Иванов Иван', 'U10', 'Групповая', true),
  ('00000000-0000-0000-0000-0000269c1003', '00000000-0000-0000-0000-0000269c0c01', 'c3', '2026-11-12', 'Петров Пётр', 'U12', 'Групповая', true),
  ('00000000-0000-0000-0000-0000269c1004', '00000000-0000-0000-0000-0000269c0c01', 'c4', '2026-10-05', 'Иванов Иван', 'U10', 'Групповая', true);
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;
create or replace function closes_count() returns int language sql security definer as $$ select count(*)::int from owner_private.salary_period_closes $$;
grant execute on function closes_count() to authenticated;

select as_user('00000000-0000-0000-0000-0000269c0a06');
select public.owner_pay_rate_add('Иванов Иван', 'training', 25, date '2026-09-01');
select public.owner_salary_calc_apply(date '2026-10-01');
create temp table m1 on commit drop as select public.owner_salary_calc_apply(date '2026-11-01') j;
create temp table b1 on commit drop as select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'bonus', 10, 'Премия ноября') j;
grant select on m1, b1 to authenticated;
select is((select (j ->> 'created')::int from m1), 2, 'Подготовка: расчёт создал две тренировки Иванова (Петров без ставки)');

-- Г2: предпросмотр
select is((select (public.owner_salary_close_preview(date '2026-11-01') ->> 'total')::numeric), 60::numeric, 'Г2: итог начислений ноября 60 (50 расчёт + 10 премия)');
select is((select (public.owner_salary_close_preview(date '2026-11-01') ->> 'unaccrued_count')::int), 1, 'Г2: одна проведённая тренировка Петрова без начисления');
select is((select (public.owner_salary_close_preview(date '2026-11-01') ->> 'closed')::boolean), false, 'Г2: месяц ещё открыт');
select is((select (r ->> 'accrued')::numeric from jsonb_array_elements(public.owner_salary_close_preview(date '2026-11-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 60::numeric, 'Г2: по сотруднику 60');
select throws_ok($$select public.owner_salary_close_preview(date '2026-11-15')$$, '22023', 'bad period', 'Г2: месяц не первое число');
select throws_ok($$select public.owner_salary_close_preview(date '2019-12-01')$$, '22023', 'bad period', 'Г2: месяц раньше 2020');
select throws_ok($$select public.owner_salary_close_preview(null)$$, '22023', 'bad period', 'Г2: месяц обязателен');
select throws_ok($$select public.owner_salary_close_preview(date_trunc('month', now() at time zone 'Asia/Tbilisi')::date)$$, '22023', 'bad period', 'Г2: текущий месяц ещё не закончился');
select is(closes_count(), 0, 'Г2: предпросмотр ничего не записал');

-- Г3: закрытие
select throws_ok($$select public.owner_salary_close(date '2026-11-01')$$, '22023', 'unaccrued facts', 'Г3: без подтверждения при невыполненных фактах нельзя');
select throws_ok($$select public.owner_salary_close(date '2026-11-01', false)$$, '22023', 'unaccrued facts', 'Г3: p_ack = false тоже нельзя');
create temp table c1 on commit drop as select public.owner_salary_close(date '2026-11-01', true) j;
grant select on c1 to authenticated;
select is((select (j ->> 'unaccrued_count')::int from c1), 1, 'Г3: закрыто с подтверждением, число невыполненных фактов сохранено');
select is((select (j ->> 'total')::numeric from c1), 60::numeric, 'Г3: итог снимка 60');
select throws_ok($$select public.owner_salary_close(date '2026-11-01', true)$$, '22023', 'already closed', 'Г3: повторное закрытие');
select is((select (public.owner_salary_close_preview(date '2026-11-01') ->> 'closed')::boolean), true, 'Г2: предпросмотр показывает «закрыт»');
select is((select (j ->> 'count')::int from (select public.owner_salary_close(date '2026-10-01') j) x), 1, 'Г3: октябрь без невыполненных фактов закрывается без подтверждения (одно начисление)');

-- Г4: запреты в закрытом месяце
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'bonus', 5, 'поздно')$$, '22023', 'period closed', 'Г4: ручное начисление в закрытом месяце');
select throws_ok(format($$select public.owner_salary_accrual_void(%L, 'ошибка')$$, (select j ->> 'id' from b1)), '22023', 'period closed', 'Г4: отмена начисления в закрытом месяце');
select throws_ok($$select public.owner_salary_calc_apply(date '2026-11-01')$$, '22023', 'period closed', 'Г4: расчёт в закрытом месяце');
select lives_ok($$select public.owner_salary_calc_preview(date '2026-11-01')$$, 'Г4: предпросмотр расчёта в закрытом месяце работает');
select lives_ok($$select public.owner_salary_accrual_add('Иванов Иван', date_trunc('month', now() at time zone 'Asia/Tbilisi')::date, 'correction', -10, 'Исправление ноября')$$, 'Г4: корректировка в открытом месяце разрешена');
select lives_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2026-12-01', 'bonus', 1, 'открытый месяц')$$, 'Г4: начисление в другом открытом месяце как раньше');

-- Г5: выплаты не блокируются
create temp table p1 on commit drop as select public.owner_salary_payment_add('Иванов Иван', (now() at time zone 'Asia/Tbilisi')::date, 40, 'Перевод', date '2026-11-01', 'за ноябрь') j;
grant select on p1 to authenticated;
select lives_ok(format($$select public.owner_salary_payment_void(%L, 'ошибка')$$, (select j ->> 'id' from p1)), 'Г5: выплату за закрытый месяц можно внести и отменить');

-- Г6, Г7: снимок неизменен, список и детализация
select is((public.owner_salary_close_detail(date '2026-11-01') ->> 'total')::numeric, 60::numeric, 'Г6: снимок после корректировок и выплат прежний (60)');
select is((select jsonb_array_length(public.owner_salary_close_detail(date '2026-11-01') -> 'accruals')), 3, 'Г6: в снимке три начисления');
select is((select (r ->> 'accrued')::numeric from jsonb_array_elements(public.owner_salary_close_detail(date '2026-11-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 60::numeric, 'Г6: по сотруднику 60');
select is((select jsonb_agg(c ->> 'period' order by ord) from jsonb_array_elements(public.owner_salary_closes()) with ordinality t(c, ord)), '["2026-11-01", "2026-10-01"]'::jsonb, 'Г7: список закрытых месяцев по убыванию');
select is((select c ->> 'closed_by_name' from jsonb_array_elements(public.owner_salary_closes()) c where c ->> 'period' = '2026-11-01'), 'Владелец А', 'Г7: в списке закрытий виден автор закрытия (имя по closed_by, не текущего пользователя)');
select throws_ok($$select public.owner_salary_close_detail(date '2026-09-01')$$, '22023', 'not found', 'Г7: детализация незакрытого месяца');
reset role;

-- Г8: аудит
select is((select count(*)::int from public.audit_log where entity = 'owner_salary_close' and action = 'owner_salary_close.close'), 2, 'Г8: два закрытия в audit_log');
select is((select (after ->> 'total')::numeric from public.audit_log where entity = 'owner_salary_close' and (after ->> 'period') = '2026-11-01'), 60::numeric, 'Г8: итог в журнале');

-- Г1: изоляция и отказы
select as_user('00000000-0000-0000-0000-0000269c0a07');
select is(public.owner_salary_closes(), '[]'::jsonb, 'Г1: владелец Б не видит закрытий клуба А');
select lives_ok($$select public.owner_salary_close(date '2026-11-01')$$, 'Г1: владелец Б закрывает свой ноябрь независимо (фактов нет)');
select throws_ok($$select public.owner_salary_close_detail(date '2026-10-01')$$, '22023', 'not found', 'Г1: октябрь клуба А владельцу Б недоступен');
reset role;
select is((select count(*)::int from owner_private.salary_period_closes where club_id = '00000000-0000-0000-0000-0000269c0c01'), 2, 'Г1: закрытия клуба А не затронуты');
select as_user('00000000-0000-0000-0000-0000269c0a01');
select throws_ok($$select public.owner_salary_close_preview(date '2026-11-01')$$, '42501', 'forbidden', 'Г1: администратор: отказ (предпросмотр)');
select throws_ok($$select public.owner_salary_close(date '2026-11-01', true)$$, '42501', 'forbidden', 'Г1: администратор: отказ (закрытие)');
select throws_ok($$select * from owner_private.salary_period_closes$$, '42501', null, 'Г1: прямой select от authenticated отклонён');
select as_user('00000000-0000-0000-0000-0000269c0a03');
select throws_ok($$select public.owner_salary_closes()$$, '42501', 'forbidden', 'Г1: тренер: отказ');
select as_user('00000000-0000-0000-0000-0000269c0a04');
select throws_ok($$select public.owner_salary_close_detail(date '2026-11-01')$$, '42501', 'forbidden', 'Г1: родитель: отказ');
select as_user('00000000-0000-0000-0000-0000269c0a05');
select throws_ok($$select public.owner_salary_close_preview(date '2026-11-01')$$, '42501', 'forbidden', 'Г1: гость: отказ');
select as_user('00000000-0000-0000-0000-0000269c0a08');
select throws_ok($$select public.owner_salary_close(date '2026-11-01', true)$$, '42501', 'forbidden', 'Г1: отозванный владелец: отказ');
select as_user('00000000-0000-0000-0000-0000269c0a09');
select throws_ok($$select public.owner_salary_closes()$$, '42501', 'forbidden', 'Г1: super_admin без клуба: отказ');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_salary_close_preview(date '2026-11-01')$$, '42501', null, 'Г1: anon: отказ');
reset role;

select * from finish();
rollback;
