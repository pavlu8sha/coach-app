-- pgTAP: #269 шаг 2, этап 2а, учёт зарплат Owner (0257). Условия: docs/acceptance/owner-finance-269-salaries-2026-12-05.md (З1–З10).
begin;
create extension if not exists pgtap;
select plan(71);

create function pg_temp.leaks() returns text language sql as $$
  select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and p.proname like 'salary%' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'owner_private' and p.proname like 'salary%' and a.grantee = 0
    union all
    select 'table:' || c.relname || ':' || r || ':' || pr from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr
      where n.nspname = 'owner_private' and c.relname in ('salary_accruals', 'salary_payments') and has_table_privilege(r, c.oid, pr)
    union all
    select 'public.' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'service_role']) r
      where n.nspname = 'public' and p.proname like 'owner\_salary%' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'public.' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'public' and p.proname like 'owner\_salary%' and a.grantee = 0
    union all
    select 'public.' || p.proname || ':noauth' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'owner\_salary%' and not has_function_privilege('authenticated', p.oid, 'execute')
  ) q(x)
$$;

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0257_owner_salaries.sql
select is(pg_temp.leaks(), '', 'З10: при привилегиях по умолчанию Supabase прав нет, кроме authenticated на RPC');
\i db/migrations/0257_owner_salaries.sql
-- 0278 (#1023) пересоздаёт функции с p_request и удаляет прежние сигнатуры, которые вернул повтор старой миграции
\i db/migrations/0278_owner_request_id.sql
select is(pg_temp.leaks(), '', 'З10: повторный запуск миграции: прав по-прежнему нет');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and (p.proname like 'owner\_salary%' or p.proname like 'salary%') and not (p.prosecdef and p.proconfig = array['search_path=""'])), 0, 'З10: все функции зарплат SECURITY DEFINER с search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and (p.proname like 'owner\_salary%' or p.proname like 'salary%') and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'З10: нет динамического SQL и обработчиков exception when');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269d0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269d0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269d0a01', 926841, 'Админ',   true,  '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a03', 926843, 'Тренер',  false, '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a04', 926844, 'Родитель', false, '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a05', 926845, 'Гость',   false, null),
  ('00000000-0000-0000-0000-0000269d0a06', 926846, 'Владелец А', false, '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a07', 926847, 'Владелец Б', false, '00000000-0000-0000-0000-0000269d0c02'),
  ('00000000-0000-0000-0000-0000269d0a08', 926848, 'Бывший владелец', false, '00000000-0000-0000-0000-0000269d0c01'),
  ('00000000-0000-0000-0000-0000269d0a09', 926849, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000269d0b01', '00000000-0000-0000-0000-0000269d0a06', 'owner', '00000000-0000-0000-0000-0000269d0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269d0b02', '00000000-0000-0000-0000-0000269d0a07', 'owner', '00000000-0000-0000-0000-0000269d0c02', 'тест'),
  ('00000000-0000-0000-0000-0000269d0b03', '00000000-0000-0000-0000-0000269d0a08', 'owner', '00000000-0000-0000-0000-0000269d0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269d0b04', '00000000-0000-0000-0000-0000269d0a09', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000269d0b03';
-- известные имена: журнал тренировок и штат матча клуба А; чужой клуб Б
insert into training_log (club_id, external_id, held_on, coach, group_label, kind) values
  ('00000000-0000-0000-0000-0000269d0c01', 'z1', '2026-11-03', 'Иванов Иван', 'U10', 'Групповая'),
  ('00000000-0000-0000-0000-0000269d0c02', 'z2', '2026-11-03', 'Чужой Тренер', 'U10', 'Групповая');
insert into matches (id, club_id, played_on, team) values ('00000000-0000-0000-0000-0000269d0d01', '00000000-0000-0000-0000-0000269d0c01', '2026-11-10', 'U10');
insert into match_staff (match_id, coach, role) values
  ('00000000-0000-0000-0000-0000269d0d01', 'Петров Пётр', 'Тренер'),
  ('00000000-0000-0000-0000-0000269d0d01', 'Сидоров Оператор', 'Оператор');
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- владелец Б: свои записи (изоляция)
select as_user('00000000-0000-0000-0000-0000269d0a07');
create temp table ba on commit drop as select public.owner_salary_accrual_add('Чужой Тренер', date '2026-11-01', 'fixed', 999, 'клуб Б') j;
create temp table bp on commit drop as select public.owner_salary_payment_add('Чужой Тренер', date '2026-11-20', 111, 'Наличные', null, null) j;
grant select on ba, bp to authenticated;
reset role;
create temp table exp_before on commit drop as select count(*)::int n from owner_private.expenses;
grant select on exp_before to authenticated;

select as_user('00000000-0000-0000-0000-0000269d0a06');
-- З7: подсказки имён: журнал тренировок и штат матча (только «Тренер»), без оператора и чужого клуба
select is(public.owner_salary_staff(), '["Иванов Иван", "Петров Пётр"]'::jsonb, 'З7: подсказки: тренировки и штат матча, без оператора и чужого клуба');

-- З2: начисления; имя приводится к известному написанию
create temp table a1 on commit drop as select public.owner_salary_accrual_add('  иванов   ИВАН ', date '2026-11-01', 'fixed', 400, 'Административная работа') j;
create temp table a2 on commit drop as select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'training', 975, '39 тренировок по 25') j;
create temp table a3 on commit drop as select public.owner_salary_accrual_add('Иванов Иван', date '2026-12-01', 'bonus', 100, 'Премия декабря') j;
create temp table a4 on commit drop as select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'correction', -50, 'Пересчёт ноября') j;
create temp table a5 on commit drop as select public.owner_salary_accrual_add('Новичок Новый', date '2026-11-01', 'bonus', 10, 'Тестовая премия') j;
grant select on a1, a2, a3, a4, a5 to authenticated;
select is((select j ->> 'staff' from a1), 'Иванов Иван', 'З2: имя приведено к известному написанию (регистр и пробелы)');
select is((select j ->> 'staff' from a5), 'Новичок Новый', 'З2: неизвестное имя сохраняется как введено');
select is((select (j ->> 'amount')::numeric from a4), -50::numeric, 'З2: отрицательная сумма допустима у correction');
select throws_ok($$select public.owner_salary_accrual_add('   ', date '2026-11-01', 'fixed', 1, 'х')$$, '22023', 'bad staff', 'З2: пустое имя');
select throws_ok($$select public.owner_salary_accrual_add(repeat('я', 81), date '2026-11-01', 'fixed', 1, 'х')$$, '22023', 'bad staff', 'З2: имя длиннее 80');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-15', 'fixed', 1, 'х')$$, '22023', 'bad period', 'З2: период не первое число месяца');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2019-12-01', 'fixed', 1, 'х')$$, '22023', 'bad period', 'З2: период раньше 2020');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', null, 'fixed', 1, 'х')$$, '22023', 'bad period', 'З2: период обязателен');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', (date_trunc('month', now() at time zone 'Asia/Tbilisi') + interval '14 months')::date, 'fixed', 1, 'х')$$, '22023', 'bad period', 'З2: период дальше чем через год');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'зарплата', 1, 'х')$$, '22023', 'bad kind', 'З2: вид вне списка');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'fixed', 0, 'х')$$, '22023', 'bad amount', 'З2: сумма ноль');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'bonus', -5, 'х')$$, '22023', 'bad amount', 'З2: отрицательная только у correction');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'fixed', 10000001, 'х')$$, '22023', 'bad amount', 'З2: сумма больше предела');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'fixed', 1, '   ')$$, '22023', 'bad basis', 'З2: основание обязательно');
select throws_ok($$select public.owner_salary_accrual_add('Иванов Иван', date '2026-11-01', 'fixed', 1, repeat('я', 501))$$, '22023', 'bad basis', 'З2: основание длиннее 500');

-- З3: выплаты, частичные и авансы
create temp table p1 on commit drop as select public.owner_salary_payment_add('Иванов Иван', date '2026-11-30', 700, 'Перевод', date '2026-11-01', 'за ноябрь') j;
create temp table p2 on commit drop as select public.owner_salary_payment_add('иванов иван', date '2026-12-05', 300, 'Наличные', null, null) j;
create temp table p3 on commit drop as select public.owner_salary_payment_add('Петров Пётр', date '2026-11-25', 500, 'Наличные', null, 'аванс') j;
grant select on p1, p2, p3 to authenticated;
select is((select j ->> 'staff' from p2), 'Иванов Иван', 'З3: имя выплаты приведено к известному');
select throws_ok($$select public.owner_salary_payment_add('Иванов Иван', date '2090-01-01', 1, 'Наличные', null, null)$$, '22023', 'bad date', 'З3: дата выплаты слишком далеко в будущем');
select throws_ok($$select public.owner_salary_payment_add('Иванов Иван', date '2019-01-01', 1, 'Наличные', null, null)$$, '22023', 'bad date', 'З3: дата выплаты раньше 2020');
select throws_ok($$select public.owner_salary_payment_add('Иванов Иван', date '2026-11-30', 0, 'Наличные', null, null)$$, '22023', 'bad amount', 'З3: сумма выплаты ноль');
select throws_ok($$select public.owner_salary_payment_add('Иванов Иван', date '2026-11-30', -5, 'Наличные', null, null)$$, '22023', 'bad amount', 'З3: сумма выплаты отрицательная');
select throws_ok($$select public.owner_salary_payment_add('Иванов Иван', date '2026-11-30', 1, 'Карта', null, null)$$, '22023', 'bad method', 'З3: способ вне списка');
select throws_ok($$select public.owner_salary_payment_add('Иванов Иван', date '2026-11-30', 1, null, null, null)$$, '22023', 'bad method', 'З3: способ обязателен');
select throws_ok($$select public.owner_salary_payment_add('Иванов Иван', date '2026-11-30', 1, 'Наличные', date '2026-11-10', null)$$, '22023', 'bad period', 'З3: период выплаты не первое число');
select throws_ok($$select public.owner_salary_payment_add('Иванов Иван', date '2026-11-30', 1, 'Наличные', null, repeat('я', 501))$$, '22023', 'bad comment', 'З3: комментарий длиннее 500');

-- З5: сводка: начислено по месяцу работы, выплачено по дате денег, остаток накопленный
select is((select r ->> 'accrued' from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-11-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван')::numeric, 1325::numeric, 'З5: начислено за ноябрь 400+975-50');
select is((select (r ->> 'paid')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-11-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 700::numeric, 'З5: выплачено в ноябре по дате выплаты');
select is((select (r ->> 'balance')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-11-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 625::numeric, 'З5: остаток на конец ноября 1325-700');
select is((select (r ->> 'accrued')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-12-01', date '2026-12-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 100::numeric, 'З5: начислено за декабрь');
select is((select (r ->> 'paid')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-12-01', date '2026-12-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 300::numeric, 'З5: выплачено в декабре (платёж без периода)');
select is((select (r ->> 'balance')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-12-01', date '2026-12-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 425::numeric, 'З5: остаток накопленный на конец декабря 1425-1000');
select is((select (r ->> 'balance')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-12-01') -> 'rows') r where r ->> 'staff' = 'Петров Пётр'), -500::numeric, 'З3/З5: аванс даёт отрицательный остаток (переплачено)');
select is((select jsonb_agg(r ->> 'staff' order by ord) from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-12-01') -> 'rows') with ordinality t(r, ord)), '["Иванов Иван", "Новичок Новый", "Петров Пётр"]'::jsonb, 'З5: порядок по имени');
select is((public.owner_salary_summary(date '2026-11-01', date '2026-12-01') -> 'totals' ->> 'accrued')::numeric, 1435::numeric, 'З5: итог начислено = сумма строк (1425+10)');
select is((public.owner_salary_summary(date '2026-11-01', date '2026-12-01') -> 'totals' ->> 'balance')::numeric, (select sum((r ->> 'balance')::numeric) from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-12-01') -> 'rows') r), 'З5: итог остатка считается из тех же строк');
select throws_ok($$select public.owner_salary_summary(date '2026-12-01', date '2026-11-01')$$, '22023', 'bad period', 'З5: период наоборот');
select throws_ok($$select public.owner_salary_summary(date '2026-11-02', date '2026-12-01')$$, '22023', 'bad period', 'З5: начало не первое число');

-- З6: детализация сходится со сводкой
select is((select jsonb_array_length(public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-12-01') -> 'accruals')), 4, 'З6: четыре начисления Иванова');
select is((select jsonb_array_length(public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-12-01') -> 'payments')), 2, 'З6: две выплаты Иванова');
select is((public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-12-01') ->> 'accrued')::numeric, 1425::numeric, 'З6: итог детализации начислено');
select is((public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-12-01') ->> 'balance')::numeric, 425::numeric, 'З6: остаток детализации совпадает со сводкой');

-- З4: отмена
select throws_ok(format($$select public.owner_salary_payment_void(%L, '   ')$$, (select j ->> 'id' from p2)), '22023', 'bad reason', 'З4: причина обязательна');
create temp table v1 on commit drop as select public.owner_salary_payment_void((select (j ->> 'id')::uuid from p2), 'Ошибочно внесена') j;
grant select on v1 to authenticated;
select is((select (j ->> 'voided')::boolean from v1), true, 'З4: выплата отменена');
select throws_ok(format($$select public.owner_salary_payment_void(%L, 'ещё раз')$$, (select j ->> 'id' from p2)), '22023', 'already voided', 'З4: повторная отмена');
select is((select (r ->> 'paid')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-12-01', date '2026-12-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 0::numeric, 'З4: отменённая выплата не учитывается в сумме');
select is((select (r ->> 'balance')::numeric from jsonb_array_elements(public.owner_salary_summary(date '2026-12-01', date '2026-12-01') -> 'rows') r where r ->> 'staff' = 'Иванов Иван'), 725::numeric, 'З4: остаток вырос после отмены выплаты');
select is((select count(*)::int from jsonb_array_elements(public.owner_salary_detail('Иванов Иван', date '2026-11-01', date '2026-12-01') -> 'payments') p where (p ->> 'voided')::boolean and p ->> 'void_reason' = 'Ошибочно внесена'), 1, 'З4/З6: отменённая выплата остаётся в детализации с причиной');
create temp table v2 on commit drop as select public.owner_salary_accrual_void((select (j ->> 'id')::uuid from a5), 'Не нужна') j;
grant select on v2 to authenticated;
select throws_ok(format($$select public.owner_salary_accrual_void(%L, 'ещё раз')$$, (select j ->> 'id' from a5)), '22023', 'already voided', 'З4: повторная отмена начисления');
select throws_ok(format($$select public.owner_salary_accrual_void(%L, 'чужое')$$, (select j ->> 'id' from ba)), '22023', 'not found', 'З4/З1: чужое начисление отменить нельзя');
select throws_ok(format($$select public.owner_salary_payment_void(%L, 'чужое')$$, (select j ->> 'id' from bp)), '22023', 'not found', 'З4/З1: чужую выплату отменить нельзя');
select is((select count(*)::int from jsonb_array_elements(public.owner_salary_summary(date '2026-11-01', date '2026-12-01') -> 'rows') r where r ->> 'staff' = 'Новичок Новый'), 0, 'З5: сотрудник с отменённой записью и нулевым балансом не показывается');
reset role;

-- З8: журнал расходов шага 1 не тронут
select is((select count(*)::int from owner_private.expenses), (select n from exp_before), 'З8: выплата не создаёт строк в журнале расходов');
-- З9: аудит
select is((select count(*)::int from public.audit_log where entity = 'owner_salary_accrual' and action = 'owner_salary_accrual.add'), 6, 'З9: начисления в audit_log (5 владельца А + 1 владельца Б)');
select is((select count(*)::int from public.audit_log where entity = 'owner_salary_payment' and action = 'owner_salary_payment.add'), 4, 'З9: выплаты в audit_log (3 + 1 владельца Б)');
select is((select count(*)::int from public.audit_log where action in ('owner_salary_accrual.void', 'owner_salary_payment.void')), 2, 'З9: отмены в audit_log');
select is((select (after ->> 'void_reason') from public.audit_log where action = 'owner_salary_payment.void'), 'Ошибочно внесена', 'З9: причина отмены сохранена в журнале');

-- З1: изоляция и отказы
select as_user('00000000-0000-0000-0000-0000269d0a07');
select is((select jsonb_array_length(public.owner_salary_summary(date '2026-11-01', date '2026-11-01') -> 'rows')), 1, 'З1: владелец Б видит только свою строку');
select is(public.owner_salary_staff(), '["Чужой Тренер"]'::jsonb, 'З1: подсказки владельца Б только из его клуба');
reset role;
select as_user('00000000-0000-0000-0000-0000269d0a01');
select throws_ok($$select public.owner_salary_summary(date '2026-11-01', date '2026-11-01')$$, '42501', 'forbidden', 'З1: администратор: отказ');
select throws_ok($$select * from owner_private.salary_accruals$$, '42501', null, 'З1: прямой select от authenticated отклонён');
select throws_ok($$insert into owner_private.salary_payments (club_id, staff, paid_on, amount, method) values ('00000000-0000-0000-0000-0000269d0c01', 'х', current_date, 1, 'Наличные')$$, '42501', null, 'З1: прямая запись в таблицу отклонена');
select as_user('00000000-0000-0000-0000-0000269d0a03');
select throws_ok($$select public.owner_salary_accrual_add('х', date '2026-11-01', 'fixed', 1, 'х')$$, '42501', 'forbidden', 'З1: тренер: отказ');
select as_user('00000000-0000-0000-0000-0000269d0a04');
select throws_ok($$select public.owner_salary_payment_add('х', current_date, 1, 'Наличные', null, null)$$, '42501', 'forbidden', 'З1: родитель: отказ');
select as_user('00000000-0000-0000-0000-0000269d0a05');
select throws_ok($$select public.owner_salary_staff()$$, '42501', 'forbidden', 'З1: гость: отказ');
select as_user('00000000-0000-0000-0000-0000269d0a08');
select throws_ok($$select public.owner_salary_detail('х', date '2026-11-01', date '2026-11-01')$$, '42501', 'forbidden', 'З1: отозванный владелец: отказ');
select as_user('00000000-0000-0000-0000-0000269d0a09');
select throws_ok($$select public.owner_salary_accrual_void(null, 'х')$$, '42501', 'forbidden', 'З1: super_admin без клуба: отказ');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_salary_summary(date '2026-11-01', date '2026-11-01')$$, '42501', null, 'З1: anon: отказ');
reset role;

select * from finish();
rollback;
