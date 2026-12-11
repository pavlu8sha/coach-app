-- pgTAP: #269, Поступления: индивидуальные и дополнительные занятия по месяцу занятия (0277). Условия: docs/acceptance/owner-finance-269-income-services-2026-12-11.md (С1–С6).
begin;
create extension if not exists pgtap;
select plan(34);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0277_owner_income_services.sql
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'owner_income_services'
  and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute')
       or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))), 0, 'С1: права: только authenticated, на базе с привилегиями по умолчанию Supabase');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'owner_income_services'
  and not (p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'])), 0, 'С6: SECURITY DEFINER, STABLE, search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'owner_income_services'
  and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'С6: нет динамического SQL и обработчиков exception when');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000277a0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000277a0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000277a0a01', 927741, 'Админ', true, '00000000-0000-0000-0000-0000277a0c01'),
  ('00000000-0000-0000-0000-0000277a0a03', 927743, 'Тренер', false, '00000000-0000-0000-0000-0000277a0c01'),
  ('00000000-0000-0000-0000-0000277a0a05', 927745, 'Гость', false, null),
  ('00000000-0000-0000-0000-0000277a0a06', 927746, 'Владелец А', false, '00000000-0000-0000-0000-0000277a0c01'),
  ('00000000-0000-0000-0000-0000277a0a07', 927747, 'Владелец Б', false, '00000000-0000-0000-0000-0000277a0c02'),
  ('00000000-0000-0000-0000-0000277a0a08', 927748, 'Бывший владелец', false, '00000000-0000-0000-0000-0000277a0c01'),
  ('00000000-0000-0000-0000-0000277a0a09', 927749, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000277a0b01', '00000000-0000-0000-0000-0000277a0a06', 'owner', '00000000-0000-0000-0000-0000277a0c01', 'тест'),
  ('00000000-0000-0000-0000-0000277a0b02', '00000000-0000-0000-0000-0000277a0a07', 'owner', '00000000-0000-0000-0000-0000277a0c02', 'тест'),
  ('00000000-0000-0000-0000-0000277a0b03', '00000000-0000-0000-0000-0000277a0a08', 'owner', '00000000-0000-0000-0000-0000277a0c01', 'тест'),
  ('00000000-0000-0000-0000-0000277a0b04', '00000000-0000-0000-0000-0000277a0a09', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000277a0b03';
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-0000277a0d01', '00000000-0000-0000-0000-0000277a0c01', 'Игрок 1', 'active'),
  ('00000000-0000-0000-0000-0000277a0d02', '00000000-0000-0000-0000-0000277a0c01', 'Игрок 2', 'active'),
  ('00000000-0000-0000-0000-0000277a0d03', '00000000-0000-0000-0000-0000277a0c01', 'Игрок 3', 'active'),
  ('00000000-0000-0000-0000-0000277a0d04', '00000000-0000-0000-0000-0000277a0c01', 'Игрок 4', 'active'),
  ('00000000-0000-0000-0000-0000277a0d06', '00000000-0000-0000-0000-0000277a0c02', 'Игрок Б', 'active');
-- индивидуальные: ноябрь (2 занятия клуба А, 1 клуба Б), декабрь (1)
insert into individual_sessions (id, club_id, external_id, starts_at) values
  ('00000000-0000-0000-0000-0000277a1001', '00000000-0000-0000-0000-0000277a0c01', 'IND-2026-11-05-1000', '2026-11-05 10:00'),
  ('00000000-0000-0000-0000-0000277a1002', '00000000-0000-0000-0000-0000277a0c01', 'IND-2026-11-30-2300', '2026-11-30 23:30'),
  ('00000000-0000-0000-0000-0000277a1003', '00000000-0000-0000-0000-0000277a0c02', 'IND-2026-11-06-1000', '2026-11-06 10:00'),
  ('00000000-0000-0000-0000-0000277a1004', '00000000-0000-0000-0000-0000277a0c01', 'IND-2026-12-01-0000', '2026-12-01 00:00');
insert into individual_bookings (session_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000277a1001', '00000000-0000-0000-0000-0000277a0d01', 50, true),
  ('00000000-0000-0000-0000-0000277a1001', '00000000-0000-0000-0000-0000277a0d02', 50, false),
  ('00000000-0000-0000-0000-0000277a1002', '00000000-0000-0000-0000-0000277a0d03', 50, false),
  ('00000000-0000-0000-0000-0000277a1002', '00000000-0000-0000-0000-0000277a0d04', 0, false),
  ('00000000-0000-0000-0000-0000277a1003', '00000000-0000-0000-0000-0000277a0d06', 999, true),
  ('00000000-0000-0000-0000-0000277a1004', '00000000-0000-0000-0000-0000277a0d01', 50, true);
-- дополнительные: ноябрь (сумма 30), декабрь (сумма 40), клуб Б
insert into extra_sessions (id, club_id, starts_on, amount) values
  ('00000000-0000-0000-0000-0000277a1101', '00000000-0000-0000-0000-0000277a0c01', '2026-11-10', 30),
  ('00000000-0000-0000-0000-0000277a1102', '00000000-0000-0000-0000-0000277a0c01', '2026-12-10', 40),
  ('00000000-0000-0000-0000-0000277a1103', '00000000-0000-0000-0000-0000277a0c02', '2026-11-10', 777);
insert into extra_bookings (session_id, player_id, paid) values
  ('00000000-0000-0000-0000-0000277a1101', '00000000-0000-0000-0000-0000277a0d01', true),
  ('00000000-0000-0000-0000-0000277a1101', '00000000-0000-0000-0000-0000277a0d02', false),
  ('00000000-0000-0000-0000-0000277a1102', '00000000-0000-0000-0000-0000277a0d02', true),
  ('00000000-0000-0000-0000-0000277a1103', '00000000-0000-0000-0000-0000277a0d06', true);
-- платежи: игрок 1 за индивидуальное 5.11 внёс 50 только 2.12 (вне ноября); игрок 2: 20 в ноябре и отмена -5; за декабрьское индивидуальное игрок 1 заплатил 28.11 (в ноябре, за декабрь);
-- доп.: игрок 1 заплатил 30 в ноябре; за декабрьское доп. игрок 2 заплатил 40 в ноябре; клуб Б
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op) values
  ('00000000-0000-0000-0000-0000277a2001', 'individual', '00000000-0000-0000-0000-0000277a1001', '00000000-0000-0000-0000-0000277a0d01', 50, '2026-12-02', 'Перевод', 'payment'),
  ('00000000-0000-0000-0000-0000277a2002', 'individual', '00000000-0000-0000-0000-0000277a1001', '00000000-0000-0000-0000-0000277a0d02', 20, '2026-11-06', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-0000277a2003', 'individual', '00000000-0000-0000-0000-0000277a1004', '00000000-0000-0000-0000-0000277a0d01', 50, '2026-11-28', 'Перевод', 'payment'),
  ('00000000-0000-0000-0000-0000277a2004', 'extra', '00000000-0000-0000-0000-0000277a1101', '00000000-0000-0000-0000-0000277a0d01', 30, '2026-11-10', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-0000277a2005', 'extra', '00000000-0000-0000-0000-0000277a1102', '00000000-0000-0000-0000-0000277a0d02', 40, '2026-11-20', 'Наличные', 'payment'),
  ('00000000-0000-0000-0000-0000277a2006', 'individual', '00000000-0000-0000-0000-0000277a1003', '00000000-0000-0000-0000-0000277a0d06', 999, '2026-11-06', 'Перевод', 'payment'),
  ('00000000-0000-0000-0000-0000277a2007', 'equipment', '00000000-0000-0000-0000-0000277a1001', '00000000-0000-0000-0000-0000277a0d01', 500, '2026-11-06', 'Перевод', 'payment');
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, cancels, op) values
  ('00000000-0000-0000-0000-0000277a2008', 'individual', '00000000-0000-0000-0000-0000277a1001', '00000000-0000-0000-0000-0000277a0d02', -5, '2026-11-07', 'Наличные', '00000000-0000-0000-0000-0000277a2002', 'reversal');
set local session_replication_role = origin;

-- опора фильтра по op: схема не допускает opening_balance для индивидуальных и дополнительных (0188); фильтр в функции стоит всё равно
select set_config('eq.backfill_gate', 'on', true);
select throws_ok($$insert into service_payments (kind, ref_id, player_id, amount, paid_on, op) values ('individual', '00000000-0000-0000-0000-0000277a1001', '00000000-0000-0000-0000-0000277a0d03', 10, '2026-11-09', 'opening_balance')$$, '23514', null, 'С3: схема запрещает opening_balance для индивидуальных');
select throws_ok($$insert into service_payments (kind, ref_id, player_id, amount, paid_on, op) values ('extra', '00000000-0000-0000-0000-0000277a1101', '00000000-0000-0000-0000-0000277a0d02', 10, '2026-11-09', 'opening_balance')$$, '23514', null, 'С3: схема запрещает opening_balance для дополнительных');

-- фильтр по op в самой функции: снимаем ограничение схемы только в этой транзакции и кладём технические строки opening_balance; суммы ниже не должны измениться
alter table service_payments drop constraint service_payments_op_kind_check;
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op) values
  ('00000000-0000-0000-0000-0000277a2101', 'individual', '00000000-0000-0000-0000-0000277a1002', '00000000-0000-0000-0000-0000277a0d03', 50, '2026-11-09', null, 'opening_balance'),
  ('00000000-0000-0000-0000-0000277a2102', 'extra', '00000000-0000-0000-0000-0000277a1101', '00000000-0000-0000-0000-0000277a0d02', 30, '2026-11-09', null, 'opening_balance'),
  ('00000000-0000-0000-0000-0000277a2103', 'individual', '00000000-0000-0000-0000-0000277a1004', '00000000-0000-0000-0000-0000277a0d01', 70, '2026-11-09', null, 'opening_balance');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

select as_user('00000000-0000-0000-0000-0000277a0a06');
create temp table r on commit drop as select public.owner_income_services(date '2026-11-01') j;
grant select on r to authenticated;
select is((select (j -> 'individual' ->> 'count')::int from r), 3, 'С2: индивидуальные ноября: три записи (нулевая сумма и чужой клуб не входят)');
select is((select (j -> 'individual' ->> 'due_sum')::numeric from r), 150::numeric, 'С2: начислено 3 x 50');
select is((select (j -> 'individual' ->> 'paid_sum')::numeric from r), 65::numeric, 'С3: оплачено 50 (внесено в декабре) + 20 - 5 отмена = 65');
select is((select (j -> 'individual' ->> 'paid_count')::int from r), 1, 'С3: оплачено полностью: игрок 1');
select is((select (j -> 'individual' ->> 'partial_count')::int from r), 1, 'С3: частично: игрок 2 (15 из 50)');
select is((select (j -> 'individual' ->> 'unpaid_count')::int from r), 1, 'С3: не оплачено: игрок 3');
select is((select (j -> 'extra' ->> 'count')::int from r), 2, 'С2: доп. занятия ноября: две записи по сумме занятия');
select is((select (j -> 'extra' ->> 'due_sum')::numeric from r), 60::numeric, 'С2: начислено 2 x 30');
select is((select (j -> 'extra' ->> 'paid_sum')::numeric from r), 30::numeric, 'С3: оплачено 30');
select is((select (j -> 'extra' ->> 'paid_count')::int from r), 1, 'С3: доп.: оплачено полностью 1');
select is((select (j -> 'extra' ->> 'partial_count')::int from r), 0, 'С3: доп.: частично 0');
select is((select (j -> 'extra' ->> 'unpaid_count')::int from r), 1, 'С3: доп.: не оплачено 1');
select is((select (j ->> 'paid_in_month_for_other_sum')::numeric from r), 90::numeric, 'С4: в ноябре внесено за занятия других месяцев: 50 (индивидуальное декабря, внесено 28.11) + 40 (доп. декабря)');
select is((select (j ->> 'paid_for_month_outside_sum')::numeric from r), 50::numeric, 'С4: за занятия ноября внесено вне ноября: 50 (2 декабря)');
select is((public.owner_income_services(date '2026-12-01') -> 'individual' ->> 'count'), '1', 'С2: декабрь: одно индивидуальное');
select is((public.owner_income_services(date '2026-12-01') -> 'individual' ->> 'paid_sum')::numeric, 50::numeric, 'С3: декабрьское индивидуальное оплачено в ноябре: деньги по месяцу занятия');
select is((public.owner_income_services(date '2026-12-01') -> 'extra' ->> 'paid_sum')::numeric, 40::numeric, 'С3: декабрьское доп. оплачено в ноябре');
select is((public.owner_income_services(date '2026-10-01') -> 'individual' ->> 'count'), '0', 'С2: октябрь пуст');
select is((select (j -> 'individual' ->> 'due_sum')::numeric from (select public.owner_income_services(date '2026-11-01') j) x), 150::numeric, 'С2: повторный вызов даёт тот же результат (только чтение)');
select throws_ok($$select public.owner_income_services(date '2026-11-15')$$, '22023', 'bad period', 'С1: месяц не первое число');
select throws_ok($$select public.owner_income_services(date '2019-12-01')$$, '22023', 'bad period', 'С1: месяц раньше 2020');
select throws_ok($$select public.owner_income_services(null)$$, '22023', 'bad period', 'С1: месяц обязателен');

select as_user('00000000-0000-0000-0000-0000277a0a07');
select is((select (j -> 'individual' ->> 'due_sum')::numeric from (select public.owner_income_services(date '2026-11-01') j) x), 999::numeric, 'С5: владелец Б видит только свой клуб');
select as_user('00000000-0000-0000-0000-0000277a0a01');
select throws_ok($$select public.owner_income_services(date '2026-11-01')$$, '42501', 'forbidden', 'С1: администратор: отказ');
select as_user('00000000-0000-0000-0000-0000277a0a03');
select throws_ok($$select public.owner_income_services(date '2026-11-01')$$, '42501', 'forbidden', 'С1: тренер: отказ');
select as_user('00000000-0000-0000-0000-0000277a0a05');
select throws_ok($$select public.owner_income_services(date '2026-11-01')$$, '42501', 'forbidden', 'С1: гость: отказ');
select as_user('00000000-0000-0000-0000-0000277a0a08');
select throws_ok($$select public.owner_income_services(date '2026-11-01')$$, '42501', 'forbidden', 'С1: отозванный владелец: отказ');
select as_user('00000000-0000-0000-0000-0000277a0a09');
select throws_ok($$select public.owner_income_services(date '2026-11-01')$$, '42501', 'forbidden', 'С1: super_admin: отказ');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_income_services(date '2026-11-01')$$, '42501', null, 'С1: anon: отказ');
reset role;

select * from finish();
rollback;
