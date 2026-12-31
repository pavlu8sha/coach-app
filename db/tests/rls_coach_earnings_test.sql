-- pgTAP 0459 (#911): заработок тренера. Условия: docs/acceptance/coach-profile-earnings-notes-911.md, З1–З7. Два вымышленных клуба.
begin;
create extension if not exists pgtap;
select no_plan();
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0459-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
end $$;
create or replace function pg_temp.mon() returns date language sql stable as $$ select date_trunc('month', now() at time zone 'Asia/Tbilisi')::date $$;
create or replace function pg_temp.rev(n int) returns int language sql as $$ select (x ->> 'revision')::int from jsonb_array_elements(public.owner_coach_earnings_list()) x where x ->> 'id' = pg_temp.u(n)::text $$;
create or replace function pg_temp.on_(n int) returns boolean language sql as $$ select (x ->> 'on')::boolean from jsonb_array_elements(public.owner_coach_earnings_list()) x where x ->> 'id' = pg_temp.u(n)::text $$;

insert into clubs (id, name) values (pg_temp.u(1), 'Клуб А457'), (pg_temp.u(2), 'Клуб Б457');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (pg_temp.u(10), 945700, 'Владелец', true, pg_temp.u(1), null), (pg_temp.u(11), 945701, 'Тренер', false, pg_temp.u(1), 'coach'),
  (pg_temp.u(12), 945702, 'Второй', false, pg_temp.u(1), 'coach'), (pg_temp.u(13), 945703, 'Админ', true, pg_temp.u(1), null),
  (pg_temp.u(14), 945704, 'Родитель', false, pg_temp.u(1), 'parent'), (pg_temp.u(15), 945705, 'Ребенок', false, pg_temp.u(1), 'child'),
  (pg_temp.u(16), 945706, 'Чужой владелец', true, pg_temp.u(2), null), (pg_temp.u(17), 945707, 'Чужой тренер', false, pg_temp.u(2), 'coach');
insert into owner_private.grants (user_id, role, club_id, note) values (pg_temp.u(10), 'owner', pg_temp.u(1), 'test'), (pg_temp.u(16), 'owner', pg_temp.u(2), 'test');
insert into groups (id, club_id, name) values (pg_temp.u(21), pg_temp.u(1), 'U10'), (pg_temp.u(22), pg_temp.u(2), 'U10');
insert into coach_groups (user_id, group_id) values (pg_temp.u(11), pg_temp.u(21)), (pg_temp.u(12), pg_temp.u(21)), (pg_temp.u(13), pg_temp.u(21)), (pg_temp.u(15), pg_temp.u(21)), (pg_temp.u(17), pg_temp.u(22));
insert into trainers (id, club_id, user_id, display_name, log_name) values (pg_temp.u(31), pg_temp.u(1), pg_temp.u(11), 'Павел Т', 'Паша'), (pg_temp.u(32), pg_temp.u(1), pg_temp.u(12), 'Дмитрий Т', 'Дима'),
  (pg_temp.u(33), pg_temp.u(1), null, 'Без аккаунта', 'Антон'), (pg_temp.u(34), pg_temp.u(2), pg_temp.u(17), 'Тезка', 'Паша');
insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, source, source_key, work_date, rate_amount, rate_valid_from, voided_at, voided_by, void_reason)
select pg_temp.u(c), staff, (pg_temp.mon() - make_interval(months => back))::date, kind, amount, basis, src, src || basis, case when src is not null then pg_temp.mon() - make_interval(months => back) end,
  case when src is not null then amount end, case when src is not null then date '2026-01-01' end, case when v then now() end, case when v then pg_temp.u(10) end, case when v then 'секрет отмены' end from (values
  (1, 'Паша', 0, 'training', 30, 'Тренировка 01.12.2026, U10-A, Парк; ставка 30 ₾ с 01.01.2026', 'training', false),
  (1, 'паша', 0, 'bonus', 50, 'секрет основания', null, false), (1, 'Паша', 0, 'fixed', 500, 'ошибка', null, true),
  (1, 'Паша', 1, 'fixed', 70, 'прошлый', null, false), (1, 'Дима', 0, 'fixed', 900, 'чужое', null, false), (2, 'Паша', 0, 'fixed', 800, 'чужой клуб', null, false)) x(c, staff, back, kind, amount, basis, src, v);
insert into owner_private.salary_payments (club_id, staff, paid_on, amount, method, period, comment, voided_at, voided_by, void_reason)
select pg_temp.u(c), staff, pg_temp.mon() - back, amount, 'Наличные', null, 'секрет комментария', case when v then now() end, case when v then pg_temp.u(10) end, case when v then 'секрет' end
  from (values (1, 'Паша', 0, 40, false), (1, 'Паша', 0, 400, true), (1, 'Паша', 1, 20, false), (1, 'Дима', 0, 300, false), (2, 'Паша', 0, 200, false)) x(c, staff, back, amount, v);

-- З1: закрыто по умолчанию
select pg_temp.login(11);
select is(coach_earnings(), '{"state": "off"}'::jsonb, 'З1: по умолчанию закрыто, сумм в ответе нет');
select throws_ok($$select owner_coach_earnings_set(pg_temp.u(31), 1, true)$$, '42501', 'forbidden', 'З1: тренер сам себе не открывает');
select throws_ok('select 1 from public.coach_earnings_access', '42501', null, '[public.coach_earnings_access] rls');
select pg_temp.login(13);
select throws_ok($$select owner_coach_earnings_set(pg_temp.u(31), 1, true)$$, '42501', 'forbidden', 'З1: администратор без роли владельца не открывает');
select throws_ok($$select owner_coach_earnings_list()$$, '42501', 'forbidden', 'З1: администратор списка не видит');
select throws_ok($$insert into public.coach_earnings_access (trainer_id, club_id, user_id, staff) values (pg_temp.u(31), pg_temp.u(1), pg_temp.u(13), 'Паша')$$, '42501', null, 'З1: прямой записи нет и у администратора');

-- З2: владелец
select pg_temp.login(10);
select is((select jsonb_agg(jsonb_build_array(x -> 'name', x -> 'staff', x -> 'account', x -> 'on') order by x ->> 'name') from jsonb_array_elements(owner_coach_earnings_list()) x),
  '[["Без аккаунта", "Антон", null, false], ["Дмитрий Т", "Дима", "Второй", false], ["Павел Т", "Паша", "Тренер", false]]'::jsonb, '[public.owner_coach_earnings_list()] direct');
select ok(owner_coach_earnings_list()::text not like '%Тезка%', '[public.owner_coach_earnings_list()] cross-club');
select throws_ok($$select owner_coach_earnings_set(pg_temp.u(34), 1, true)$$, '42501', 'not found', '[public.owner_coach_earnings_set(uuid,integer,boolean)] cross-club');
select throws_ok($$select owner_coach_earnings_set(pg_temp.u(33), pg_temp.rev(33), true)$$, '22023', 'trainer not linked', 'З2: без аккаунта открыть нельзя');
select throws_ok($$select owner_coach_earnings_set(pg_temp.u(31), pg_temp.rev(31) + 1, true)$$, '40001', 'trainer changed', 'З2: карточка изменилась');
select throws_ok($$select owner_coach_earnings_set(pg_temp.u(31), pg_temp.rev(31), null)$$, '22023', 'bad value', 'пустое значение');
select is(owner_coach_earnings_set(pg_temp.u(31), pg_temp.rev(31), true), true, '[public.owner_coach_earnings_set(uuid,integer,boolean)] direct');
select owner_coach_earnings_set(pg_temp.u(31), pg_temp.rev(31), true);
select is(array[pg_temp.on_(31), pg_temp.on_(32)], array[true, false], 'З1: открыто только выбранному');
reset role;
select is((select jsonb_agg(jsonb_build_array(action, after) order by id) from audit_log where entity_id = pg_temp.u(31) and action like 'coach_earnings%'), '[["coach_earnings_open", {"on": true}]]'::jsonb, 'З7: одна запись журнала без сумм, повтор ее не дублирует');

-- З3–З5: содержимое
select pg_temp.login(11);
select is(coach_earnings() - 'day' - 'month' - 'first', jsonb_build_object('state', 'ready', 'accrued', 80.00, 'paid', 40.00,
  'accruals', jsonb_build_array(jsonb_build_object('kind', 'training', 'day', pg_temp.mon(), 'amount', 30.00, 'title', 'U10-A, Парк'), jsonb_build_object('kind', 'bonus', 'day', null, 'amount', 50.00, 'title', null)),
  'payments', jsonb_build_array(jsonb_build_object('day', pg_temp.mon(), 'method', 'Наличные', 'period', null, 'amount', 40.00))), '[public.coach_earnings(date)] direct');
select is((coach_earnings() ->> 'first')::date, (pg_temp.mon() - interval '1 month')::date, 'З6: первый месяц');
select is((select jsonb_build_array(r -> 'accrued', r -> 'paid') from coach_earnings((pg_temp.mon() - 1)) r), '[70.00, 20.00]'::jsonb, 'З6: прошлый месяц, выплата по своей дате');
select ok(coach_earnings()::text not like '%секрет%' and coach_earnings()::text not like '%ставка%', 'З5: основания, комментариев и причин нет');
select throws_ok($$select coach_earnings((pg_temp.mon() + interval '1 month')::date)$$, '22023', 'bad period', 'З6: будущий месяц');
select pg_temp.login(12);
select is(coach_earnings(), '{"state": "off"}'::jsonb, 'З3: другому тренеру по-прежнему закрыто');
select pg_temp.login(17);
select is(coach_earnings(), '{"state": "off"}'::jsonb, '[public.coach_earnings(date)] cross-club');
select pg_temp.login(14);
select throws_ok('select coach_earnings()', '42501', 'forbidden', 'родитель');
select pg_temp.login(15);
select throws_ok('select coach_earnings()', '42501', 'forbidden', 'ребенок с оставшимся назначением');

-- З3: перепривязка карточки и смена имени доступ не переносят
reset role;
update trainers set user_id = null where id = pg_temp.u(31);
update trainers set user_id = pg_temp.u(13) where id = pg_temp.u(31);
select pg_temp.login(13);
select is(coach_earnings(), '{"state": "off"}'::jsonb, 'З3: администратор привязал карточку к себе и сумм не увидел');
reset role;
update trainers set user_id = pg_temp.u(11), log_name = 'Кто-то' where id = pg_temp.u(31);
update trainers set log_name = 'Паша2' where id = pg_temp.u(32);
update trainers set log_name = 'Дима' where id = pg_temp.u(31);
select pg_temp.login(11);
select is(coach_earnings(), '{"state": "off"}'::jsonb, 'З3: карточке дали чужое имя, доступа нет');
select pg_temp.login(10);
select is(pg_temp.on_(31), false, 'З3: владелец видит, что доступ не действует');
reset role;
update trainers set log_name = 'Паша' where id = pg_temp.u(31);
update trainers set status = 'inactive' where id = pg_temp.u(31);
select pg_temp.login(11);
select is(coach_earnings(), '{"state": "off"}'::jsonb, 'карточка в архиве: закрыто');
reset role;
update trainers set status = 'active' where id = pg_temp.u(31);
select pg_temp.login(10);
select is(owner_coach_earnings_set(pg_temp.u(31), pg_temp.rev(31), false), false, 'владелец закрыл');
select pg_temp.login(11);
select is(coach_earnings(), '{"state": "off"}'::jsonb, 'З1: после закрытия сумм нет');
reset role;
select throws_ok($$insert into public.coach_earnings_access (trainer_id, club_id, user_id, staff) values (pg_temp.u(34), pg_temp.u(1), pg_temp.u(11), 'Паша')$$, '23503', null, '[public.coach_earnings_access] constraint');
select is((select count(*)::int from owner_private.salary_accruals where club_id = pg_temp.u(1)), 5, 'З7: начисления не тронуты');
select ok(bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute') and not has_function_privilege('service_role', f, 'execute')), 'права на вызов')
  from unnest(array['public.coach_earnings(date)', 'public.owner_coach_earnings_list()', 'public.owner_coach_earnings_set(uuid,integer,boolean)']) f;
select * from finish();
rollback;
