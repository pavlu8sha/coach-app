-- pgTAP: #269 шаг 2, этап 2б-2, расчёт начислений из журнала по ставкам (0259). Условия: docs/acceptance/owner-finance-269-salary-calc-2026-12-06.md (В1–В10).
begin;
create extension if not exists pgtap;
select plan(49);

create function pg_temp.leaks() returns text language sql as $$
  select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and p.proname like 'salary\_calc%' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'owner_private' and p.proname like 'salary\_calc%' and a.grantee = 0
    union all
    select 'table:' || c.relname || ':' || r || ':' || pr from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr
      where n.nspname = 'owner_private' and c.relname in ('salary_accruals', 'salary_payments', 'pay_rates') and has_table_privilege(r, c.oid, pr)
    union all
    select 'public.' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'service_role']) r
      where n.nspname = 'public' and p.proname like 'owner\_salary\_calc%' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'public.' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'public' and p.proname like 'owner\_salary\_calc%' and a.grantee = 0
    union all
    select 'public.' || p.proname || ':noauth' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'owner\_salary\_calc%' and not has_function_privilege('authenticated', p.oid, 'execute')
  ) q(x)
$$;

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0259_salary_calc.sql
select is(pg_temp.leaks(), '', 'В1: при привилегиях по умолчанию Supabase прав нет, кроме authenticated на RPC');
\i db/migrations/0259_salary_calc.sql
select is(pg_temp.leaks(), '', 'В1: повторный запуск миграции: прав по-прежнему нет');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and (p.proname like 'owner\_salary\_calc%' or p.proname like 'salary\_calc%') and not (p.prosecdef and p.proconfig = array['search_path=""'])), 0, 'В10: все функции расчёта SECURITY DEFINER с search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and (p.proname like 'owner\_salary\_calc%' or p.proname like 'salary\_calc%' or p.proname = 'salary_accrual_to_json') and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'В10: нет динамического SQL и обработчиков exception when');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269f0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269f0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269f0a01', 928841, 'Админ',   true,  '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a03', 928843, 'Тренер',  false, '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a04', 928844, 'Родитель', false, '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a05', 928845, 'Гость',   false, null),
  ('00000000-0000-0000-0000-0000269f0a06', 928846, 'Владелец А', false, '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a07', 928847, 'Владелец Б', false, '00000000-0000-0000-0000-0000269f0c02'),
  ('00000000-0000-0000-0000-0000269f0a08', 928848, 'Бывший владелец', false, '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a09', 928849, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000269f0b01', '00000000-0000-0000-0000-0000269f0a06', 'owner', '00000000-0000-0000-0000-0000269f0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269f0b02', '00000000-0000-0000-0000-0000269f0a07', 'owner', '00000000-0000-0000-0000-0000269f0c02', 'тест'),
  ('00000000-0000-0000-0000-0000269f0b03', '00000000-0000-0000-0000-0000269f0a08', 'owner', '00000000-0000-0000-0000-0000269f0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269f0b04', '00000000-0000-0000-0000-0000269f0a09', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000269f0b03';
-- журнал клуба А за ноябрь 2026
insert into training_log (id, club_id, external_id, held_on, coach, group_label, kind, held) values
  ('00000000-0000-0000-0000-0000269f1001', '00000000-0000-0000-0000-0000269f0c01', 't1', '2026-11-03', 'Иванов Иван', 'U10', 'Групповая', true),
  ('00000000-0000-0000-0000-0000269f1002', '00000000-0000-0000-0000-0000269f0c01', 't2', '2026-11-10', 'иванов  иван', 'U10', 'Групповая', true),
  ('00000000-0000-0000-0000-0000269f1003', '00000000-0000-0000-0000-0000269f0c01', 't3', '2026-11-12', 'Иванов Иван', 'U10', 'Групповая', false),
  ('00000000-0000-0000-0000-0000269f1004', '00000000-0000-0000-0000-0000269f0c01', 't4', '2026-10-31', 'Иванов Иван', 'U10', 'Групповая', true),
  ('00000000-0000-0000-0000-0000269f1005', '00000000-0000-0000-0000-0000269f0c01', 't5', '2026-11-05', 'Петров Пётр', 'U12', 'Групповая', true),
  ('00000000-0000-0000-0000-0000269f1006', '00000000-0000-0000-0000-0000269f0c01', 't6', '2026-11-20', 'Иванов Иван', 'U10', 'Вратарская', true),
  ('00000000-0000-0000-0000-0000269f1007', '00000000-0000-0000-0000-0000269f0c01', 't7', '2026-11-07', repeat('я', 81), 'U10', 'Групповая', true),
  ('00000000-0000-0000-0000-0000269f1008', '00000000-0000-0000-0000-0000269f0c02', 't8', '2026-11-03', 'Чужой Тренер', 'U10', 'Групповая', true);
insert into training_log (id, club_id, external_id, held_on, coach, group_label, kind, held) values
  ('00000000-0000-0000-0000-0000269f1009', '00000000-0000-0000-0000-0000269f0c01', 't9', ((now() at time zone 'Asia/Tbilisi')::date + 1), 'Иванов Иван', 'U10', 'Групповая', true);
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against) values
  ('00000000-0000-0000-0000-0000269f2001', '00000000-0000-0000-0000-0000269f0c01', '2026-11-08', 'U10', 'Динамо', 3, 1),
  ('00000000-0000-0000-0000-0000269f2002', '00000000-0000-0000-0000-0000269f0c01', '2026-11-15', 'U10', 'Локомотив', null, null);
insert into match_staff (match_id, coach, role) values
  ('00000000-0000-0000-0000-0000269f2001', 'Иванов Иван', 'Тренер'),
  ('00000000-0000-0000-0000-0000269f2001', 'Сидоров Оператор', 'Оператор'),
  ('00000000-0000-0000-0000-0000269f2001', 'Петров Пётр', 'Тренер'),
  ('00000000-0000-0000-0000-0000269f2002', 'Иванов Иван', 'Тренер');
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- ставки владельца Б
select as_user('00000000-0000-0000-0000-0000269f0a07');
select public.owner_pay_rate_add('Чужой Тренер', 'training', 99, date '2026-09-01');
-- ставки владельца А
select as_user('00000000-0000-0000-0000-0000269f0a06');
select public.owner_pay_rate_add('Иванов Иван', 'training', 20, date '2026-09-01');
select public.owner_pay_rate_add('Иванов Иван', 'training', 25, date '2026-11-05');
select public.owner_pay_rate_add('Иванов Иван', 'match', 40, date '2026-09-01');
select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'bonus', 10, 'Ручная премия');

-- В2, В3, В4: предпросмотр ничего не записывает
create temp table pv on commit drop as select public.owner_salary_calc_preview(date '2026-11-01') j;
grant select on pv to authenticated;
select is((select count(*)::int from jsonb_array_elements((select j from pv) -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 1, 'В2: имя из журнала приведено к известному написанию, одна строка Иванова');
select is((select (r ->> 'trainings')::int from jsonb_array_elements((select j from pv) -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 3, 'В2: три проведённые тренировки (без held=false, чужого месяца и будущей)');
select is((select (r ->> 'matches')::int from jsonb_array_elements((select j from pv) -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 1, 'В2: один матч (без матча без счёта)');
select is((select (r ->> 'amount')::numeric from jsonb_array_elements((select j from pv) -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 110::numeric, 'В4: 20 (до 05.11) + 25 + 25 + матч 40 = 110');
select is((select (j -> 'totals' ->> 'amount')::numeric from pv), 110::numeric, 'В2: итог предпросмотра = сумма по сотрудникам (Петров без ставки не входит)');
select is((select jsonb_array_length(j -> 'exceptions') from pv), 3, 'В3: три исключения: Петров (тренировка и матч) и слишком длинное имя');
select is((select count(*)::int from jsonb_array_elements((select j from pv) -> 'exceptions') e where e ->> 'reason' = 'no_rate' and e ->> 'staff' = 'Петров Пётр'), 2, 'В3: no_rate у Петрова: тренировка и матч');
select is((select count(*)::int from jsonb_array_elements((select j from pv) -> 'exceptions') e where e ->> 'reason' = 'bad_staff'), 1, 'В3: bad_staff для имени длиннее 80');
select is((select count(*)::int from jsonb_array_elements((select j from pv) -> 'rows') r where r ->> 'staff' = 'Сидоров Оператор'), 0, 'Оператор матча не оплачивается');
select is((select count(*)::int from jsonb_array_elements((select j from pv) -> 'rows') r where r ->> 'staff' = 'Чужой Тренер'), 0, 'В1: факты чужого клуба не попадают в расчёт');
select throws_ok($$select public.owner_salary_calc_preview(date '2026-11-15')$$, '22023', 'bad period', 'В2: месяц не первое число');
select throws_ok($$select public.owner_salary_calc_preview(date '2019-12-01')$$, '22023', 'bad period', 'В2: месяц раньше 2020');
select throws_ok($$select public.owner_salary_calc_preview(null)$$, '22023', 'bad period', 'В2: месяц обязателен');
select throws_ok($$select public.owner_salary_calc_preview((date_trunc('month', now() at time zone 'Asia/Tbilisi') + interval '1 month')::date)$$, '22023', 'bad period', 'В2: будущий месяц нельзя');
reset role;
select is((select count(*)::int from owner_private.salary_accruals where source is not null), 0, 'В2: предпросмотр ничего не записал');

-- В5, В7: расчёт
select as_user('00000000-0000-0000-0000-0000269f0a06');
create temp table ap on commit drop as select public.owner_salary_calc_apply(date '2026-11-01') j;
grant select on ap to authenticated;
select is((select (j ->> 'created')::int from ap), 4, 'В5: создано четыре начисления (3 тренировки и матч)');
select is((select (j ->> 'amount')::numeric from ap), (select (j -> 'totals' ->> 'amount')::numeric from pv), 'В7: сумма расчёта равна сумме предпросмотра');
select is((select (j ->> 'created')::int from (select public.owner_salary_calc_apply(date '2026-11-01') j) x), 0, 'В5: повторный расчёт не создаёт дублей');
select is((select (r ->> 'accrued')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-11-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 120::numeric, 'В8: сводка: 110 расчётных + 10 ручной премии');
select is((select count(*)::int from jsonb_array_elements(public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-11-01') -> 'accruals') a where a ->> 'source' is null), 1, 'В8: ручное начисление осталось без источника');
select is((select (a ->> 'rate_amount')::numeric from jsonb_array_elements(public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-11-01') -> 'accruals') a where a ->> 'work_date' = '2026-11-10'), 25::numeric, 'В4/В8: в начислении видна применённая ставка');
select is((select a ->> 'rate_valid_from' from jsonb_array_elements(public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-11-01') -> 'accruals') a where a ->> 'work_date' = '2026-11-10'), '2026-11-05', 'В4/В8: видна дата начала применённой ставки');
select is((select (a ->> 'rate_amount')::numeric from jsonb_array_elements(public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-11-01') -> 'accruals') a where a ->> 'work_date' = '2026-11-03'), 20::numeric, 'В4: тренировка до новой ставки считается по прежней');
select is((select a ->> 'source' from jsonb_array_elements(public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-11-01') -> 'accruals') a where a ->> 'work_date' = '2026-11-08'), 'match', 'В8: матч записан с источником match');

-- В6: изменение ставки не пересчитывает созданное; отменённое не воскресает
select public.owner_pay_rate_add('Иванов Иван', 'training', 60, date '2026-11-01');
create temp table v1 on commit drop as select public.owner_salary_accrual_void((select (a ->> 'id')::uuid from jsonb_array_elements(public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-11-01') -> 'accruals') a where a ->> 'work_date' = '2026-11-03'), 'Тренировки не было') j;
grant select on v1 to authenticated;
select is((select (r ->> 'accrued')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-11-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 100::numeric, 'В6: после отмены 20 ₾ начислено 100; новая ставка 60 прежние не меняла');
select is((select (j ->> 'created')::int from (select public.owner_salary_calc_apply(date '2026-11-01') j) x), 0, 'В6: отменённое начисление повторным расчётом не воскрешается');
select is((select (r ->> 'done')::int from jsonb_array_elements(public.owner_salary_calc_preview(date '2026-11-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 4, 'В6: отменённое считается как «уже начислено»');

-- В3/В5: ставка появилась позже, закрывает исключение
select public.owner_pay_rate_add('Петров Пётр', 'training', 30, date '2026-11-01');
select is((select jsonb_array_length(public.owner_salary_calc_preview(date '2026-11-01') -> 'exceptions')), 2, 'В3: после добавления ставки у Петрова осталось два исключения');
select is((select (j ->> 'created')::int from (select public.owner_salary_calc_apply(date '2026-11-01') j) x), 1, 'В5: расчёт создал одно начисление Петрова');
select is((select (a ->> 'rate_amount')::numeric from jsonb_array_elements(public.owner_salary_detail('Петров Пётр', date '2026-11-01', date '2026-11-01') -> 'accruals') a where a ->> 'source' = 'training'), 30::numeric, 'В4: тренировка Петрова по ставке 30');

-- будущий день текущего месяца не считается
select is((select (j ->> 'created')::int from (select public.owner_salary_calc_apply((date_trunc('month', now() at time zone 'Asia/Tbilisi'))::date) j) x), 0, 'В2: тренировка с завтрашней датой не начисляется');

-- изоляция: владелец Б
select as_user('00000000-0000-0000-0000-0000269f0a07');
select is((select (j ->> 'created')::int from (select public.owner_salary_calc_apply(date '2026-11-01') j) x), 1, 'В1: владелец Б: расчёт только по своему журналу');
select is((select (r ->> 'accrued')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-11-01') -> 'rows') r where r ->> 'staff' = 'Чужой Тренер'), 99::numeric, 'В1: у владельца Б начисление 99');
select is((select jsonb_array_length(public.owner_salary_summary(date '2026-11-01', date '2026-11-01') -> 'rows')), 1, 'В1: владелец Б не видит сотрудников клуба А');
reset role;

-- уникальность источника и аудит
select throws_ok($$insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, source, source_key, work_date, rate_amount, rate_valid_from)
  values ('00000000-0000-0000-0000-0000269f0c01', 'Иванов Иван', date '2026-11-01', 'training', 1, 'дубль', 'training', '00000000-0000-0000-0000-0000269f1001', date '2026-11-03', 1, date '2026-09-01')$$, '23505', null, 'В5: уникальность источника не даёт продублировать факт (в том числе отменённый)');
select throws_ok($$insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, source) values ('00000000-0000-0000-0000-0000269f0c01', 'Х', date '2026-11-01', 'training', 1, 'х', 'training')$$, '23514', null, 'Источник без ключа, даты и ставки не допускается');
select is((select count(*)::int from public.audit_log where entity = 'owner_salary_accrual' and action = 'owner_salary_accrual.calc'), 6, 'В9: каждое расчётное начисление в audit_log (4 + 1 + 1 владельца Б)');

-- В1: отказы
select as_user('00000000-0000-0000-0000-0000269f0a01');
select throws_ok($$select public.owner_salary_calc_preview(date '2026-11-01')$$, '42501', 'forbidden', 'В1: администратор: отказ (предпросмотр)');
select throws_ok($$select public.owner_salary_calc_apply(date '2026-11-01')$$, '42501', 'forbidden', 'В1: администратор: отказ (расчёт)');
select as_user('00000000-0000-0000-0000-0000269f0a03');
select throws_ok($$select public.owner_salary_calc_apply(date '2026-11-01')$$, '42501', 'forbidden', 'В1: тренер: отказ');
select as_user('00000000-0000-0000-0000-0000269f0a04');
select throws_ok($$select public.owner_salary_calc_preview(date '2026-11-01')$$, '42501', 'forbidden', 'В1: родитель: отказ');
select as_user('00000000-0000-0000-0000-0000269f0a05');
select throws_ok($$select public.owner_salary_calc_preview(date '2026-11-01')$$, '42501', 'forbidden', 'В1: гость: отказ');
select as_user('00000000-0000-0000-0000-0000269f0a08');
select throws_ok($$select public.owner_salary_calc_apply(date '2026-11-01')$$, '42501', 'forbidden', 'В1: отозванный владелец: отказ');
select as_user('00000000-0000-0000-0000-0000269f0a09');
select throws_ok($$select public.owner_salary_calc_preview(date '2026-11-01')$$, '42501', 'forbidden', 'В1: super_admin без клуба: отказ');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_salary_calc_apply(date '2026-11-01')$$, '42501', null, 'В1: anon: отказ');
reset role;

select * from finish();
rollback;
