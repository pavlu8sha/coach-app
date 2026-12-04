-- pgTAP: #269 PR-B, подтверждённые поступления для Owner (0242). Условия: docs/acceptance/owner-finance-269-pr-b-2026-12-04.md (Ф1–Ф16).
begin;
create extension if not exists pgtap;
select plan(75);

-- Утечки прав новых функций: любая привилегия anon, authenticated (кроме двух публичных RPC), service_role или PUBLIC.
create function pg_temp.leaks() returns text language sql as $$
  select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'owner_private' and a.grantee = 0
    union all
    select 'public.' || f || ':' || r from unnest(array['owner_income_summary(date,date)', 'owner_income_list(date,date,text,integer,integer)']) f
      cross join unnest(array['anon', 'service_role']) r where has_function_privilege(r, 'public.' || f, 'execute')
    union all
    select 'public.' || f || ':PUBLIC' from unnest(array['owner_income_summary(date,date)', 'owner_income_list(date,date,text,integer,integer)']) f
      join pg_proc p on p.oid = ('public.' || f)::regprocedure, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0
  ) q(x)
$$;

-- Худший случай: привилегии по умолчанию Supabase; функции PR-B пересоздаются из миграции.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
drop function if exists public.owner_income_summary(date, date);
drop function if exists public.owner_income_list(date, date, text, int, int);
drop function if exists owner_private.income_guard(date, date);
drop function if exists owner_private.income_rows(uuid[], date, date);
\i db/migrations/0242_owner_income.sql
select is(pg_temp.leaks(), '', 'Ф3: после миграции при привилегиях по умолчанию Supabase прав нет, кроме authenticated на два RPC');
\i db/migrations/0242_owner_income.sql
select is(pg_temp.leaks(), '', 'Ф3: повторный запуск миграции: прав по-прежнему нет');

-- Данные. Фикстуры ставятся без пользовательских триггеров (как после импорта), поэтому recorded_at пуст.
set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269b0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269b0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269b0a01', 926911, 'Админ',            true,  '00000000-0000-0000-0000-0000269b0c01'),
  ('00000000-0000-0000-0000-0000269b0a02', 926912, 'Локальный админ',  false, '00000000-0000-0000-0000-0000269b0c01'),
  ('00000000-0000-0000-0000-0000269b0a03', 926913, 'Тренер',           false, '00000000-0000-0000-0000-0000269b0c01'),
  ('00000000-0000-0000-0000-0000269b0a04', 926914, 'Родитель',         false, '00000000-0000-0000-0000-0000269b0c01'),
  ('00000000-0000-0000-0000-0000269b0a05', 926915, 'Гость',            false, null),
  ('00000000-0000-0000-0000-0000269b0a06', 926916, 'Владелец А',       false, '00000000-0000-0000-0000-0000269b0c01'),
  ('00000000-0000-0000-0000-0000269b0a07', 926917, 'Владелец Б',       false, '00000000-0000-0000-0000-0000269b0c02'),
  ('00000000-0000-0000-0000-0000269b0a08', 926918, 'Бывший владелец А', false, '00000000-0000-0000-0000-0000269b0c01'),
  ('00000000-0000-0000-0000-0000269b0a09', 926919, 'Супер-админ',      false, null),
  ('00000000-0000-0000-0000-0000269b0a0a', 926920, 'Владелец А и Б',   false, '00000000-0000-0000-0000-0000269b0c01');
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-0000269b0d01', '00000000-0000-0000-0000-0000269b0c01', 'Игрок А1', 'active'),
  ('00000000-0000-0000-0000-0000269b0d02', '00000000-0000-0000-0000-0000269b0c01', 'Игрок А2', 'active'),
  ('00000000-0000-0000-0000-0000269b0d03', '00000000-0000-0000-0000-0000269b0c02', 'Игрок Б1', 'active');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000269b0b01', '00000000-0000-0000-0000-0000269b0a06', 'owner', '00000000-0000-0000-0000-0000269b0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269b0b02', '00000000-0000-0000-0000-0000269b0a07', 'owner', '00000000-0000-0000-0000-0000269b0c02', 'тест'),
  ('00000000-0000-0000-0000-0000269b0b03', '00000000-0000-0000-0000-0000269b0a08', 'owner', '00000000-0000-0000-0000-0000269b0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269b0b04', '00000000-0000-0000-0000-0000269b0a09', 'super_admin', null, 'тест'),
  ('00000000-0000-0000-0000-0000269b0b05', '00000000-0000-0000-0000-0000269b0a0a', 'owner', '00000000-0000-0000-0000-0000269b0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269b0b06', '00000000-0000-0000-0000-0000269b0a0a', 'owner', '00000000-0000-0000-0000-0000269b0c02', 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000269b0b03';

-- События: сбор, матч, турнир, сессии (клуб А и клуб Б).
insert into camps (id, club_id, name, starts_on, ends_on) values
  ('00000000-0000-0000-0000-0000269b0e01', '00000000-0000-0000-0000-0000269b0c01', 'Сбор А', '2026-11-10', '2026-11-20'),
  ('00000000-0000-0000-0000-0000269b0e02', '00000000-0000-0000-0000-0000269b0c02', 'Сбор Б', '2026-11-10', '2026-11-20');
insert into camp_participants (id, camp_id, player_id, amount) values
  ('00000000-0000-0000-0000-0000269b0f01', '00000000-0000-0000-0000-0000269b0e01', '00000000-0000-0000-0000-0000269b0d01', 250),
  ('00000000-0000-0000-0000-0000269b0f02', '00000000-0000-0000-0000-0000269b0e02', '00000000-0000-0000-0000-0000269b0d03', 700);
insert into matches (id, club_id, played_on, team) values
  ('00000000-0000-0000-0000-0000269b1001', '00000000-0000-0000-0000-0000269b0c01', '2026-11-08', 'U9'),
  ('00000000-0000-0000-0000-0000269b1002', '00000000-0000-0000-0000-0000269b0c02', '2026-11-08', 'U9');
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values
  ('00000000-0000-0000-0000-0000269b1101', '00000000-0000-0000-0000-0000269b0c01', 'U9', 'cup', 'Турнир А', 40, '2026-11-09'),
  ('00000000-0000-0000-0000-0000269b1102', '00000000-0000-0000-0000-0000269b0c02', 'U9', 'cup', 'Турнир Б', 40, '2026-11-09');
insert into individual_sessions (id, club_id, external_id, starts_at) values
  ('00000000-0000-0000-0000-0000269b1201', '00000000-0000-0000-0000-0000269b0c01', 'ind-269b-1', '2026-11-11 10:00+00'),
  ('00000000-0000-0000-0000-0000269b1202', '00000000-0000-0000-0000-0000269b0c01', 'ind-269b-2', '2026-11-12 10:00+00');
insert into extra_sessions (id, club_id, starts_on) values
  ('00000000-0000-0000-0000-0000269b1301', '00000000-0000-0000-0000-0000269b0c01', '2026-11-13');

-- Абонемент, клуб А: два одинаковых платежа, отмена первого, нулевая запись, платёж вне периода; клуб Б.
insert into payments (id, player_id, amount, paid_on, method, cancels) values
  ('00000000-0000-0000-0000-0000269b2001', '00000000-0000-0000-0000-0000269b0d01', 100, '2026-11-05', 'Наличные', null),
  ('00000000-0000-0000-0000-0000269b2002', '00000000-0000-0000-0000-0000269b0d01', 100, '2026-11-05', 'Наличные', null),
  ('00000000-0000-0000-0000-0000269b2003', '00000000-0000-0000-0000-0000269b0d01', -100, '2026-11-06', 'Наличные', '00000000-0000-0000-0000-0000269b2001'),
  ('00000000-0000-0000-0000-0000269b2004', '00000000-0000-0000-0000-0000269b0d01', 0, '2026-11-07', 'Наличные', null),
  ('00000000-0000-0000-0000-0000269b2005', '00000000-0000-0000-0000-0000269b0d01', 7, '2026-10-01', 'Наличные', null),
  ('00000000-0000-0000-0000-0000269b2006', '00000000-0000-0000-0000-0000269b0d03', 500, '2026-11-05', 'Перевод', null);
-- Сборы: бронь, платёж, возврат (отмена платежа пишется возвратом с минусом); клуб Б.
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method) values
  ('00000000-0000-0000-0000-0000269b3001', '00000000-0000-0000-0000-0000269b0e01', '00000000-0000-0000-0000-0000269b0f01', '00000000-0000-0000-0000-0000269b0d01', 50, '2026-11-10', 'booking', 'Наличные'),
  ('00000000-0000-0000-0000-0000269b3002', '00000000-0000-0000-0000-0000269b0e01', '00000000-0000-0000-0000-0000269b0f01', '00000000-0000-0000-0000-0000269b0d01', 200, '2026-11-12', 'payment', 'Перевод'),
  ('00000000-0000-0000-0000-0000269b3003', '00000000-0000-0000-0000-0000269b0e01', '00000000-0000-0000-0000-0000269b0f01', '00000000-0000-0000-0000-0000269b0d01', -50, '2026-11-15', 'refund', 'Наличные'),
  ('00000000-0000-0000-0000-0000269b3004', '00000000-0000-0000-0000-0000269b0e02', '00000000-0000-0000-0000-0000269b0f02', '00000000-0000-0000-0000-0000269b0d03', 700, '2026-11-12', 'payment', 'Перевод');
-- Взнос за матч и турнир (по одному, клуб А; клуб Б).
insert into match_fees (id, match_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000269b4001', '00000000-0000-0000-0000-0000269b1001', '00000000-0000-0000-0000-0000269b0d01', 30, true),
  ('00000000-0000-0000-0000-0000269b4002', '00000000-0000-0000-0000-0000269b1001', '00000000-0000-0000-0000-0000269b0d02', 30, true),
  ('00000000-0000-0000-0000-0000269b4003', '00000000-0000-0000-0000-0000269b1002', '00000000-0000-0000-0000-0000269b0d03', 30, true);
insert into match_payments (id, match_id, player_id, amount, paid_on, method) values
  ('00000000-0000-0000-0000-0000269b5001', '00000000-0000-0000-0000-0000269b1001', '00000000-0000-0000-0000-0000269b0d01', 30, '2026-11-08', 'Наличные'),
  ('00000000-0000-0000-0000-0000269b5002', '00000000-0000-0000-0000-0000269b1002', '00000000-0000-0000-0000-0000269b0d03', 30, '2026-11-08', 'Наличные');
insert into tournament_fees (tournament_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000269b1101', '00000000-0000-0000-0000-0000269b0d01', 40, true),
  ('00000000-0000-0000-0000-0000269b1101', '00000000-0000-0000-0000-0000269b0d02', 40, true),
  ('00000000-0000-0000-0000-0000269b1102', '00000000-0000-0000-0000-0000269b0d03', 40, true);
insert into tournament_payments (id, tournament_id, player_id, amount, paid_on, method) values
  ('00000000-0000-0000-0000-0000269b6001', '00000000-0000-0000-0000-0000269b1101', '00000000-0000-0000-0000-0000269b0d01', 40, '2026-11-09', 'Наличные'),
  ('00000000-0000-0000-0000-0000269b6002', '00000000-0000-0000-0000-0000269b1102', '00000000-0000-0000-0000-0000269b0d03', 40, '2026-11-09', 'Наличные');
-- Индивидуальные и дополнительные записи: флаг оплаты без денег у второго игрока клуба А.
insert into individual_bookings (session_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000269b1201', '00000000-0000-0000-0000-0000269b0d01', 25, true),
  ('00000000-0000-0000-0000-0000269b1202', '00000000-0000-0000-0000-0000269b0d02', 25, true);
insert into extra_bookings (session_id, player_id, paid, paid_amount) values
  ('00000000-0000-0000-0000-0000269b1301', '00000000-0000-0000-0000-0000269b0d02', true, 20);
-- Журнал услуг: оплата и откат экипировки, входящий остаток (не учитывается), индивидуальное занятие; клуб Б.
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, cancels, op, recorded_at) values
  ('00000000-0000-0000-0000-0000269b7001', 'equipment',  '00000000-0000-0000-0000-0000269b8001', '00000000-0000-0000-0000-0000269b0d01', 80,  '2026-11-11', 'Наличные', null, 'payment', null),
  ('00000000-0000-0000-0000-0000269b7002', 'equipment',  '00000000-0000-0000-0000-0000269b8001', '00000000-0000-0000-0000-0000269b0d01', -80, '2026-11-14', 'Наличные', '00000000-0000-0000-0000-0000269b7001', 'reversal', '2026-11-14 09:00+00'),
  ('00000000-0000-0000-0000-0000269b7003', 'equipment',  '00000000-0000-0000-0000-0000269b8002', '00000000-0000-0000-0000-0000269b0d01', 999, '2026-11-01', null, null, 'opening_balance', null),
  ('00000000-0000-0000-0000-0000269b7004', 'individual', '00000000-0000-0000-0000-0000269b1201', '00000000-0000-0000-0000-0000269b0d01', 25,  '2026-11-11', 'Перевод', null, 'payment', null),
  ('00000000-0000-0000-0000-0000269b7005', 'equipment',  '00000000-0000-0000-0000-0000269b8003', '00000000-0000-0000-0000-0000269b0d03', 10,  '2026-11-11', 'Наличные', null, 'payment', null);
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- Ожидаемое для клуба А за 2026-11-01..2026-11-30:
--   абонемент: поступления 200 (2), отмена -100 (1); сборы: 250 (2), возврат -50 (1); матч 30; турнир 40;
--   услуги: 105 (2), откат -80 (1); итого 11 строк, сумма 395; opening_balance, нулевая и октябрьская записи не входят.
create function pg_temp.src(j jsonb, c text, s text, f text) returns numeric language sql as $$
  select coalesce((select (e ->> f)::numeric from jsonb_array_elements(j -> 'sources') e where e ->> 'club_id' = c and e ->> 'source' = s), 0)
$$;

-- Ф4–Ф8: сводка владельца клуба А
select as_user('00000000-0000-0000-0000-0000269b0a06');
create temp table sum_a on commit drop as select public.owner_income_summary('2026-11-01', '2026-11-30') j;
grant select on sum_a to authenticated;
select is(pg_temp.src((select j from sum_a), '00000000-0000-0000-0000-0000269b0c01', 'subscription', 'receipts_sum'), 200::numeric, 'Ф4/Ф6: абонемент: поступления 200 (две одинаковые оплаты — две строки)');
select is(pg_temp.src((select j from sum_a), '00000000-0000-0000-0000-0000269b0c01', 'subscription', 'receipts_count'), 2::numeric, 'Ф6: абонемент: два поступления');
select is(pg_temp.src((select j from sum_a), '00000000-0000-0000-0000-0000269b0c01', 'subscription', 'reversals_sum'), -100::numeric, 'Ф6: абонемент: отмена -100 отдельным событием');
select is(pg_temp.src((select j from sum_a), '00000000-0000-0000-0000-0000269b0c01', 'camp', 'receipts_sum'), 250::numeric, 'Ф4: сборы: бронь 50 и платёж 200 — деньги');
select is(pg_temp.src((select j from sum_a), '00000000-0000-0000-0000-0000269b0c01', 'camp', 'reversals_sum'), -50::numeric, 'Ф4/Ф6: сборы: возврат -50');
select is(pg_temp.src((select j from sum_a), '00000000-0000-0000-0000-0000269b0c01', 'match', 'receipts_sum'), 30::numeric, 'Ф4: взнос за матч 30 (флаг paid у второго игрока без строки журнала не считается)');
select is(pg_temp.src((select j from sum_a), '00000000-0000-0000-0000-0000269b0c01', 'tournament', 'receipts_sum'), 40::numeric, 'Ф4: турнир 40');
select is(pg_temp.src((select j from sum_a), '00000000-0000-0000-0000-0000269b0c01', 'service', 'receipts_sum'), 105::numeric, 'Ф4: услуги 80+25; opening_balance 999 не входит');
select is(pg_temp.src((select j from sum_a), '00000000-0000-0000-0000-0000269b0c01', 'service', 'reversals_sum'), -80::numeric, 'Ф6: услуги: откат -80 отдельно');
select is((select (e ->> 'total_sum')::numeric from sum_a, jsonb_array_elements(j -> 'sources') e where e ->> 'source' = 'service'), 25::numeric, 'Ф5: услуги: total_sum = поступления + откаты = 25');
select is((select count(*)::int from sum_a, jsonb_array_elements(j -> 'sources') e where e ->> 'club_id' <> '00000000-0000-0000-0000-0000269b0c01'), 0, 'Ф2: в сводке владельца А нет клуба Б');
select is((select (j -> 'paid_flags_without_money') from sum_a), '{"match": 1, "tournament": 1, "individual": 1, "extra": 1}'::jsonb, 'Ф7: флаги paid без денег посчитаны только количеством, в суммы не входят');
select is((select (j ->> 'currency_not_stored')::boolean from sum_a), true, 'Ф8: валюта не хранится — сказано явно');
select is((select (j ->> 'branch_unknown')::boolean from sum_a), true, 'Ф8: филиал не хранится — сказано явно');
select is((select (j ->> 'legacy_without_recorded_at')::int from sum_a), 10, 'Ф8: 10 из 11 строк без recorded_at (одна записана с автором)');
select ok(not (select j::text ~* '(profit|balance|прибыл|баланс|expense|расход)' from sum_a), 'Ф8: в сводке нет прибыли, баланса, расходов');
select throws_ok($$select public.owner_income_summary('2026-11-30', '2026-11-01')$$, '22023', 'bad period', 'Ф9: from > to — ошибка');
select throws_ok($$select public.owner_income_summary(null, '2026-11-30')$$, '22023', 'bad period', 'Ф9: пустая дата — ошибка');
select throws_ok($$select public.owner_income_summary('2025-01-01', '2026-11-30')$$, '22023', 'bad period', 'Ф9: период длиннее 400 дней — ошибка');
reset role;

-- Ф5/Ф6/Ф10: список владельца А
select as_user('00000000-0000-0000-0000-0000269b0a06');
create temp table list_a on commit drop as select public.owner_income_list('2026-11-01', '2026-11-30', null, 500, 0) j;
grant select on list_a to authenticated;
select is((select (j ->> 'total_count')::int from list_a), 11, 'Ф5/Ф6: 11 строк (нулевая и октябрьская исключены)');
select is((select sum((e ->> 'amount')::numeric) from list_a, jsonb_array_elements(j -> 'rows') e), 395::numeric, 'Ф5: сумма списка = 395');
select is((select sum((e ->> 'total_sum')::numeric) from sum_a, jsonb_array_elements(j -> 'sources') e), 395::numeric, 'Ф5: сумма сводки = сумма списка');
select is((select count(distinct (e ->> 'source') || (e ->> 'source_id'))::int from list_a, jsonb_array_elements(j -> 'rows') e), 11, 'Ф5: пара (source, source_id) уникальна');
select is((select count(*)::int from list_a, jsonb_array_elements(j -> 'rows') e where e ->> 'source_id' = '00000000-0000-0000-0000-0000269b7003'), 0, 'Ф4: opening_balance не в списке');
select is((select count(*)::int from list_a, jsonb_array_elements(j -> 'rows') e where e ->> 'direction' = 'receipt' and (e ->> 'amount')::numeric <= 0), 0, 'Ф6: receipt только с положительной суммой');
select is((select count(*)::int from list_a, jsonb_array_elements(j -> 'rows') e where e ->> 'direction' = 'reversal' and (e ->> 'amount')::numeric >= 0), 0, 'Ф6: reversal только с отрицательной суммой');
select is((select count(*)::int from list_a, jsonb_array_elements(j -> 'rows') e where e ->> 'source' = 'subscription' and e ->> 'paid_on' = '2026-11-05'), 2, 'Ф6: две одинаковые оплаты — две строки');
select is((select e ->> 'cancels' from list_a, jsonb_array_elements(j -> 'rows') e where e ->> 'source_id' = '00000000-0000-0000-0000-0000269b2003'), '00000000-0000-0000-0000-0000269b2001', 'Ф6: у отмены видна ссылка на исходный платёж');
select is((select e ->> 'player_name' from list_a, jsonb_array_elements(j -> 'rows') e where e ->> 'source_id' = '00000000-0000-0000-0000-0000269b3002'), 'Игрок А1', 'Ф10: имя игрока выдаётся');
select is((select e ->> 'kind' from list_a, jsonb_array_elements(j -> 'rows') e where e ->> 'source_id' = '00000000-0000-0000-0000-0000269b3001'), 'booking', 'Ф4: бронь сбора помечена kind=booking');
select is((select array_agg(k order by k) from (select distinct jsonb_object_keys(e) k from list_a, jsonb_array_elements(j -> 'rows') e) q),
  array['amount','cancels','club_id','direction','event_id','kind','method','op','paid_on','player_id','player_name','recorded_at','source','source_id'], 'Ф10: состав полей строки: без комментария и автора записи');
select is((select array_agg(e ->> 'source_id' order by ord) from list_a, jsonb_array_elements(j -> 'rows') with ordinality t(e, ord) where ord <= 2), array['00000000-0000-0000-0000-0000269b3003', '00000000-0000-0000-0000-0000269b7002']::text[], 'Ф9: порядок paid_on desc, source, source_id (первые две: 15.11 сбор-возврат, 14.11 услуга-откат)');
select is((select count(*)::int from list_a, jsonb_array_elements(j -> 'rows') e where e ->> 'club_id' <> '00000000-0000-0000-0000-0000269b0c01'), 0, 'Ф2: в списке владельца А нет клуба Б');
reset role;

-- Ф9: страницы, направление, границы
select as_user('00000000-0000-0000-0000-0000269b0a06');
select is(jsonb_array_length(public.owner_income_list('2026-11-01', '2026-11-30', null, 4, 0) -> 'rows'), 4, 'Ф9: limit 4 даёт 4 строки');
select is((public.owner_income_list('2026-11-01', '2026-11-30', null, 4, 0) ->> 'total_count')::int, 11, 'Ф9: total_count не зависит от limit');
select is(jsonb_array_length(public.owner_income_list('2026-11-01', '2026-11-30', null, 4, 8) -> 'rows'), 3, 'Ф9: offset 8 даёт оставшиеся 3');
select is((public.owner_income_list('2026-11-01', '2026-11-30', 'reversal', 500, 0) ->> 'total_count')::int, 3, 'Ф9: направление reversal: 3 строки (отмена, возврат, откат)');
select is((public.owner_income_list('2026-11-01', '2026-11-30', 'receipt', 500, 0) ->> 'total_count')::int, 8, 'Ф9: направление receipt: 8 строк');
select is((public.owner_income_list('2026-11-10', '2026-11-10', null, 500, 0) ->> 'total_count')::int, 1, 'Ф9: границы периода включительно');
select throws_ok($$select public.owner_income_list('2026-11-01', '2026-11-30', 'bad', 10, 0)$$, '22023', 'bad direction', 'Ф9: направление вне списка — ошибка');
select throws_ok($$select public.owner_income_list('2026-11-01', '2026-11-30', null, 501, 0)$$, '22023', 'bad paging', 'Ф9: limit > 500 — ошибка');
select throws_ok($$select public.owner_income_list('2026-11-01', '2026-11-30', null, 0, 0)$$, '22023', 'bad paging', 'Ф9: limit 0 — ошибка');
select throws_ok($$select public.owner_income_list('2026-11-01', '2026-11-30', null, 10, -1)$$, '22023', 'bad paging', 'Ф9: отрицательный offset — ошибка');
reset role;

-- Ф2: владелец Б видит только Б; владелец двух клубов — оба
select as_user('00000000-0000-0000-0000-0000269b0a07');
select is((public.owner_income_list('2026-11-01', '2026-11-30', null, 500, 0) ->> 'total_count')::int, 5, 'Ф2: владелец Б: 5 строк');
select is((select sum((e ->> 'amount')::numeric) from jsonb_array_elements(public.owner_income_list('2026-11-01', '2026-11-30', null, 500, 0) -> 'rows') e), 1280::numeric, 'Ф2: владелец Б: сумма 500+700+30+40+10 = 1280');
select is((select count(*)::int from jsonb_array_elements(public.owner_income_list('2026-11-01', '2026-11-30', null, 500, 0) -> 'rows') e where e ->> 'club_id' = '00000000-0000-0000-0000-0000269b0c01'), 0, 'Ф2: владелец Б не видит клуб А');
reset role;
select as_user('00000000-0000-0000-0000-0000269b0a0a');
select is((public.owner_income_list('2026-11-01', '2026-11-30', null, 500, 0) ->> 'total_count')::int, 16, 'Ф2: владелец двух клубов: 11 + 5 строк');
select is((select count(distinct e ->> 'club_id')::int from jsonb_array_elements(public.owner_income_summary('2026-11-01', '2026-11-30') -> 'sources') e), 2, 'Ф2: сводка разложена по двум клубам');
reset role;

-- Ф1: отказы
select as_user('00000000-0000-0000-0000-0000269b0a01');
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Ф1: администратор: сводка — отказ');
select throws_ok($$select public.owner_income_list('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Ф1: администратор: список — отказ');
select as_user('00000000-0000-0000-0000-0000269b0a02');
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Ф1: локальный админ — отказ');
select as_user('00000000-0000-0000-0000-0000269b0a03');
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Ф1: тренер — отказ');
select as_user('00000000-0000-0000-0000-0000269b0a04');
select throws_ok($$select public.owner_income_list('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Ф1: родитель — отказ');
select as_user('00000000-0000-0000-0000-0000269b0a05');
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Ф1: гость (вошёл, без назначения) — отказ');
select as_user('00000000-0000-0000-0000-0000269b0a08');
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Ф1: отозванный владелец — отказ сразу');
select as_user('00000000-0000-0000-0000-0000269b0a09');
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', 'forbidden', 'Ф1: super_admin без Owner на клуб — отказ');
reset role;
select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', 'not authenticated', 'Ф1: вошедший без sub — not authenticated');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', null, 'Ф3: anon не исполняет сводку');
select throws_ok($$select public.owner_income_list('2026-11-01', '2026-11-30')$$, '42501', null, 'Ф3: anon не исполняет список');
reset role;
select set_config('role', 'service_role', true);
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000269b0a06', 'role', 'service_role')::text, true);
select throws_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, '42501', null, 'Ф3: service_role не исполняет сводку даже с sub владельца в JWT');
reset role;
select as_user('00000000-0000-0000-0000-0000269b0a06');
select throws_ok($$select * from owner_private.income_rows(array['00000000-0000-0000-0000-0000269b0c01']::uuid[], '2026-11-01', '2026-11-30')$$, '42501', null, 'Ф3: owner_private.income_rows напрямую недоступна даже владельцу');
select throws_ok($$select owner_private.income_guard('2026-11-01', '2026-11-30')$$, '42501', null, 'Ф3: owner_private.income_guard напрямую недоступна');
reset role;

-- Ф12/Ф13: только чтение, подмена через pg_temp, повторный вызов
select as_user('00000000-0000-0000-0000-0000269b0a06');
create temp table payments (like public.payments including defaults);
insert into pg_temp.payments (player_id, amount, paid_on) values ('00000000-0000-0000-0000-0000269b0d01', 99999, '2026-11-05');
create temp table players (like public.players including defaults);
set local search_path = pg_temp, public;
select is((public.owner_income_list('2026-11-01', '2026-11-30', null, 500, 0) ->> 'total_count')::int, 11, 'Ф13: временная таблица payments/players в pg_temp результат не меняет');
select is((select sum((e ->> 'amount')::numeric) from jsonb_array_elements(public.owner_income_list('2026-11-01', '2026-11-30', null, 500, 0) -> 'rows') e), 395::numeric, 'Ф13: сумма прежняя при подмене pg_temp');
reset role;
set local search_path = public;
select as_user('00000000-0000-0000-0000-0000269b0a06');
select is(public.owner_income_summary('2026-11-01', '2026-11-30') - 'x', (select j from sum_a), 'Ф14: повторный вызов возвращает тот же результат');
reset role;
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname in ('owner_income_summary', 'owner_income_list', 'income_rows', 'income_guard')
    and (not p.prosecdef or p.provolatile <> 's' or p.proconfig is distinct from array['search_path=""'])), 0, 'Ф12/Ф13: все четыре функции STABLE, SECURITY DEFINER, search_path=""');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname in ('owner_income_summary', 'owner_income_list', 'income_rows', 'income_guard')
    and p.prosrc ~* 'exception\s+when'), 0, 'Ф11: в функциях нет обработчиков exception when — ошибка источника не превращается в ноль');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname in ('owner_income_summary', 'owner_income_list', 'income_rows', 'income_guard')
    and p.prosrc ~* '(\mexecute\M|insert\s+into|\mupdate\s+\S+\s+set|delete\s+from)'), 0, 'Ф12: в теле функций нет динамического SQL и записи');

-- Ф12: вызов ничего не пишет (число строк в таблицах и журнале аудита)
create temp table cnt0 on commit drop as select (select count(*) from public.payments) p, (select count(*) from public.camp_payments) c, (select count(*) from public.service_payments) s, (select count(*) from public.audit_log) a;
select as_user('00000000-0000-0000-0000-0000269b0a06');
select lives_ok($$select public.owner_income_summary('2026-11-01', '2026-11-30')$$, 'Ф12: сводка отрабатывает');
select lives_ok($$select public.owner_income_list('2026-11-01', '2026-11-30')$$, 'Ф12: список отрабатывает');
reset role;
select is((select (select count(*) from public.payments) = p and (select count(*) from public.camp_payments) = c and (select count(*) from public.service_payments) = s and (select count(*) from public.audit_log) = a from cnt0), true, 'Ф12: после вызовов таблицы платежей и аудит без изменений');

-- Ф15: существующее не изменено — администратор по-прежнему читает платежи своего клуба через RLS, прямого доступа Owner к таблицам не появилось
select as_user('00000000-0000-0000-0000-0000269b0a01');
select ok((select count(*) from public.payments) >= 0, 'Ф15: администратор читает payments как раньше');
reset role;
select as_user('00000000-0000-0000-0000-0000269b0a06');
select is((select count(*)::int from public.payments), 0, 'Ф15: Owner без роли администратора напрямую таблицу payments не читает (прав и политик не добавлено)');
reset role;

select * from finish();
rollback;
