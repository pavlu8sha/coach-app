-- #1025 PR-2: only synthetic historical and journal fixtures; unchanged debt and scope.
begin;
create extension if not exists pgtap;
select plan(17);
set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-000010250c01', 'Клуб 1025');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-000010250a01', 102501, 'Владелец', false, '00000000-0000-0000-0000-000010250c01'),
  ('00000000-0000-0000-0000-000010250a02', 102502, 'Админ',    true,  '00000000-0000-0000-0000-000010250c01'),
  ('00000000-0000-0000-0000-000010250a03', 102503, 'Тренер',   false, '00000000-0000-0000-0000-000010250c01');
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


insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-000010250c01', 'parent_debt_enabled', 'true', '');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at)
select p.id, '00000000-0000-0000-0000-000010250a01', 'fixture', now() from players p
where p.id in ('00000000-0000-0000-0000-000010250d01','00000000-0000-0000-0000-000010250d02','00000000-0000-0000-0000-000010250d03','00000000-0000-0000-0000-000010250d05');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at)
values ('00000000-0000-0000-0000-000010250d04', '00000000-0000-0000-0000-000010250a03', 'fixture', now());
insert into tournament_payments (tournament_id, player_id, amount, paid_on, cancels)
values ('00000000-0000-0000-0000-000010251101', '00000000-0000-0000-0000-000010250d01', -40, '2026-11-14', '00000000-0000-0000-0000-000010256001');

select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub','00000000-0000-0000-0000-000010250a01','role','authenticated')::text,true);
create temp table d0305 as select * from parent_dues_with_payment_status();

select set_eq(
  $$select player_id, kind, title, on_date, due, paid, debt from d0305$$,
  $$select player_id, kind, title, on_date, due, paid, debt from parent_dues()$$,
  'первые семь колонок, наличие строк и расчёт задолженности совпадают с действующим RPC'
);
select is((select array[paid,debt,confirmed_paid,historical_paid] from d0305 where kind='match' and right(player_id::text, 2)='01'),
 array[30,0,0,30]::numeric[], 'import закрывает старое обязательство, но не подтверждает деньги');
select is((select array[paid,debt,confirmed_paid,historical_paid] from d0305 where kind='match' and right(player_id::text, 2)='02'),
 array[50,0,20,30]::numeric[], 'смешанный взнос: отдельные реальные 20 и исторические 30 без изменения закрытости');
select is((select array[paid,debt,confirmed_paid,historical_paid] from d0305 where kind='match' and right(player_id::text, 2)='03'),
 array[30,0,0,30]::numeric[], 'сохранённый флаг матча без журнала исторический');
select is((select array[paid,debt,confirmed_paid,historical_paid] from d0305 where kind='event' and right(player_id::text, 2)='01'),
 array[0,40,0,0]::numeric[], 'сторно исходного import закрывает историческую запись, не формируя денежный расход');
select is((select array[confirmed_paid,historical_paid] from d0305 where kind='event' and right(player_id::text, 2)='02'),
 array[40,0]::numeric[], 'реальный взнос турнира подтверждён');
select is((select array[confirmed_paid,historical_paid] from d0305 where kind='event' and right(player_id::text, 2)='03'),
 array[0,40]::numeric[], 'старый флаг турнира исторический');
select is((select array[confirmed_paid,historical_paid] from d0305 where kind='ind' and right(player_id::text, 2)='01'),
 array[0,25]::numeric[], 'индивидуальный взнос без журнала исторический');
select is((select array[confirmed_paid,historical_paid] from d0305 where kind='ind' and right(player_id::text, 2)='03'),
 array[0,0]::numeric[], 'реальная оплата и сторно не превращаются в исторические деньги');
select is((select array[confirmed_paid,historical_paid] from d0305 where kind='extra' and right(player_id::text, 2)='01'),
 array[0,20]::numeric[], 'дополнительное занятие без журнала историческое');
select is((select array[confirmed_paid,historical_paid] from d0305 where kind='extra' and right(player_id::text, 2)='02'),
 array[15,0]::numeric[], 'реальный частичный взнос виден');
select is((select array[confirmed_paid,historical_paid] from d0305 where kind='visit' and right(player_id::text, 2)='02'),
 array[0,0]::numeric[], 'бесплатное закрытие не создаёт исторической суммы');
select is((select array[confirmed_paid,historical_paid] from d0305 where kind='own_visit' and right(player_id::text, 2)='01'),
 array[0,20]::numeric[], 'оплата за визит без журнала историческая');
select is((select array[confirmed_paid,historical_paid] from d0305 where kind='own_visit' and right(player_id::text, 2)='05'),
 array[0,0]::numeric[], 'полное сторно визита не создаёт исторической суммы');
select is((select count(*)::int from d0305 where right(player_id::text,2) = '04'), 0, 'нет чужого ребёнка');
reset role;
select ok(not has_function_privilege('anon', 'parent_dues_with_payment_status()', 'execute'), 'анонимный вызов закрыт');
update player_guardians set consent_revoked_at=now() where player_id='00000000-0000-0000-0000-000010250d01';
select set_config('role', 'authenticated', true);
select is((select count(*)::int from parent_dues_with_payment_status() where right(player_id::text,2)='01'), 0, 'согласие отозвано — строки недоступны');
select * from finish();
rollback;
