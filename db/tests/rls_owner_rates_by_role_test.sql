-- pgTAP: ставки тренера по ролям и ставка на отдельное событие (0290). Условия: docs/acceptance/owner-finance-269-rates-by-role-2026-12-14.md (Р1–Р11).
begin;
create extension if not exists pgtap;
select plan(50);

create function pg_temp.leaks() returns text language sql as $$
  select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and p.proname in ('pay_role_kind', 'pay_rate_event_to_json', 'pay_event_fact', 'salary_calc_rows', 'salary_known')
        and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'table:pay_rate_events:' || r || ':' || pr
      from unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr
      where has_table_privilege(r, 'owner_private.pay_rate_events', pr)
    union all
    select 'public.' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'service_role']) r
      where n.nspname = 'public' and p.proname in ('owner_pay_rate_add', 'owner_pay_rate_event_set', 'owner_pay_rate_event_void', 'owner_salary_calc_events')
        and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'public.' || p.proname || ':noauth' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('owner_pay_rate_add', 'owner_pay_rate_event_set', 'owner_pay_rate_event_void', 'owner_salary_calc_events')
        and not has_function_privilege('authenticated', p.oid, 'execute')
  ) q(x)
$$;

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0290_rates_by_role.sql
select is(pg_temp.leaks(), '', 'Р8: при привилегиях по умолчанию Supabase прав нет, кроме authenticated на RPC');
\i db/migrations/0290_rates_by_role.sql
select is(pg_temp.leaks(), '', 'Р8: повторный запуск миграции: прав по-прежнему нет');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname in ('pay_role_kind', 'pay_rate_event_to_json', 'pay_event_fact', 'owner_pay_rate_event_set',
    'owner_pay_rate_event_void', 'owner_salary_calc_events') and not (p.prosecdef and p.proconfig = array['search_path=""'])), 0,
  'Р8: новые функции SECURITY DEFINER с пустым search_path');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000290c001', 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00000290a001', 929001, 'Админ', true, '00000000-0000-0000-0000-00000290c001'),
  ('00000000-0000-0000-0000-00000290a002', 929002, 'Владелец', false, '00000000-0000-0000-0000-00000290c001');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00000290b001', '00000000-0000-0000-0000-00000290a002', 'owner', '00000000-0000-0000-0000-00000290c001', 'тест');
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against) values
  ('00000000-0000-0000-0000-00000290d001', '00000000-0000-0000-0000-00000290c001', '2026-11-08', 'U10', 'Динамо', 3, 1),
  ('00000000-0000-0000-0000-00000290d002', '00000000-0000-0000-0000-00000290c001', '2026-11-09', 'U12', 'Локомотив', 2, 2),
  ('00000000-0000-0000-0000-00000290d003', '00000000-0000-0000-0000-00000290c001', '2026-11-10', 'U12', 'Арсенал', 1, 0);
insert into match_staff (match_id, coach, role) values
  ('00000000-0000-0000-0000-00000290d001', 'Иванов Иван', 'Тренер'),
  ('00000000-0000-0000-0000-00000290d001', 'Вова', 'Оператор'),
  ('00000000-0000-0000-0000-00000290d001', 'Петров Петр', 'Тренер'),
  ('00000000-0000-0000-0000-00000290d001', 'Сидоров', 'Оператор'),
  ('00000000-0000-0000-0000-00000290d003', 'Вова', 'Оператор');
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- Р1. Роль «Тренер на стажировке» в штате матча.
select as_user('00000000-0000-0000-0000-00000290a001');
select lives_ok($$select public.match_staff_set('00000000-0000-0000-0000-00000290d002', '[{"coach":"Вова","role":"Тренер на стажировке"}]')$$,
  'Р1: штат матча принимает роль «Тренер на стажировке»');
select throws_ok($$select public.match_staff_set('00000000-0000-0000-0000-00000290d002', '[{"coach":"Вова","role":"Стажер"}]')$$,
  '22023', 'bad role', 'Р1: неизвестная роль отклоняется');
select throws_ok($$select public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d001|Вова|Оператор', 10, 'x')$$,
  '42501', null, 'Р8: администратор не задает ставку на событие');
select throws_ok($$select public.owner_pay_rate_event_void('00000000-0000-0000-0000-00000290d001', 'x')$$,
  '42501', null, 'Р8: администратор не отменяет ставку на событие');
select throws_ok($$select public.owner_salary_calc_events(date '2026-11-01')$$,
  '42501', null, 'Р8: администратор не читает расчет событий');
reset role;

-- Р2. Ставки по ролям.
select as_user('00000000-0000-0000-0000-00000290a002');
select lives_ok($$select public.owner_pay_rate_add('Иванов Иван', 'match', 100, date '2026-10-01')$$, 'Р2: ставка «Тренер» (match)');
select lives_ok($$select public.owner_pay_rate_add('Вова', 'match_operator', 30, date '2026-10-01')$$, 'Р2: ставка «Оператор»');
select lives_ok($$select public.owner_pay_rate_add('Вова', 'match_trainee', 60, date '2026-10-01')$$, 'Р2: ставка «Тренер на стажировке»');
select throws_ok($$select public.owner_pay_rate_add('Вова', 'match_coach', 60, date '2026-10-01')$$, '22023', 'bad kind', 'Р2: неизвестный вид ставки');

-- Р3, Р4. Факты по ролям.
create temp table ev as select * from jsonb_to_recordset(public.owner_salary_calc_events(date '2026-11-01'))
  as x(source text, source_key text, staff text, title text, status text, amount numeric, event_rate jsonb);
select is((select amount from ev where source_key = '00000000-0000-0000-0000-00000290d001|Иванов Иван'), 100::numeric,
  'Р3: «Тренер» по прежнему ключу и ставке match');
select is((select amount from ev where source_key = '00000000-0000-0000-0000-00000290d001|Вова|Оператор'), 30::numeric, 'Р3: оператор по ставке оператора');
select is((select amount from ev where source_key = '00000000-0000-0000-0000-00000290d002|Вова|Тренер на стажировке'), 60::numeric,
  'Р3: стажер по ставке стажера, ключ с ролью');
select is((select status from ev where source_key = '00000000-0000-0000-0000-00000290d001|Петров Петр'), 'no_rate', 'Р4: «Тренер» без ставки: нет ставки');
select is((select count(*)::int from ev where staff = 'Сидоров'), 0, 'Р4: оператор без ставки в расчет не попадает');
select ok((select title like '%(Оператор)%' from ev where source_key = '00000000-0000-0000-0000-00000290d001|Вова|Оператор'), 'Р3: в названии роль');

-- Р5, Р7. Ставка на событие.
select throws_ok($$select public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d002|Вова|Тренер на стажировке', 80, '  ')$$,
  '22023', 'bad reason', 'Р5: причина обязательна');
select throws_ok($$select public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d002|Вова|Оператор', 80, 'x')$$,
  '22023', 'not found', 'Р5: нет такой роли на матче');
select throws_ok($$select public.owner_pay_rate_event_set('match', 'abc', 80, 'x')$$, '22023', 'not found', 'Р5: битый ключ');
select is((public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d002|Вова|Тренер на стажировке', 80, 'стажировка, договорились') ->> 'reaccrued'),
  'false', 'Р5: ставка на неначисленное событие');
drop table ev;
create temp table ev as select * from jsonb_to_recordset(public.owner_salary_calc_events(date '2026-11-01'))
  as x(source text, source_key text, staff text, title text, status text, amount numeric, event_rate jsonb);
select is((select amount from ev where source_key = '00000000-0000-0000-0000-00000290d002|Вова|Тренер на стажировке'), 80::numeric, 'Р5: ставка на событие важнее ставки роли');
select ok((select title like '%ставка на событие%' and event_rate is not null from ev where source_key = '00000000-0000-0000-0000-00000290d002|Вова|Тренер на стажировке'),
  'Р5: событие помечено');
select is((select amount from ev where source_key = '00000000-0000-0000-0000-00000290d003|Вова|Оператор'), 30::numeric, 'Р7: другой матч Вовы по ставке роли');
reset role;
select is((select count(*)::int from public.audit_log where entity = 'pay_rate_event' and action = 'owner_pay_rate_event.set'), 1, 'Р5: запись в журнале');
select as_user('00000000-0000-0000-0000-00000290a002');

-- Р6. Уже начисленное событие в открытом месяце.
select lives_ok($$select public.owner_pay_rate_add('Петров Петр', 'match', 90, date '2026-10-01')$$, 'Р6: ставка Петрову');
select is((public.owner_salary_calc_apply(date '2026-11-01') ->> 'created')::int, 5, 'Р6: расчет создал пять начислений');
select is((public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d001|Иванов Иван', 150, 'был старшим') ->> 'reaccrued'), 'true',
  'Р6: начисленное событие пересчитано');
reset role;
select is((select count(*)::int from owner_private.salary_accruals where source_key = '00000000-0000-0000-0000-00000290d001|Иванов Иван' and voided_at is not null
  and void_reason = 'ставка на событие изменена'), 1, 'Р6: старое начисление отменено с причиной');
select is((select amount from owner_private.salary_accruals where staff = 'Иванов Иван' and source is null and voided_at is null), 150::numeric,
  'Р6: новое начисление на новую сумму');
select is((select coalesce(sum(amount), 0) from owner_private.salary_accruals where period = '2026-11-01' and voided_at is null), 380::numeric,
  'Р6: итог месяца 150 + 90 + 30 + 80 + 30');
select as_user('00000000-0000-0000-0000-00000290a002');
select is((public.owner_salary_calc_apply(date '2026-11-01') ->> 'created')::int, 0, 'Р6: повторный расчет ничего не добавляет');
select throws_ok($$select public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d001|Иванов Иван', 0, 'ноль')$$,
  '22023', 'bad amount', 'Р6: ошибка суммы: ничего не меняется');
select lives_ok($$select public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d001|Иванов Иван', 160, 'уточнили')$$,
  'Р6: повторная ставка на то же событие');
reset role;
select is((select count(*)::int from owner_private.pay_rate_events where source_key = '00000000-0000-0000-0000-00000290d001|Иванов Иван' and voided_at is null), 1,
  'Р6: действует одна ставка на событие');
select is((select string_agg(amount::text, ',' order by amount) from owner_private.salary_accruals where staff = 'Иванов Иван' and voided_at is null), '160.00',
  'Р6: повторная ставка заменила начисление прежней ставки на событие');
-- Р6. Цикл: отмена ставки на событие, затем новая ставка (170).
create temp table ev_iv as select id from owner_private.pay_rate_events
  where source_key = '00000000-0000-0000-0000-00000290d001|Иванов Иван' and voided_at is null;
grant select on ev_iv to authenticated;
select as_user('00000000-0000-0000-0000-00000290a002');
select lives_ok($$select public.owner_pay_rate_event_void((select id from ev_iv), 'передумали')$$, 'Р6: отмена ставки на событие перед новой (170)');
select is((public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d001|Иванов Иван', 170, 'снова') ->> 'reaccrued')::boolean, true,
  'Р6: set после void находит действующее начисление (170)');
reset role;
drop table ev_iv;
select is((select string_agg(amount::text, ',' order by amount) from owner_private.salary_accruals where staff = 'Иванов Иван' and voided_at is null), '170.00',
  'Р6: после void -> set одно действующее начисление на последнюю сумму (170)');

-- Р6. Цикл: отмена ставки на событие, затем новая ставка (180).
create temp table ev_iv as select id from owner_private.pay_rate_events
  where source_key = '00000000-0000-0000-0000-00000290d001|Иванов Иван' and voided_at is null;
grant select on ev_iv to authenticated;
select as_user('00000000-0000-0000-0000-00000290a002');
select lives_ok($$select public.owner_pay_rate_event_void((select id from ev_iv), 'передумали')$$, 'Р6: отмена ставки на событие перед новой (180)');
select is((public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d001|Иванов Иван', 180, 'снова') ->> 'reaccrued')::boolean, true,
  'Р6: set после void находит действующее начисление (180)');
reset role;
drop table ev_iv;
select is((select string_agg(amount::text, ',' order by amount) from owner_private.salary_accruals where staff = 'Иванов Иван' and voided_at is null), '180.00',
  'Р6: после void -> set одно действующее начисление на последнюю сумму (180)');
select as_user('00000000-0000-0000-0000-00000290a002');

-- Р6. Закрытый месяц.
select lives_ok($$select public.owner_salary_close(date '2026-11-01', true)$$, 'Р6: месяц закрыт');
select throws_ok($$select public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d003|Вова|Оператор', 50, 'x')$$,
  '22023', 'period closed', 'Р6: в закрытом месяце ставку на событие не задать');
reset role;
select is((select count(*)::int from owner_private.salary_accruals where period = '2026-11-01'), 9,
  'Р6: после отказа в закрытом месяце начислений столько же (5 расчетных + 4 ручных)');
select is((select count(*)::int from owner_private.pay_rate_events), 5, 'Р6: после отказа ставок на события столько же');
create temp table ev_id as select id from owner_private.pay_rate_events where voided_at is null limit 1;
grant select on ev_id to authenticated;
select as_user('00000000-0000-0000-0000-00000290a002');
select throws_ok($$select public.owner_pay_rate_event_void((select id from ev_id), 'x')$$,
  '22023', 'period closed', 'Р6: в закрытом месяце ставку на событие не отменить');
reset role;

-- Дата события может измениться, а исходное начисление остаться в закрытом месяце.
update public.matches set played_on = '2026-12-01' where id = '00000000-0000-0000-0000-00000290d001';
select as_user('00000000-0000-0000-0000-00000290a002');
select throws_ok($$select public.owner_pay_rate_event_set('match', '00000000-0000-0000-0000-00000290d001|Иванов Иван', 190, 'x')$$,
  '22023', 'accrual period mismatch', 'Р6: перенос матча не открывает начисления закрытого месяца');
reset role;
select is((select string_agg(amount::text, ',' order by amount) from owner_private.salary_accruals where staff = 'Иванов Иван' and voided_at is null),
  '180.00', 'Р6: начисление закрытого месяца после переноса не изменилось');

select * from finish();
rollback;
