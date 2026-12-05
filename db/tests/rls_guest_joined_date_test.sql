-- pgTAP: дата вступления у гостей и импортных игроков (0255). Условия: docs/GUEST_JOINED_DATE_ACCEPTANCE.md. Фикстуры вымышленные.
begin;
create extension if not exists pgtap;
select plan(13);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 9961, 'Админ', true, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000b1', 9962, 'Родитель', false, null);
insert into groups (id, club_id, name, location) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9-B', 'Чиовани');
-- d001 гость без даты вступления (создан 2026-10-26); d002 гость с датой вступления 2026-12-03; d003 импорт без даты; d004 импорт с датой 2026-11-10; d005 обычный (created_at 2026-11-15)
insert into players (id, club_id, group_id, full_name, status, external_id, created_at, joined_on) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Гость без даты', 'active', 'GUEST-A', '2026-10-26 12:00+04', null),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Гость с датой', 'active', 'GUEST-B', '2026-10-26 12:00+04', '2026-12-03'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Импорт без даты', 'active', 'KS-0003', '2026-10-26 12:00+04', null),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Импорт с датой', 'active', 'KS-0004', '2026-10-26 12:00+04', '2026-11-10'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Обычный', 'active', null, '2026-11-15 12:00+04', null);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b1', 'test', now());
insert into prices (club_id, group_id, kind, amount, valid_from) values ('00000000-0000-0000-0000-00000000c001', null, 'subscription', 165, '2026-09-01');
insert into club_settings (club_id, key, value) values ('00000000-0000-0000-0000-00000000c001', 'parent_debt_enabled', 'true');
-- как создавала кнопка «Создать абонементы на месяц» задним числом: строки за ноябрь у всех
insert into subscriptions (player_id, group_id, month, amount_due)
select p.id, p.group_id, date '2026-11-01', 165 from players p;
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

-- 1. дата добавления
select is(player_added_day('00000000-0000-0000-0000-00000000d001'), null::date, 'гость без даты вступления: даты нет');
select is(player_added_day('00000000-0000-0000-0000-00000000d002'), date '2026-12-03', 'гость с датой: joined_on');
select is(player_added_day('00000000-0000-0000-0000-00000000d003'), null::date, 'импорт без даты: даты нет');
select is(player_added_day('00000000-0000-0000-0000-00000000d004'), date '2026-11-10', 'импорт с датой: joined_on');
select is(player_added_day('00000000-0000-0000-0000-00000000d005'), date '2026-11-15', 'обычный: день created_at, как в 0248/0251');

-- 2. долги за ноябрь: гость с датой 12-03 не должник за ноябрь; гость без даты — как раньше; импорт с датой 11-10 за ноябрь (месяц вступления) должник
select as_user('00000000-0000-0000-0000-0000000000a1');
select is((select string_agg(full_name, ',' order by full_name) from debtors('2026-11-01')), 'Гость без даты,Импорт без даты,Импорт с датой,Обычный', 'должники за ноябрь: гость с датой 03.12 исключён, остальные как раньше');
reset role;
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from parent_debts() where player_id = '00000000-0000-0000-0000-00000000d002' and month = '2026-11-01'), 0, 'родитель не видит ноябрьского долга гостя с датой 03.12');
reset role;
-- платёж за ноябрь показывает месяц даже до вступления
insert into payments (player_id, amount, paid_on, method, for_month) values ('00000000-0000-0000-0000-00000000d002', 100, '2026-11-20', 'Наличные', '2026-11-01');
select as_user('00000000-0000-0000-0000-0000000000a1');
select is((select count(*)::int from debtors('2026-11-01') where player_id = '00000000-0000-0000-0000-00000000d002' and paid = 100), 1, 'месяц с платежом показывается даже до даты вступления гостя');
reset role;

-- 3. создание абонементов за октябрь не создаёт строку гостю с датой 12-03 и импорту с датой 11-10; гость без даты получает как раньше
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select create_subscription_month('2026-10-01')$$, 'создание абонементов за октябрь выполняется');
reset role;
select is((select string_agg(p.full_name, ',' order by p.full_name) from subscriptions s join players p on p.id = s.player_id where s.month = '2026-10-01'), 'Гость без даты,Импорт без даты', 'за октябрь строки только у игроков без даты добавления (гость и импорт без даты)');

-- 4. состав на дату (mark_attendance использует points_player_on_roster)
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d002', date '2026-12-02'), false, 'гость с датой 12-03 не в составе 12-02');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d002', date '2026-12-03'), true, 'гость с датой в составе в день вступления');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d001', date '2026-10-01'), true, 'гость без даты: ограничения нет, как раньше');

select * from finish();
rollback;
