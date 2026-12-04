-- pgTAP: новый игрок не считается до даты добавления (миграция 0248). Условия: docs/PLAYER_ADDED_DATE_ACCEPTANCE.md. Фикстуры вымышленные.
-- Все даты фиксированы и в прошлом (сентябрь–ноябрь 2026), тест не зависит от сегодняшнего числа.
begin;
create extension if not exists pgtap;
select plan(24);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 9951, 'Админ', true, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000b1', 9952, 'Родитель', false, null),
  ('00000000-0000-0000-0000-0000000000c1', 9953, 'Тренер', false, null);
insert into groups (id, club_id, name, location) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9-B', 'Чиовани');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
-- d001 новый (создан в приложении 2026-11-15, external_id нет); d002 из импорта (external_id есть, created_at тоже 2026-11-15); d003 новый, но с платежом за сентябрь
insert into players (id, club_id, group_id, full_name, status, external_id, created_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Новый', 'active', null, '2026-11-15 10:00+04'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Импорт', 'active', 'KS-0001', '2026-11-15 10:00+04'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Новый с платежом', 'active', null, '2026-11-15 10:00+04');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'test', now()),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000000b1', 'test', now());
insert into prices (club_id, group_id, kind, amount, valid_from) values ('00000000-0000-0000-0000-00000000c001', null, 'subscription', 165, '2026-09-01');
insert into club_settings (club_id, key, value) values ('00000000-0000-0000-0000-00000000c001', 'parent_debt_enabled', 'true');
-- ложные строки, как создавала кнопка «Создать абонементы на месяц» задним числом: у нового за сентябрь–ноябрь, у нового с платежом за сентябрь
insert into subscriptions (player_id, group_id, month, amount_due) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000e1', '2026-09-01', 165),
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000e1', '2026-10-01', 165),
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000e1', '2026-11-01', 165),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000e1', '2026-10-01', 165),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000000e1', '2026-09-01', 165);
insert into payments (player_id, amount, paid_on, method, for_month) values
  ('00000000-0000-0000-0000-00000000d003', 100, '2026-09-20', 'Наличные', '2026-09-01');
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

-- У2: «Должники» за месяц до добавления
select as_user('00000000-0000-0000-0000-0000000000a1');
select is((select count(*)::int from debtors('2026-10-01') where player_id = '00000000-0000-0000-0000-00000000d001'), 0, 'У2: новый не должник за октябрь (до добавления)');
select is((select count(*)::int from debtors('2026-11-01') where player_id = '00000000-0000-0000-0000-00000000d001' and debt = 165), 1, 'У2: за месяц добавления долг как раньше');
select is((select count(*)::int from debtors('2026-10-01') where player_id = '00000000-0000-0000-0000-00000000d002' and debt = 165), 1, 'У2: игрок из импорта по-прежнему должник за октябрь');
select is((select count(*)::int from debtors('2026-09-01') where player_id = '00000000-0000-0000-0000-00000000d003' and paid = 100 and debt = 65), 1, 'У2: месяц с платежом показывается даже до добавления');
reset role;

-- У2: кабинет родителя
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from parent_debts() where player_id = '00000000-0000-0000-0000-00000000d001' and month < '2026-11-01'), 0, 'У2: родитель не видит долгов за месяцы до добавления');
select is((select count(*)::int from parent_debts() where player_id = '00000000-0000-0000-0000-00000000d001' and month = '2026-11-01' and debt = 165), 1, 'У2: за месяц добавления долг виден');
select is((select count(*)::int from parent_debts() where player_id = '00000000-0000-0000-0000-00000000d003' and month = '2026-09-01' and paid = 100), 1, 'У2: месяц с платежом виден родителю');
reset role;

-- У3: миграция ничего не удалила
select is((select count(*)::int from subscriptions where player_id = '00000000-0000-0000-0000-00000000d001'), 3, 'У3: строки абонементов на месте');
select is((select count(*)::int from payments where player_id = '00000000-0000-0000-0000-00000000d003'), 1, 'У3: платёж на месте');

-- У1: создание абонементов за месяц до добавления не создаёт строку новому игроку
delete from subscriptions where month in ('2026-09-01', '2026-10-01', '2026-11-01') and player_id in ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000d003');
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select create_subscription_month('2026-10-01')$$, 'У1: «Создать абонементы на месяц» за октябрь выполняется');
reset role;
select is((select count(*)::int from subscriptions where month = '2026-10-01' and player_id = '00000000-0000-0000-0000-00000000d001'), 0, 'У1: новому игроку нет строки за октябрь');
select is((select count(*)::int from subscriptions where month = '2026-10-01' and player_id = '00000000-0000-0000-0000-00000000d002'), 1, 'У1: игроку из импорта строка создана');
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select create_subscription_month('2026-11-01')$$, 'У1: за ноябрь выполняется');
reset role;
select is((select count(*)::int from subscriptions where month = '2026-11-01' and player_id = '00000000-0000-0000-0000-00000000d001'), 1, 'У1: за месяц добавления строка создана');
select is((select subscription_month_auto(date '2026-09-01')), 1, 'У1: subscription_month_auto за сентябрь: только игрок из импорта');

-- У5/У6: «Отметки»: состав на дату занятия
insert into rules (club_id, code, points, explanation, active_from) values ('00000000-0000-0000-0000-00000000c001', 'attendance_present', 1, 'Тренировка', date '2026-01-01');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d001', date '2026-11-14'), false, 'У6: новый не в составе за день до добавления');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d001', date '2026-11-15'), true, 'У6: в составе в день добавления (по Тбилиси)');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d001', date '2026-11-20'), true, 'У6: в составе после добавления');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d002', date '2026-10-01'), true, 'У6: игрок из импорта в составе и до created_at');
-- паузы и журнал работают как раньше после даты добавления
insert into player_status_log (player_id, status, on_date) values ('00000000-0000-0000-0000-00000000d001', 'paused', '2026-11-25');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d001', date '2026-11-26'), false, 'У6: пауза после добавления исключает как раньше');

-- У6: права на служебные функции
select is((select count(*)::int from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid in (to_regprocedure('public.player_added_day(uuid)'), to_regprocedure('public.player_added_month(uuid)')) and has_function_privilege(r, p.oid, 'execute')), 0, 'У6: служебные player_added_* закрыты для anon, authenticated, service_role');
select is((select count(*)::int from pg_proc p where p.oid = to_regprocedure('public.points_player_on_roster(uuid,date)') and has_function_privilege('authenticated', p.oid, 'execute')), 0, 'У6: points_player_on_roster по-прежнему закрыта');

-- Страж регрессии (урок 2026-12-04): последние определения функций обязаны учитывать дату добавления. Если более поздняя миграция пересоздаст функцию со старым телом, тест красный.
select is((select count(*)::int from pg_proc p where p.oid in (to_regprocedure('public.debtors(date)'), to_regprocedure('public.parent_debts()'), to_regprocedure('public.create_subscription_month(date)'), to_regprocedure('public.subscription_month_auto(date)'), to_regprocedure('public.points_player_on_roster(uuid,date)')) and position('player_added' in p.prosrc) > 0), 5, 'Страж: все пять функций учитывают дату добавления игрока (player_added_*)');
select is((select count(*)::int from pg_proc p where p.oid in (to_regprocedure('public.debtors(date)'), to_regprocedure('public.parent_debts()')) and position('debt_month_limit' in p.prosrc) > 0), 2, 'Страж: debtors и parent_debts сохранили предел следующего месяца (0230)');

select * from finish();
rollback;
