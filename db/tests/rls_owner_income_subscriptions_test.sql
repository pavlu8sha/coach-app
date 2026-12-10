-- pgTAP: #269, Поступления: абонементы за месяц (0264). Условия: docs/acceptance/owner-finance-269-income-subs-2026-12-10.md (А1–А5).
begin;
create extension if not exists pgtap;
select plan(24);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0264_owner_income_subscriptions.sql
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'owner_income_subscriptions'
  and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute')
       or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))), 0, 'А1: права: только authenticated, на базе с привилегиями по умолчанию Supabase');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'owner_income_subscriptions'
  and not (p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'])), 0, 'А5: SECURITY DEFINER, STABLE, search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'owner_income_subscriptions'
  and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'А5: нет динамического SQL и обработчиков exception when');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269a0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269a0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269a0a01', 929841, 'Админ', true, '00000000-0000-0000-0000-0000269a0c01'),
  ('00000000-0000-0000-0000-0000269a0a03', 929843, 'Тренер', false, '00000000-0000-0000-0000-0000269a0c01'),
  ('00000000-0000-0000-0000-0000269a0a04', 929844, 'Родитель', false, '00000000-0000-0000-0000-0000269a0c01'),
  ('00000000-0000-0000-0000-0000269a0a05', 929845, 'Гость', false, null),
  ('00000000-0000-0000-0000-0000269a0a06', 929846, 'Владелец А', false, '00000000-0000-0000-0000-0000269a0c01'),
  ('00000000-0000-0000-0000-0000269a0a07', 929847, 'Владелец Б', false, '00000000-0000-0000-0000-0000269a0c02'),
  ('00000000-0000-0000-0000-0000269a0a08', 929848, 'Бывший владелец', false, '00000000-0000-0000-0000-0000269a0c01'),
  ('00000000-0000-0000-0000-0000269a0a09', 929849, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000269a0b01', '00000000-0000-0000-0000-0000269a0a06', 'owner', '00000000-0000-0000-0000-0000269a0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269a0b02', '00000000-0000-0000-0000-0000269a0a07', 'owner', '00000000-0000-0000-0000-0000269a0c02', 'тест'),
  ('00000000-0000-0000-0000-0000269a0b03', '00000000-0000-0000-0000-0000269a0a08', 'owner', '00000000-0000-0000-0000-0000269a0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269a0b04', '00000000-0000-0000-0000-0000269a0a09', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000269a0b03';
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-0000269a0d01', '00000000-0000-0000-0000-0000269a0c01', 'Игрок 1', 'active'),
  ('00000000-0000-0000-0000-0000269a0d02', '00000000-0000-0000-0000-0000269a0c01', 'Игрок 2', 'active'),
  ('00000000-0000-0000-0000-0000269a0d03', '00000000-0000-0000-0000-0000269a0c01', 'Игрок 3', 'active'),
  ('00000000-0000-0000-0000-0000269a0d04', '00000000-0000-0000-0000-0000269a0c01', 'Игрок 4', 'active'),
  ('00000000-0000-0000-0000-0000269a0d05', '00000000-0000-0000-0000-0000269a0c01', 'Игрок 5 без абонемента', 'active'),
  ('00000000-0000-0000-0000-0000269a0d06', '00000000-0000-0000-0000-0000269a0c02', 'Игрок Б', 'active');
insert into subscriptions (id, player_id, month, amount_due, written_off, closed_kind) values
  ('00000000-0000-0000-0000-0000269a1001', '00000000-0000-0000-0000-0000269a0d01', '2026-11-01', 150, false, null),
  ('00000000-0000-0000-0000-0000269a1002', '00000000-0000-0000-0000-0000269a0d02', '2026-11-01', 150, false, null),
  ('00000000-0000-0000-0000-0000269a1003', '00000000-0000-0000-0000-0000269a0d03', '2026-11-01', 150, false, null),
  ('00000000-0000-0000-0000-0000269a1004', '00000000-0000-0000-0000-0000269a0d04', '2026-11-01', 150, false, 'discount'),
  ('00000000-0000-0000-0000-0000269a1005', '00000000-0000-0000-0000-0000269a0d06', '2026-11-01', 999, false, null),
  ('00000000-0000-0000-0000-0000269a1006', '00000000-0000-0000-0000-0000269a0d01', '2026-10-01', 150, false, null);
-- игрок 1: за ноябрь заплатил 25 октября (за ноябрь) и 24 ноября за декабрь; игрок 2: 100 в ноябре за ноябрь, минус 20 отменой; игрок 5 без абонемента: 40 за ноябрь
insert into payments (id, player_id, amount, paid_on, for_month, method) values
  ('00000000-0000-0000-0000-0000269a2001', '00000000-0000-0000-0000-0000269a0d01', 150, '2026-10-25', '2026-11-01', 'Перевод'),
  ('00000000-0000-0000-0000-0000269a2002', '00000000-0000-0000-0000-0000269a0d01', 150, '2026-11-24', '2026-12-01', 'Перевод'),
  ('00000000-0000-0000-0000-0000269a2003', '00000000-0000-0000-0000-0000269a0d02', 100, '2026-11-05', null, 'Наличные'),
  ('00000000-0000-0000-0000-0000269a2004', '00000000-0000-0000-0000-0000269a0d05', 40, '2026-11-06', null, 'Наличные'),
  ('00000000-0000-0000-0000-0000269a2005', '00000000-0000-0000-0000-0000269a0d06', 999, '2026-11-05', null, 'Перевод'),
  ('00000000-0000-0000-0000-0000269a2006', '00000000-0000-0000-0000-0000269a0d01', 150, '2026-10-05', null, 'Перевод');
insert into payments (id, player_id, amount, paid_on, for_month, method, cancels) values
  ('00000000-0000-0000-0000-0000269a2007', '00000000-0000-0000-0000-0000269a0d02', -20, '2026-11-08', '2026-11-01', 'Наличные', '00000000-0000-0000-0000-0000269a2003');
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

select as_user('00000000-0000-0000-0000-0000269a0a06');
create temp table r on commit drop as select public.owner_income_subscriptions(date '2026-11-01') j;
grant select on r to authenticated;
select is((select (j ->> 'count')::int from r), 3, 'А2: три абонемента без закрытого (чужой клуб не входит)');
select is((select (j ->> 'due_sum')::numeric from r), 450::numeric, 'А2: начислено 450');
select is((select (j ->> 'paid_sum')::numeric from r), 230::numeric, 'А2: оплачено 150 (за ноябрь в октябре) + 100 - 20 отмена = 230');
select is((select (j ->> 'paid_count')::int from r), 1, 'А2: оплачено полностью: игрок 1');
select is((select (j ->> 'partial_count')::int from r), 1, 'А2: частично: игрок 2 (80 из 150)');
select is((select (j ->> 'unpaid_count')::int from r), 1, 'А2: не оплачено: игрок 3');
select is((select (j ->> 'closed_count')::int from r), 1, 'А2: закрыто отдельно: игрок 4');
select is((select (j ->> 'other_paid_sum')::numeric from r), 40::numeric, 'А3: платёж игрока без абонемента за месяц');
select is((select (j ->> 'paid_in_month_for_other_sum')::numeric from r), 150::numeric, 'А3: в ноябре внесено за декабрь 150');
select is((select (j ->> 'paid_for_month_outside_sum')::numeric from r), 150::numeric, 'А3: за ноябрь внесено вне ноября 150 (25 октября)');
select is(public.owner_income_subscriptions(date '2026-10-01') ->> 'count', '1', 'А2: октябрь: один абонемент');
select is((public.owner_income_subscriptions(date '2026-10-01') ->> 'paid_sum')::numeric, 150::numeric, 'А2: октябрь: оплата 5 октября без for_month считается октябрём');
select throws_ok($$select public.owner_income_subscriptions(date '2026-11-15')$$, '22023', 'bad period', 'А1: месяц не первое число');
select throws_ok($$select public.owner_income_subscriptions(date '2019-12-01')$$, '22023', 'bad period', 'А1: месяц раньше 2020');
select throws_ok($$select public.owner_income_subscriptions(null)$$, '22023', 'bad period', 'А1: месяц обязателен');

select as_user('00000000-0000-0000-0000-0000269a0a07');
select is((select (j ->> 'due_sum')::numeric from (select public.owner_income_subscriptions(date '2026-11-01') j) x), 999::numeric, 'А4: владелец Б видит только свой клуб');
select as_user('00000000-0000-0000-0000-0000269a0a01');
select throws_ok($$select public.owner_income_subscriptions(date '2026-11-01')$$, '42501', 'forbidden', 'А1: администратор: отказ');
select as_user('00000000-0000-0000-0000-0000269a0a03');
select throws_ok($$select public.owner_income_subscriptions(date '2026-11-01')$$, '42501', 'forbidden', 'А1: тренер: отказ');
select as_user('00000000-0000-0000-0000-0000269a0a05');
select throws_ok($$select public.owner_income_subscriptions(date '2026-11-01')$$, '42501', 'forbidden', 'А1: гость: отказ');
select as_user('00000000-0000-0000-0000-0000269a0a08');
select throws_ok($$select public.owner_income_subscriptions(date '2026-11-01')$$, '42501', 'forbidden', 'А1: отозванный владелец: отказ');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_income_subscriptions(date '2026-11-01')$$, '42501', null, 'А1: anon: отказ');
reset role;

select * from finish();
rollback;
