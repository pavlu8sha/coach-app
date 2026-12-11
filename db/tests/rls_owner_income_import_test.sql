-- pgTAP: #1025 PR-1, строки method='import' не деньги и диагностика paid-флагов по шести видам (0276).
-- Условия: docs/acceptance/owner-finance-1025-import-not-money-2026-12-11.md (Р1–Р9).
begin;
create extension if not exists pgtap;
select plan(45);

-- Худший случай: привилегии по умолчанию Supabase.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0276_owner_income_import_not_money.sql
\i db/migrations/0276_owner_income_import_not_money.sql

-- Фикстуры без пользовательских триггеров (как после импорта).
set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-000010250c01', 'Клуб 1025');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-000010250a01', 102501, 'Владелец', false, '00000000-0000-0000-0000-000010250c01'),
  ('00000000-0000-0000-0000-000010250a02', 102502, 'Админ',    true,  '00000000-0000-0000-0000-000010250c01'),
  ('00000000-0000-0000-0000-000010250a03', 102503, 'Тренер',   false, '00000000-0000-0000-0000-000010250c01');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-000010250b01', '00000000-0000-0000-0000-000010250a01', 'owner', '00000000-0000-0000-0000-000010250c01', 'тест');
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-000010250d01', '00000000-0000-0000-0000-000010250c01', 'Игрок 1', 'active'),
  ('00000000-0000-0000-0000-000010250d02', '00000000-0000-0000-0000-000010250c01', 'Игрок 2', 'active'),
  ('00000000-0000-0000-0000-000010250d03', '00000000-0000-0000-0000-000010250c01', 'Игрок 3', 'active'),
  ('00000000-0000-0000-0000-000010250d04', '00000000-0000-0000-0000-000010250c01', 'Игрок 4', 'active'),
  ('00000000-0000-0000-0000-000010250d05', '00000000-0000-0000-0000-000010250c01', 'Игрок 5', 'active'),
  ('00000000-0000-0000-0000-000010250d06', '00000000-0000-0000-0000-000010250c01', 'Игрок 6', 'active');
insert into groups (id, club_id, name, location) values ('00000000-0000-0000-0000-000010250e01', '00000000-0000-0000-0000-000010250c01', 'U9-1025', 'Исани');
insert into sessions (id, group_id, starts_at) values ('00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250e01', '2026-11-04 10:00+00');
insert into matches (id, club_id, played_on, team) values ('00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250c01', '2026-11-08', 'U9');
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values ('00000000-0000-0000-0000-000010251101', '00000000-0000-0000-0000-000010250c01', 'U9', 'cup', 'Турнир 1025', 40, '2026-11-09');
insert into individual_sessions (id, club_id, external_id, starts_at) values
  ('00000000-0000-0000-0000-000010251201', '00000000-0000-0000-0000-000010250c01', 'ind-1025-1', '2026-11-11 10:00+00'),
  ('00000000-0000-0000-0000-000010251202', '00000000-0000-0000-0000-000010250c01', 'ind-1025-2', '2026-11-12 10:00+00'),
  ('00000000-0000-0000-0000-000010251203', '00000000-0000-0000-0000-000010250c01', 'ind-1025-3', '2026-11-13 10:00+00');
insert into extra_sessions (id, club_id, starts_on, amount) values
  ('00000000-0000-0000-0000-000010251301', '00000000-0000-0000-0000-000010250c01', '2026-11-13', 20),
  ('00000000-0000-0000-0000-000010251302', '00000000-0000-0000-0000-000010250c01', '2026-11-14', 20);

-- Матч: d1 только import; d2 import + реальные 20; d3 флаг без строк; d4 нулевой взнос; d5 реальный платёж и сторно; d6 не оплатил.
insert into match_fees (match_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d01', 30, true),
  ('00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d02', 30, true),
  ('00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d03', 30, true),
  ('00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d04', 0,  true),
  ('00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d05', 30, true),
  ('00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d06', 30, false);
insert into match_payments (id, match_id, player_id, amount, paid_on, method, cancels) values
  ('00000000-0000-0000-0000-000010255001', '00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d01', 30, '2026-11-10', 'import', null),
  ('00000000-0000-0000-0000-000010255002', '00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d02', 30, '2026-11-10', 'import', null),
  ('00000000-0000-0000-0000-000010255003', '00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d02', 20, '2026-11-11', 'Наличные', null),
  ('00000000-0000-0000-0000-000010255004', '00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d05', 30, '2026-11-12', 'Перевод', null),
  ('00000000-0000-0000-0000-000010255005', '00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d05', -30, '2026-11-13', 'Перевод', '00000000-0000-0000-0000-000010255004');
-- Турнир: d1 только import; d2 реальный платёж; d3 флаг без строк; d4 нулевой взнос.
insert into tournament_fees (tournament_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-000010251101', '00000000-0000-0000-0000-000010250d01', 40, true),
  ('00000000-0000-0000-0000-000010251101', '00000000-0000-0000-0000-000010250d02', 40, true),
  ('00000000-0000-0000-0000-000010251101', '00000000-0000-0000-0000-000010250d03', 40, true),
  ('00000000-0000-0000-0000-000010251101', '00000000-0000-0000-0000-000010250d04', 0,  true);
insert into tournament_payments (id, tournament_id, player_id, amount, paid_on, method) values
  ('00000000-0000-0000-0000-000010256001', '00000000-0000-0000-0000-000010251101', '00000000-0000-0000-0000-000010250d01', 40, '2026-11-10', 'import'),
  ('00000000-0000-0000-0000-000010256002', '00000000-0000-0000-0000-000010251101', '00000000-0000-0000-0000-000010250d02', 40, '2026-11-10', 'Наличные');
-- Индивидуальные: d1 флаг без денег (в счётчике); d2 с платежом; d3 платёж и откат; d4 нулевая сумма.
insert into individual_bookings (session_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-000010251201', '00000000-0000-0000-0000-000010250d01', 25, true),
  ('00000000-0000-0000-0000-000010251202', '00000000-0000-0000-0000-000010250d02', 25, true),
  ('00000000-0000-0000-0000-000010251203', '00000000-0000-0000-0000-000010250d03', 25, true),
  ('00000000-0000-0000-0000-000010251203', '00000000-0000-0000-0000-000010250d04', 0,  true);
-- Дополнительные: d1 без paid_amount (сумма из занятия 20), без денег; d2 с платежом.
insert into extra_bookings (session_id, player_id, paid, paid_amount) values
  ('00000000-0000-0000-0000-000010251301', '00000000-0000-0000-0000-000010250d01', true, null),
  ('00000000-0000-0000-0000-000010251302', '00000000-0000-0000-0000-000010250d02', true, 15);
-- Доп. посещения: d1 без денег; d2 бесплатное закрытие (0); d3 с платежом; d4 без paid_amount (старая запись, сумма 20) без денег.
insert into session_guests (session_id, player_id, amount, paid, paid_amount, method) values
  ('00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d01', 20, true, 20, 'Наличные'),
  ('00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d02', 20, true, 0,  null),
  ('00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d03', 20, true, 20, 'Наличные'),
  ('00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d04', 20, true, null, null);
-- Оплата за визит: d1 без денег; d2 бесплатное закрытие; d3 с платежом; d5 платёж и сторно.
insert into own_visits (session_id, player_id, amount, paid, paid_amount, method) values
  ('00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d01', 20, true, 20, 'Наличные'),
  ('00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d02', 20, true, 0,  null),
  ('00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d03', 20, true, 20, 'Наличные'),
  ('00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d05', 20, true, 20, 'Наличные');
-- Журнал услуг (op/amount по ограничениям: reversal отрицательный, import в service_payments невозможен constraint-ом).
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, cancels, op) values
  ('00000000-0000-0000-0000-000010257001', 'individual', '00000000-0000-0000-0000-000010251202', '00000000-0000-0000-0000-000010250d02', 25, '2026-11-12', 'Наличные', null, 'payment'),
  ('00000000-0000-0000-0000-000010257002', 'individual', '00000000-0000-0000-0000-000010251203', '00000000-0000-0000-0000-000010250d03', 25, '2026-11-13', 'Наличные', null, 'payment'),
  ('00000000-0000-0000-0000-000010257003', 'individual', '00000000-0000-0000-0000-000010251203', '00000000-0000-0000-0000-000010250d03', -25, '2026-11-14', 'Наличные', '00000000-0000-0000-0000-000010257002', 'reversal'),
  ('00000000-0000-0000-0000-000010257004', 'extra', '00000000-0000-0000-0000-000010251302', '00000000-0000-0000-0000-000010250d02', 15, '2026-11-14', 'Перевод', null, 'payment'),
  ('00000000-0000-0000-0000-000010257005', 'visit', '00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d03', 20, '2026-11-04', 'Наличные', null, 'payment'),
  ('00000000-0000-0000-0000-000010257006', 'own_visit', '00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d03', 20, '2026-11-04', 'Наличные', null, 'payment'),
  ('00000000-0000-0000-0000-000010257007', 'own_visit', '00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d05', 20, '2026-11-04', 'Наличные', null, 'payment'),
  ('00000000-0000-0000-0000-000010257008', 'own_visit', '00000000-0000-0000-0000-000010250e02', '00000000-0000-0000-0000-000010250d05', -20, '2026-11-05', 'Наличные', '00000000-0000-0000-0000-000010257007', 'reversal'),
  ('00000000-0000-0000-0000-000010257009', 'equipment', '00000000-0000-0000-0000-000010258001', '00000000-0000-0000-0000-000010250d01', 999, '2026-11-01', null, null, 'opening_balance');
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- Ожидание денег за 2026-11-01..2026-11-30 (import не входит):
--   матч: 20 (d2) + 30 (d5) - 30 (сторно) = 20; турнир 40; услуги: 25 + 25 - 25 + 15 + 20 + 20 - 20 = 80 (opening_balance 999 не входит).
--   итого 140; строк: матч 3, турнир 1, услуги 8 = 12. С import было бы +30+30+40 = 240.
select as_user('00000000-0000-0000-0000-000010250a01');
create temp table sum_o on commit drop as select public.owner_income_summary('2026-11-01', '2026-11-30') j;
grant select on sum_o to authenticated;
create temp table list_o on commit drop as select public.owner_income_list('2026-11-01', '2026-11-30', null, 500, 0) j;
grant select on list_o to authenticated;

-- Р1: источник Owner Income
select is((select (j ->> 'total_count')::int from list_o), 12, 'Р1: список: 12 строк, import-строки match/tournament не в списке');
select is((select sum((e ->> 'amount')::numeric) from list_o, jsonb_array_elements(j -> 'rows') e), 140::numeric, 'Р1: сумма списка 140 (без import)');
select is((select count(*)::int from list_o, jsonb_array_elements(j -> 'rows') e where e ->> 'method' = 'import'), 0, 'Р1: в списке нет method=import');
select is((select sum((e ->> 'total_sum')::numeric) from sum_o, jsonb_array_elements(j -> 'sources') e), 140::numeric, 'Р1: сумма сводки 140 и равна списку');
select is((select (e ->> 'total_sum')::numeric from sum_o, jsonb_array_elements(j -> 'sources') e where e ->> 'source' = 'match'), 20::numeric, 'Р1: матч: 20 = реальные 20 + 30 − 30, import не входит');
select is((select (e ->> 'total_sum')::numeric from sum_o, jsonb_array_elements(j -> 'sources') e where e ->> 'source' = 'tournament'), 40::numeric, 'Р1: турнир: 40, import 40 не входит');
select is((select (e ->> 'reversals_sum')::numeric from sum_o, jsonb_array_elements(j -> 'sources') e where e ->> 'source' = 'match'), -30::numeric, 'Р1: сторно реального платежа остаётся');
select is((select count(*)::int from list_o, jsonb_array_elements(j -> 'rows') e where e ->> 'source_id' = '00000000-0000-0000-0000-000010257009'), 0, 'Р1: opening_balance по-прежнему не доход');
select is((public.owner_income_breakdown('2026-11-01', '2026-11-30') -> 'current' ->> 'total_sum')::numeric, 140::numeric, 'Р1: разрезы (0243): те же 140');
select is((public.owner_report_summary('2026-11-01', '2026-11-30') ->> 'received')::numeric, 140::numeric, 'Р1: отчёт владельца (0267): получено 140');

-- Р5/Р6: диагностика
create function pg_temp.fl(k text, f text) returns numeric language plpgsql stable as $$
begin return (((select j from sum_o) -> 'paid_flags_info' -> k) ->> f)::numeric; end $$;
select is((select j -> 'paid_flags_without_money' from sum_o), '{"match": 2, "tournament": 2, "individual": 1, "extra": 1, "visit": 2, "own_visit": 1}'::jsonb, 'Р6: числа по шести видам (ключ старого формата сохранён)');
select is(pg_temp.fl('match', 'count'), 2::numeric, 'Р5: матч: d1 (только import) и d3 (без строк); d2 (import+реальный), d4 (0), d5 нет');
select is(pg_temp.fl('match', 'sum'), 60::numeric, 'Р5: матч: сумма 60 (информационная)');
select is(pg_temp.fl('tournament', 'count'), 2::numeric, 'Р5: турнир: d1 (только import) и d3');
select is(pg_temp.fl('tournament', 'sum'), 80::numeric, 'Р5: турнир: сумма 80');
select is(pg_temp.fl('individual', 'count'), 1::numeric, 'Р5: индивидуальные: только d1; платёж и платёж+откат, нулевая сумма не считаются');
select is(pg_temp.fl('individual', 'sum'), 25::numeric, 'Р5: индивидуальные: сумма 25');
select is(pg_temp.fl('extra', 'count'), 1::numeric, 'Р5: дополнительные: d1');
select is(pg_temp.fl('extra', 'sum'), 20::numeric, 'Р5: дополнительные: сумма из занятия, когда paid_amount пуст');
select is(pg_temp.fl('visit', 'count'), 2::numeric, 'Р5: доп. посещения: d1 (без денег) и d4 (старая запись); бесплатное закрытие d2 и оплаченный d3 нет');
select is(pg_temp.fl('visit', 'sum'), 40::numeric, 'Р5: доп. посещения: сумма 40 (paid_amount пуст → сумма записи)');
select is(pg_temp.fl('own_visit', 'count'), 1::numeric, 'Р5: оплата за визит: только d1; d2 бесплатно, d3 оплачен, d5 платёж+сторно нет');
select is(pg_temp.fl('own_visit', 'sum'), 20::numeric, 'Р5: оплата за визит: сумма 20');
select is(pg_temp.fl('total', 'count'), 9::numeric, 'Р6: общий итог: число');
select is(pg_temp.fl('total', 'sum'), 245::numeric, 'Р6: общий итог: сумма (информационная)');
select is((select j -> 'paid_flags_info' -> 'match' ?& array['count', 'sum'] from sum_o), true, 'Р6: у вида есть count и sum');
select ok(not exists (select 1 from sum_o, jsonb_array_elements(j -> 'sources') e where e::text ~ 'paid_flags'), 'Р6: диагностика не входит в sources');
reset role;

-- Р2: касса (администратор)
select as_user('00000000-0000-0000-0000-000010250a02');
select is((public.cash_report('2026-11-01', '2026-11-30') ->> 'total')::numeric, 140::numeric, 'Р2: касса за ноябрь 140 (import match/tournament не входят)');
select is(jsonb_array_length(public.cash_report('2026-11-01', '2026-11-30') -> 'rows'), 12, 'Р2: в кассе 12 строк');
select is((select count(*)::int from jsonb_array_elements(public.cash_report('2026-11-01', '2026-11-30') -> 'rows') e where e ->> 'kind' in ('Взнос матча', 'Взнос события')), 4, 'Р2: взносы матча и события: 3 + 1 реальных строки');
select is((select sum((x ->> 'sum')::numeric) from jsonb_array_elements(public.cash_report('2026-11-01', '2026-11-30') -> 'by_method') x), 140::numeric, 'Р2: сумма по способам сходится с итогом');
select is((select jsonb_agg(x ->> 'what') from jsonb_array_elements(public.cash_day_service('2026-11-10')) x), '["Взнос события"]'::jsonb, 'Р2: за 10.11 в дневном списке только реальный взнос события 40; три import-строки (2 матча, 1 турнира) не показаны');
select is((select sum((x ->> 'amount')::numeric) from jsonb_array_elements(public.cash_day_service('2026-11-11')) x), 20::numeric, 'Р2: за 11.11 реальные 20 остаются');
select is((select count(*)::int from jsonb_array_elements(public.cash_day_service('2026-11-12')) x where x ->> 'what' = 'Взнос матча'), 1, 'Р2: реальный платёж 12.11 в дневном списке');
select is((select sum((x ->> 'amount')::numeric) from jsonb_array_elements(public.cash_day_service('2026-11-13')) x where x ->> 'what' = 'Взнос матча'), -30::numeric, 'Р2: сторно 13.11 в дневном списке');
reset role;

-- Р4: историческая закрытость не тронута
select is((select paid from match_fees where match_id = '00000000-0000-0000-0000-000010251001' and player_id = '00000000-0000-0000-0000-000010250d01'), true, 'Р4: флаг paid у импортного взноса сохранён');
select is((select count(*)::int from match_payments where method = 'import'), 2, 'Р4: import-строки матча остались в таблице');
select is((select count(*)::int from tournament_payments where method = 'import'), 1, 'Р4: import-строка турнира осталась в таблице');
select is(mp_paid('00000000-0000-0000-0000-000010251001', '00000000-0000-0000-0000-000010250d02'), 50::numeric, 'Р4: mp_paid считает import (30) и реальный платёж (20)');

-- Р8: права
select as_user('00000000-0000-0000-0000-000010250a02');
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Р8: администратор не Owner: сводка закрыта');
reset role;
select as_user('00000000-0000-0000-0000-000010250a03');
select throws_ok($$select public.cash_report('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Р8: тренеру касса закрыта');
reset role;
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r
            where n.nspname = 'owner_private' and p.proname = 'income_rows' and has_function_privilege(r, p.oid, 'execute')), 0, 'Р8: income_rows закрыта для anon/authenticated/service_role при привилегиях по умолчанию Supabase');
select is(has_function_privilege('anon', 'public.owner_income_summary(date,date)', 'execute'), false, 'Р8: owner_income_summary закрыта для anon');
select is(has_function_privilege('authenticated', 'public.owner_income_summary(date,date)', 'execute'), true, 'Р8: owner_income_summary доступна authenticated (проверка Owner внутри)');
select is(has_function_privilege('anon', 'public.cash_report(date,date,text,uuid,text)', 'execute'), false, 'Р8: cash_report закрыта для anon');

select * from finish();
rollback;
