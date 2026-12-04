-- pgTAP: #269 PR-D, разрезы поступлений для Owner (0245). Условия: docs/acceptance/owner-finance-269-pr-d-2026-12-04.md (Р1–Р14).
begin;
create extension if not exists pgtap;
select plan(55);

create function pg_temp.leaks() returns text language sql as $$
  select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'owner_private' and a.grantee = 0
    union all
    select 'public.owner_income_breakdown:' || r from unnest(array['anon', 'service_role']) r where has_function_privilege(r, 'public.owner_income_breakdown(date,date,date,date)', 'execute')
    union all
    select 'public.owner_income_breakdown:PUBLIC' from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where p.oid = 'public.owner_income_breakdown(date,date,date,date)'::regprocedure and a.grantee = 0
  ) q(x)
$$;

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
drop function if exists public.owner_income_breakdown(date, date, date, date);
drop function if exists owner_private.income_dims(uuid[], date, date);
\i db/migrations/0245_owner_income_breakdown.sql
select is(pg_temp.leaks(), '', 'Р2: при привилегиях по умолчанию Supabase прав нет, кроме authenticated на RPC');
\i db/migrations/0245_owner_income_breakdown.sql
select is(pg_temp.leaks(), '', 'Р2: повторный запуск миграции: прав по-прежнему нет');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00002690c001', 'Клуб А'), ('00000000-0000-0000-0000-00002690c002', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00002690a001', 926921, 'Админ',   true,  '00000000-0000-0000-0000-00002690c001'),
  ('00000000-0000-0000-0000-00002690a003', 926923, 'Тренер',  false, '00000000-0000-0000-0000-00002690c001'),
  ('00000000-0000-0000-0000-00002690a004', 926924, 'Родитель', false, '00000000-0000-0000-0000-00002690c001'),
  ('00000000-0000-0000-0000-00002690a005', 926925, 'Гость',   false, null),
  ('00000000-0000-0000-0000-00002690a006', 926926, 'Владелец А', false, '00000000-0000-0000-0000-00002690c001'),
  ('00000000-0000-0000-0000-00002690a007', 926927, 'Владелец Б', false, '00000000-0000-0000-0000-00002690c002'),
  ('00000000-0000-0000-0000-00002690a008', 926928, 'Бывший владелец', false, '00000000-0000-0000-0000-00002690c001'),
  ('00000000-0000-0000-0000-00002690a009', 926929, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00002690b001', '00000000-0000-0000-0000-00002690a006', 'owner', '00000000-0000-0000-0000-00002690c001', 'тест'),
  ('00000000-0000-0000-0000-00002690b002', '00000000-0000-0000-0000-00002690a007', 'owner', '00000000-0000-0000-0000-00002690c002', 'тест'),
  ('00000000-0000-0000-0000-00002690b003', '00000000-0000-0000-0000-00002690a008', 'owner', '00000000-0000-0000-0000-00002690c001', 'тест'),
  ('00000000-0000-0000-0000-00002690b004', '00000000-0000-0000-0000-00002690a009', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-00002690b003';

insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-00002690e001', '00000000-0000-0000-0000-00002690c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-00002690e002', '00000000-0000-0000-0000-00002690c001', 'U11', 'Red Garden'),
  ('00000000-0000-0000-0000-00002690e003', '00000000-0000-0000-0000-00002690c002', 'U9 Б', 'Isani');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00002690d001', '00000000-0000-0000-0000-00002690c001', '00000000-0000-0000-0000-00002690e001', 'Игрок А1', 'active'),
  ('00000000-0000-0000-0000-00002690d002', '00000000-0000-0000-0000-00002690c001', '00000000-0000-0000-0000-00002690e002', 'Игрок А2', 'active'),
  ('00000000-0000-0000-0000-00002690d003', '00000000-0000-0000-0000-00002690c001', null, 'Игрок А3', 'active'),
  ('00000000-0000-0000-0000-00002690d004', '00000000-0000-0000-0000-00002690c002', '00000000-0000-0000-0000-00002690e003', 'Игрок Б1', 'active');
insert into camps (id, club_id, name, starts_on, ends_on, location) values
  ('00000000-0000-0000-0000-00002690f001', '00000000-0000-0000-0000-00002690c001', 'Сбор А', '2026-11-10', '2026-11-20', 'Surami'),
  ('00000000-0000-0000-0000-00002690f002', '00000000-0000-0000-0000-00002690c002', 'Сбор Б', '2026-11-10', '2026-11-20', 'Surami');
insert into camp_participants (id, camp_id, player_id, amount) values
  ('00000000-0000-0000-0000-00002691a001', '00000000-0000-0000-0000-00002690f001', '00000000-0000-0000-0000-00002690d001', 300),
  ('00000000-0000-0000-0000-00002691a002', '00000000-0000-0000-0000-00002690f002', '00000000-0000-0000-0000-00002690d004', 700);
insert into matches (id, club_id, played_on, team) values ('00000000-0000-0000-0000-00002691b001', '00000000-0000-0000-0000-00002690c001', '2026-11-08', 'U11');
insert into match_fees (match_id, player_id, amount, paid) values ('00000000-0000-0000-0000-00002691b001', '00000000-0000-0000-0000-00002690d002', 30, true);
insert into equipment_orders (id, club_id, player_id, ordered_on, location) values
  ('00000000-0000-0000-0000-00002691c001', '00000000-0000-0000-0000-00002690c001', '00000000-0000-0000-0000-00002690d001', '2026-11-01', 'Ortachala');
insert into extra_sessions (id, club_id, starts_on, place) values ('00000000-0000-0000-0000-00002691d001', '00000000-0000-0000-0000-00002690c001', '2026-11-14', 'Isani');
insert into individual_sessions (id, club_id, external_id, starts_at) values ('00000000-0000-0000-0000-00002691d002', '00000000-0000-0000-0000-00002690c001', 'ind-269d-1', '2026-11-11 10:00+00');

-- Клуб А, ноябрь (подробный расчёт в acceptance: итог 655, поступления 805, возвраты -150)
insert into payments (id, player_id, amount, paid_on, method, cancels) values
  ('00000000-0000-0000-0000-00002692a001', '00000000-0000-0000-0000-00002690d001', 100, '2026-11-05', 'Наличные', null),
  ('00000000-0000-0000-0000-00002692a002', '00000000-0000-0000-0000-00002690d002', 200, '2026-11-12', 'Перевод', null),
  ('00000000-0000-0000-0000-00002692a003', '00000000-0000-0000-0000-00002690d003', 50, '2026-11-13', null, null),
  ('00000000-0000-0000-0000-00002692a004', '00000000-0000-0000-0000-00002690d001', -100, '2026-11-19', 'Наличные', '00000000-0000-0000-0000-00002692a001'),
  ('00000000-0000-0000-0000-00002692a005', '00000000-0000-0000-0000-00002690d001', 70, '2026-10-10', 'Наличные', null),
  ('00000000-0000-0000-0000-00002692a006', '00000000-0000-0000-0000-00002690d001', -20, '2026-10-15', 'Наличные', null),
  ('00000000-0000-0000-0000-00002692a007', '00000000-0000-0000-0000-00002690d004', 500, '2026-11-05', 'Перевод', null),
  ('00000000-0000-0000-0000-00002692a008', '00000000-0000-0000-0000-00002690d004', 900, '2026-10-10', 'Перевод', null);
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method) values
  ('00000000-0000-0000-0000-00002692b001', '00000000-0000-0000-0000-00002690f001', '00000000-0000-0000-0000-00002691a001', '00000000-0000-0000-0000-00002690d001', 300, '2026-11-10', 'payment', 'Перевод'),
  ('00000000-0000-0000-0000-00002692b002', '00000000-0000-0000-0000-00002690f001', '00000000-0000-0000-0000-00002691a001', '00000000-0000-0000-0000-00002690d001', -50, '2026-11-20', 'refund', 'Наличные'),
  ('00000000-0000-0000-0000-00002692b003', '00000000-0000-0000-0000-00002690f002', '00000000-0000-0000-0000-00002691a002', '00000000-0000-0000-0000-00002690d004', 700, '2026-11-12', 'payment', 'Перевод');
insert into match_payments (id, match_id, player_id, amount, paid_on, method) values
  ('00000000-0000-0000-0000-00002692c001', '00000000-0000-0000-0000-00002691b001', '00000000-0000-0000-0000-00002690d002', 30, '2026-11-08', 'Наличные');
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op) values
  ('00000000-0000-0000-0000-00002692d001', 'equipment',  '00000000-0000-0000-0000-00002691c001', '00000000-0000-0000-0000-00002690d001', 80, '2026-11-11', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-00002692d002', 'extra',      '00000000-0000-0000-0000-00002691d001', '00000000-0000-0000-0000-00002690d002', 20, '2026-11-14', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-00002692d003', 'individual', '00000000-0000-0000-0000-00002691d002', '00000000-0000-0000-0000-00002690d001', 25, '2026-11-11', 'Перевод', 'payment'),
  ('00000000-0000-0000-0000-00002692d004', 'equipment',  '00000000-0000-0000-0000-00002691c001', '00000000-0000-0000-0000-00002690d001', 999, '2026-11-02', null, 'opening_balance');
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- значение поля строки разреза: ключ строки (поле = значение) → число
create function pg_temp.f(j jsonb, part text, k text, v text, fld text) returns numeric language sql as $$
  select coalesce((select (e ->> fld)::numeric from jsonb_array_elements(j -> part) e where (e ->> k) is not distinct from v), -999999)
$$;

select as_user('00000000-0000-0000-0000-00002690a006');
create temp table bd on commit drop as select public.owner_income_breakdown('2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31') j;
create temp table sm on commit drop as select public.owner_income_summary('2026-11-01', '2026-11-30') j;
grant select on bd, sm to authenticated;

-- Р5: филиалы
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Isani', 'total_sum'), 20::numeric, 'Р5: Isani: абонемент группы U9 (100 и отмена -100) и доп. занятие (20) = 20');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Isani', 'reversals_sum'), -100::numeric, 'Р5: Isani: отмена видна отдельно');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Red Garden', 'total_sum'), 200::numeric, 'Р5: Red Garden: абонемент группы U11');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Surami', 'total_sum'), 250::numeric, 'Р5: Surami: сбор 300 и возврат -50 по camps.location');
select is(pg_temp.f((select j from bd), 'by_location', 'location', 'Ortachala', 'total_sum'), 80::numeric, 'Р5: Ortachala: экипировка по equipment_orders.location');
select is((select (e ->> 'total_sum')::numeric from bd, jsonb_array_elements(j -> 'by_location') e where e -> 'location' = 'null'::jsonb), 105::numeric, 'Р5: «филиал не определён» (location = null): абонемент без группы 50, матч 30, индивидуальное 25');
select is((select jsonb_array_length(j -> 'by_location') from bd), 5, 'Р5: пять строк филиалов, клуба Б нет');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_location') e), 655::numeric, 'Р4: сумма по филиалам = итогу 655');
-- Р6: группы
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9', 'total_sum'), 355::numeric, 'Р6: группа U9 = 355 (абонемент, сбор, экипировка, индивидуальное)');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U9', 'receipts_sum'), 505::numeric, 'Р6: группа U9: поступления 505');
select is(pg_temp.f((select j from bd), 'by_group', 'group_name', 'U11', 'total_sum'), 250::numeric, 'Р6: группа U11 = 250');
select is((select (e ->> 'total_sum')::numeric from bd, jsonb_array_elements(j -> 'by_group') e where e -> 'group_id' = 'null'::jsonb), 50::numeric, 'Р6: без группы = 50');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_group') e), 655::numeric, 'Р4: сумма по группам = итогу');
-- Р7: способ оплаты
select is(pg_temp.f((select j from bd), 'by_method', 'method', 'Наличные', 'total_sum'), 80::numeric, 'Р7: Наличные = 80 (с учётом отмен)');
select is(pg_temp.f((select j from bd), 'by_method', 'method', 'Перевод', 'total_sum'), 525::numeric, 'Р7: Перевод = 525');
select is(pg_temp.f((select j from bd), 'by_method', 'method', 'не указан', 'total_sum'), 50::numeric, 'Р7: пустой способ = «не указан» 50');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_method') e), 655::numeric, 'Р4: сумма по способам = итогу');
-- Р8: недели (понедельник)
select is(pg_temp.f((select j from bd), 'by_week', 'week_start', '2026-11-02', 'total_sum'), 130::numeric, 'Р8: неделя с 02.11 = 130');
select is(pg_temp.f((select j from bd), 'by_week', 'week_start', '2026-11-09', 'total_sum'), 675::numeric, 'Р8: неделя с 09.11 = 675');
select is(pg_temp.f((select j from bd), 'by_week', 'week_start', '2026-11-16', 'total_sum'), -150::numeric, 'Р8: неделя с 16.11 = -150 (только отмены)');
select is((select jsonb_array_length(j -> 'by_week') from bd), 3, 'Р8: три недели, пустые не выдуманы');
select is((select array_agg(e ->> 'week_start' order by ord) from bd, jsonb_array_elements(j -> 'by_week') with ordinality t(e, ord)), array['2026-11-02', '2026-11-09', '2026-11-16']::text[], 'Р13: недели по возрастанию');
select is((select sum((e ->> 'total_sum')::numeric) from bd, jsonb_array_elements(j -> 'by_week') e), 655::numeric, 'Р4: сумма по неделям = итогу');
-- Р9/Р10: сравнение и согласованность со сводкой
select is((select j -> 'current' from bd), '{"total_sum": 655, "receipts_sum": 805, "reversals_sum": -150}'::jsonb, 'Р10: текущий период: 805, -150, 655');
select is((select (j -> 'previous') - 'from' - 'to' from bd), '{"total_sum": 50, "receipts_sum": 70, "reversals_sum": -20}'::jsonb, 'Р10: прошлый период (октябрь клуба А, без клуба Б): 70, -20, 50');
select is((select sum((e ->> 'total_sum')::numeric) from sm, jsonb_array_elements(j -> 'sources') e), (select (j -> 'current' ->> 'total_sum')::numeric from bd), 'Р4: итог разреза = итогу сводки 0242');
select is((select (j ->> 'currency_not_stored')::boolean and (j ->> 'branch_unknown')::boolean from bd), true, 'Р11: признаки «валюта и филиал не хранятся» на месте');
select is(public.owner_income_breakdown('2026-11-01', '2026-11-30') -> 'previous', 'null'::jsonb, 'Р10: без прошлого периода previous = null');
select is(public.owner_income_breakdown('2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31'), (select j from bd), 'Р10: повторный вызов даёт тот же результат');
select ok(not (select j::text ~* '(profit|balance|прибыл|баланс|expense|расход)' from bd), 'Р11: нет прибыли, баланса, расходов');
-- Р3: периоды
select throws_ok($$select public.owner_income_breakdown('2026-11-30', '2026-11-01')$$, '22023', 'bad period', 'Р3: from > to');
select throws_ok($$select public.owner_income_breakdown('2025-01-01', '2026-11-30')$$, '22023', 'bad period', 'Р3: больше 400 дней');
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30', '2026-10-01', null)$$, '22023', 'bad period', 'Р3: прошлый период наполовину');
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30', '2026-10-31', '2026-10-01')$$, '22023', 'bad period', 'Р3: прошлый период вверх ногами');
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30', '2024-01-01', '2026-10-31')$$, '22023', 'bad period', 'Р3: прошлый период длиннее 400 дней');
reset role;

-- Р1: владелец Б видит только Б
select as_user('00000000-0000-0000-0000-00002690a007');
select is((select sum((e ->> 'total_sum')::numeric) from jsonb_array_elements(public.owner_income_breakdown('2026-11-01', '2026-11-30') -> 'by_method') e), 1200::numeric, 'Р1: владелец Б: 500 + 700 = 1200, клуба А нет');
select is((public.owner_income_breakdown('2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31') -> 'previous' ->> 'total_sum')::numeric, 900::numeric, 'Р1: владелец Б: прошлый период 900');
reset role;
-- Р1: отказы
select as_user('00000000-0000-0000-0000-00002690a001');
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Р1: администратор — отказ');
select as_user('00000000-0000-0000-0000-00002690a003');
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Р1: тренер — отказ');
select as_user('00000000-0000-0000-0000-00002690a004');
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Р1: родитель — отказ');
select as_user('00000000-0000-0000-0000-00002690a005');
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Р1: гость — отказ');
select as_user('00000000-0000-0000-0000-00002690a008');
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Р1: отозванный владелец — отказ');
select as_user('00000000-0000-0000-0000-00002690a009');
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Р1: super_admin без Owner — отказ');
reset role;
select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30')$$, '42501', 'not authenticated', 'Р1: без sub — not authenticated');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30')$$, '42501', null, 'Р2: anon не исполняет');
reset role;
select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00002690a006', 'role', 'service_role')::text, true);
select throws_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30')$$, '42501', null, 'Р2: service_role не исполняет даже с sub владельца');
reset role;
select as_user('00000000-0000-0000-0000-00002690a006');
select throws_ok($$select * from owner_private.income_dims(array['00000000-0000-0000-0000-00002690c001']::uuid[], '2026-11-01', '2026-11-30')$$, '42501', null, 'Р2: owner_private.income_dims напрямую недоступна');
-- pg_temp подмена
create temp table payments (like public.payments including defaults);
insert into pg_temp.payments (player_id, amount, paid_on) values ('00000000-0000-0000-0000-00002690d001', 99999, '2026-11-05');
create temp table groups (like public.groups including defaults);
create temp table players (like public.players including defaults);
set local search_path = pg_temp, public;
select is((public.owner_income_breakdown('2026-11-01', '2026-11-30') -> 'current' ->> 'total_sum')::numeric, 655::numeric, 'Р2: временные payments, groups, players в pg_temp результат не меняют');
reset role;
set local search_path = public;
-- свойства функций
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname in ('owner_income_breakdown', 'income_dims')
    and (not p.prosecdef or p.provolatile <> 's' or p.proconfig is distinct from array['search_path=""'])), 0, 'Р2: обе функции STABLE, SECURITY DEFINER, search_path=""');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname in ('owner_income_breakdown', 'income_dims')
    and p.prosrc ~* 'exception\s+when'), 0, 'Р2: нет обработчиков exception when');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname in ('owner_income_breakdown', 'income_dims')
    and p.prosrc ~* '(\mexecute\M|insert\s+into|\mupdate\s+\S+\s+set|delete\s+from)'), 0, 'Р2: нет динамического SQL и записи');
create temp table cnt0 on commit drop as select (select count(*) from public.payments) p, (select count(*) from public.service_payments) s, (select count(*) from public.audit_log) a;
select as_user('00000000-0000-0000-0000-00002690a006');
select lives_ok($$select public.owner_income_breakdown('2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31')$$, 'Р2: вызов отрабатывает');
reset role;
select is((select (select count(*) from public.payments) = p and (select count(*) from public.service_payments) = s and (select count(*) from public.audit_log) = a from cnt0), true, 'Р2: после вызова таблицы и аудит без изменений');

select * from finish();
rollback;
