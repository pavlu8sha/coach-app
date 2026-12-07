-- pgTAP: #269 шаг 2, этап 2б-1, ставки оплаты Owner (0258). Условия: docs/acceptance/owner-finance-269-salary-rates-2026-12-05.md (Б1–Б7).
begin;
create extension if not exists pgtap;
select plan(54);

create function pg_temp.leaks() returns text language sql as $$
  select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and p.proname like 'pay\_rate%' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'owner_private' and p.proname like 'pay\_rate%' and a.grantee = 0
    union all
    select 'table:' || c.relname || ':' || r || ':' || pr from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr
      where n.nspname = 'owner_private' and c.relname = 'pay_rates' and has_table_privilege(r, c.oid, pr)
    union all
    select 'public.' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'service_role']) r
      where n.nspname = 'public' and p.proname like 'owner\_pay\_rate%' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'public.' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'public' and p.proname like 'owner\_pay\_rate%' and a.grantee = 0
    union all
    select 'public.' || p.proname || ':noauth' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'owner\_pay\_rate%' and not has_function_privilege('authenticated', p.oid, 'execute')
  ) q(x)
$$;

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0258_pay_rates.sql
select is(pg_temp.leaks(), '', 'Б1: при привилегиях по умолчанию Supabase прав нет, кроме authenticated на RPC');
\i db/migrations/0258_pay_rates.sql
select is(pg_temp.leaks(), '', 'Б1: повторный запуск миграции: прав по-прежнему нет');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and (p.proname like 'owner\_pay\_rate%' or p.proname like 'pay\_rate%') and not (p.prosecdef and p.proconfig = array['search_path=""'])), 0, 'Б7: все функции ставок SECURITY DEFINER с search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and (p.proname like 'owner\_pay\_rate%' or p.proname like 'pay\_rate%') and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'Б7: нет динамического SQL и обработчиков exception when');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269e0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269e0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269e0a01', 927841, 'Админ',   true,  '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a03', 927843, 'Тренер',  false, '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a04', 927844, 'Родитель', false, '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a05', 927845, 'Гость',   false, null),
  ('00000000-0000-0000-0000-0000269e0a06', 927846, 'Владелец А', false, '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a07', 927847, 'Владелец Б', false, '00000000-0000-0000-0000-0000269e0c02'),
  ('00000000-0000-0000-0000-0000269e0a08', 927848, 'Бывший владелец', false, '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a09', 927849, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000269e0b01', '00000000-0000-0000-0000-0000269e0a06', 'owner', '00000000-0000-0000-0000-0000269e0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269e0b02', '00000000-0000-0000-0000-0000269e0a07', 'owner', '00000000-0000-0000-0000-0000269e0c02', 'тест'),
  ('00000000-0000-0000-0000-0000269e0b03', '00000000-0000-0000-0000-0000269e0a08', 'owner', '00000000-0000-0000-0000-0000269e0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269e0b04', '00000000-0000-0000-0000-0000269e0a09', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000269e0b03';
insert into training_log (club_id, external_id, held_on, coach, group_label, kind) values
  ('00000000-0000-0000-0000-0000269e0c01', 'r1', '2026-11-03', 'Иванов Иван', 'U10', 'Групповая'),
  ('00000000-0000-0000-0000-0000269e0c02', 'r2', '2026-11-03', 'Чужой Тренер', 'U10', 'Групповая');
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- владелец Б: своя ставка (изоляция)
select as_user('00000000-0000-0000-0000-0000269e0a07');
create temp table br on commit drop as select public.owner_pay_rate_add('Чужой Тренер', 'training', 99, date '2026-09-01') j;
grant select on br to authenticated;

select as_user('00000000-0000-0000-0000-0000269e0a06');
-- Б2: добавление; имя приводится к известному написанию
create temp table r1 on commit drop as select public.owner_pay_rate_add('  иванов   ИВАН ', 'training', 20, date '2026-09-01') j;
create temp table r2 on commit drop as select public.owner_pay_rate_add('Иванов Иван', 'training', 25, date '2026-11-01') j;
create temp table r3 on commit drop as select public.owner_pay_rate_add('Иванов Иван', 'match', 40, date '2026-09-01') j;
create temp table r4 on commit drop as select public.owner_pay_rate_add('Иванов Иван', 'training', 30.5, ((now() at time zone 'Asia/Tbilisi')::date + 30)) j;
grant select on r1, r2, r3, r4 to authenticated;
select is((select j ->> 'staff' from r1), 'Иванов Иван', 'Б2: имя приведено к известному написанию');
select is((select (j ->> 'amount')::numeric from r4), 30.5::numeric, 'Б2: сумма с копейками');
select throws_ok($$select public.owner_pay_rate_add('   ', 'training', 1, date '2026-11-01')$$, '22023', 'bad staff', 'Б2: пустое имя');
select throws_ok($$select public.owner_pay_rate_add(repeat('я', 81), 'training', 1, date '2026-11-01')$$, '22023', 'bad staff', 'Б2: имя длиннее 80');
select throws_ok($$select public.owner_pay_rate_add('Иванов Иван', 'bonus', 1, date '2026-11-01')$$, '22023', 'bad kind', 'Б2: вид вне списка');
select throws_ok($$select public.owner_pay_rate_add('Иванов Иван', null, 1, date '2026-11-01')$$, '22023', 'bad kind', 'Б2: вид обязателен');
select throws_ok($$select public.owner_pay_rate_add('Иванов Иван', 'training', 0, date '2026-12-01')$$, '22023', 'bad amount', 'Б2: сумма ноль');
select throws_ok($$select public.owner_pay_rate_add('Иванов Иван', 'training', -5, date '2026-12-01')$$, '22023', 'bad amount', 'Б2: сумма отрицательная');
select throws_ok($$select public.owner_pay_rate_add('Иванов Иван', 'training', 100001, date '2026-12-01')$$, '22023', 'bad amount', 'Б2: сумма больше предела');
select throws_ok($$select public.owner_pay_rate_add('Иванов Иван', 'training', null, date '2026-12-01')$$, '22023', 'bad amount', 'Б2: сумма обязательна');
select throws_ok($$select public.owner_pay_rate_add('Иванов Иван', 'training', 1, date '2019-12-31')$$, '22023', 'bad date', 'Б2: дата раньше 2020');
select throws_ok($$select public.owner_pay_rate_add('Иванов Иван', 'training', 1, ((now() at time zone 'Asia/Tbilisi')::date + 400))$$, '22023', 'bad date', 'Б2: дата дальше чем через 366 дней');
select throws_ok($$select public.owner_pay_rate_add('Иванов Иван', 'training', 1, null)$$, '22023', 'bad date', 'Б2: дата обязательна');
select throws_ok($$select public.owner_pay_rate_add('иванов иван', 'training', 26, date '2026-11-01')$$, '22023', 'duplicate', 'Б2: та же дата начала у действующей версии');
select lives_ok($$select public.owner_pay_rate_add('Иванов Иван', 'match', 41, date '2026-11-01')$$, 'Б2: тот же день, но другой вид разрешён');

-- Б3: ставка на дату работы (внутренняя функция, вызывается без роли)
reset role;
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c01', 'Иванов Иван', 'training', date '2026-10-31'), 20::numeric, 'Б3: до новой версии действует прежняя');
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c01', 'Иванов Иван', 'training', date '2026-11-01'), 25::numeric, 'Б3: в день начала действует новая');
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c01', 'Иванов Иван', 'training', date '2026-12-05'), 25::numeric, 'Б3: позже действует наибольшая не позже даты');
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c01', 'Иванов Иван', 'training', date '2026-08-31'), null, 'Б3: до первой версии ставки нет');
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c01', 'Иванов Иван', 'training', ((now() at time zone 'Asia/Tbilisi')::date + 10)), 25::numeric, 'Б3: версия с будущей датой начала не применяется раньше времени');
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c01', 'Иванов Иван', 'training', ((now() at time zone 'Asia/Tbilisi')::date + 30)), 30.5::numeric, 'Б3: в день начала будущей версии она действует');
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c01', 'Иванов Иван', 'match', date '2026-10-31'), 40::numeric, 'Б3: ставка на матч отдельная');
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c01', 'Петров Пётр', 'training', date '2026-11-01'), null, 'Б3: у другого сотрудника ставки нет');
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c02', 'Иванов Иван', 'training', date '2026-11-01'), null, 'Б3: чужой клуб ставку не видит');

-- Б5: список
select as_user('00000000-0000-0000-0000-0000269e0a06');
select is((select jsonb_array_length(public.owner_pay_rates())), 5, 'Б5: пять версий владельца А');
select is((select jsonb_agg(r ->> 'kind' || ':' || (r ->> 'valid_from') order by ord) from jsonb_array_elements(public.owner_pay_rates()) with ordinality t(r, ord) where r ->> 'kind' = 'training' and r ->> 'valid_from' < '2026-12'),
  '["training:2026-11-01", "training:2026-09-01"]'::jsonb, 'Б5: порядок: дата начала по убыванию');
select is((select (r ->> 'current')::boolean from jsonb_array_elements(public.owner_pay_rates()) r where r ->> 'kind' = 'training' and r ->> 'valid_from' = '2026-11-01'), true, 'Б5: действующая сегодня помечена');
select is((select (r ->> 'current')::boolean from jsonb_array_elements(public.owner_pay_rates()) r where r ->> 'kind' = 'training' and r ->> 'valid_from' = '2026-09-01'), false, 'Б5: прежняя версия не помечена');
select is((select (r ->> 'current')::boolean from jsonb_array_elements(public.owner_pay_rates()) r where r ->> 'amount' = '30.50'), false, 'Б5: будущая версия не помечена');

-- Б4: отмена
select throws_ok(format($$select public.owner_pay_rate_void(%L, '   ')$$, (select j ->> 'id' from r2)), '22023', 'bad reason', 'Б4: причина обязательна');
create temp table v1 on commit drop as select public.owner_pay_rate_void((select (j ->> 'id')::uuid from r2), 'Ошибка в сумме') j;
grant select on v1 to authenticated;
select is((select (j ->> 'voided')::boolean from v1), true, 'Б4: версия отменена');
select throws_ok(format($$select public.owner_pay_rate_void(%L, 'ещё раз')$$, (select j ->> 'id' from r2)), '22023', 'already voided', 'Б4: повторная отмена');
select throws_ok(format($$select public.owner_pay_rate_void(%L, 'чужое')$$, (select j ->> 'id' from br)), '22023', 'not found', 'Б4/Б1: чужую ставку отменить нельзя');
select is((select (r ->> 'current')::boolean from jsonb_array_elements(public.owner_pay_rates()) r where r ->> 'kind' = 'training' and r ->> 'valid_from' = '2026-09-01'), true, 'Б4: после отмены действует прежняя версия');
select is((select r ->> 'void_reason' from jsonb_array_elements(public.owner_pay_rates()) r where (r ->> 'voided')::boolean), 'Ошибка в сумме', 'Б5: отменённая версия с причиной в списке');
reset role;
select is(owner_private.pay_rate_on('00000000-0000-0000-0000-0000269e0c01', 'Иванов Иван', 'training', date '2026-11-15'), 20::numeric, 'Б4/Б3: после отмены на дату берётся прежняя ставка');
select as_user('00000000-0000-0000-0000-0000269e0a06');
select lives_ok($$select public.owner_pay_rate_add('Иванов Иван', 'training', 26, date '2026-11-01')$$, 'Б4: после отмены ту же дату можно задать заново');
reset role;

-- Б6: аудит
select is((select count(*)::int from public.audit_log where entity = 'pay_rate' and action = 'owner_pay_rate.add'), 7, 'Б6: добавления в audit_log (5 + 1 + 1 владельца Б)');
select is((select count(*)::int from public.audit_log where entity = 'pay_rate' and action = 'owner_pay_rate.void'), 1, 'Б6: отмена в audit_log');
select is((select after ->> 'void_reason' from public.audit_log where entity = 'pay_rate' and action = 'owner_pay_rate.void'), 'Ошибка в сумме', 'Б6: причина отмены в журнале');

-- Б1: изоляция и отказы
select as_user('00000000-0000-0000-0000-0000269e0a07');
select is((select jsonb_array_length(public.owner_pay_rates())), 1, 'Б1: владелец Б видит только свою ставку');
reset role;
select as_user('00000000-0000-0000-0000-0000269e0a01');
select throws_ok($$select public.owner_pay_rates()$$, '42501', 'forbidden', 'Б1: администратор ставок не видит');
select throws_ok($$select * from owner_private.pay_rates$$, '42501', null, 'Б1: прямой select от authenticated отклонён');
select throws_ok($$insert into owner_private.pay_rates (club_id, staff, kind, amount, valid_from) values ('00000000-0000-0000-0000-0000269e0c01', 'х', 'training', 1, current_date)$$, '42501', null, 'Б1: прямая запись в таблицу отклонена');
select as_user('00000000-0000-0000-0000-0000269e0a03');
select throws_ok($$select public.owner_pay_rate_add('х', 'training', 1, date '2026-11-01')$$, '42501', 'forbidden', 'Б1: тренер: отказ');
select as_user('00000000-0000-0000-0000-0000269e0a04');
select throws_ok($$select public.owner_pay_rates()$$, '42501', 'forbidden', 'Б1: родитель: отказ');
select as_user('00000000-0000-0000-0000-0000269e0a05');
select throws_ok($$select public.owner_pay_rates()$$, '42501', 'forbidden', 'Б1: гость: отказ');
select as_user('00000000-0000-0000-0000-0000269e0a08');
select throws_ok($$select public.owner_pay_rates()$$, '42501', 'forbidden', 'Б1: отозванный владелец: отказ');
select as_user('00000000-0000-0000-0000-0000269e0a09');
select throws_ok($$select public.owner_pay_rate_void(null, 'х')$$, '42501', 'forbidden', 'Б1: super_admin без клуба: отказ');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_pay_rates()$$, '42501', null, 'Б1: anon: отказ');
reset role;

select * from finish();
rollback;
