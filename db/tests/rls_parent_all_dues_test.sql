-- pgTAP: 0292 — родитель видит взносы матчей, событий и мероприятия клуба своего ребенка (docs/PARENT_ALL_DUES_ACCEPTANCE.md);
-- после оплаты абонемента сообщение «Получена оплата … Спасибо!» в очередь не ставится.
begin;
create extension if not exists pgtap;
select plan(21);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000b1', 9301, 'Родитель', false),
  ('00000000-0000-0000-0000-0000000000b2', 9302, 'Чужой', false);
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', 'Боря', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'v', now()),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'v', now());

-- матчи: взнос, отмеченный оплаченным без платежей (импорт), — оплачен; частичный платеж уменьшает остаток
insert into matches (id, club_id, played_on, team, opponent) values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000c001', '2026-10-05', 'U9', 'Dinamo'),
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000c001', '2026-10-12', 'U9', 'Locomotive');
insert into match_fees (match_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000d001', 25, true),
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000d001', 25, false),
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000d002', 25, false);
insert into match_payments (match_id, player_id, amount, paid_on) values
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000d001', 10, '2026-10-12');

-- события: отмененный турнир не показывается
insert into tournaments (id, club_id, team, kind, name, fee, status) values
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-00000000c001', 'U9', 'championship', 'Чемпионат', 30, 'active'),
  ('00000000-0000-0000-0000-0000000008a2', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'Отмененный', 30, 'active');
insert into tournament_fees (tournament_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-00000000d001', 30, false),
  ('00000000-0000-0000-0000-0000000008a2', '00000000-0000-0000-0000-00000000d001', 30, false);
update tournaments set status = 'cancelled', cancelled_at = now() where id = '00000000-0000-0000-0000-0000000008a2';

-- мероприятия клуба: открытое — долг, черновик — нет, освобождение (цена 0) без платежей — нет, отмененный участник — нет
insert into club_events (id, club_id, name, starts_on, place, base_price, status) values
  ('00000000-0000-0000-0000-0000000009a1', '00000000-0000-0000-0000-00000000c001', 'День рождения клуба', '2026-11-20', 'Парк', 40, 'active'),
  ('00000000-0000-0000-0000-0000000009a2', '00000000-0000-0000-0000-00000000c001', 'Черновик', '2026-12-20', null, 40, 'draft'),
  ('00000000-0000-0000-0000-0000000009a3', '00000000-0000-0000-0000-00000000c001', 'Поход', '2026-11-25', null, 50, 'active'),
  ('00000000-0000-0000-0000-0000000009a4', '00000000-0000-0000-0000-00000000c001', 'Экскурсия', '2026-11-28', null, 60, 'active');
insert into club_event_participants (event_id, player_id, status, individual_price) values
  ('00000000-0000-0000-0000-0000000009a1', '00000000-0000-0000-0000-00000000d001', 'active', null),
  ('00000000-0000-0000-0000-0000000009a2', '00000000-0000-0000-0000-00000000d001', 'active', null),
  ('00000000-0000-0000-0000-0000000009a3', '00000000-0000-0000-0000-00000000d001', 'active', 0),
  ('00000000-0000-0000-0000-0000000009a4', '00000000-0000-0000-0000-00000000d001', 'cancelled', null),
  ('00000000-0000-0000-0000-0000000009a1', '00000000-0000-0000-0000-00000000d002', 'active', null);
-- платеж мероприятия в журнал: страж 0210 требует JWT администратора клуба; в тесте (транзакция с откатом) страж на время вставки выключен
alter table service_payments disable trigger service_payments_event_guard;
insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, op, request_id) values
  ('event', '00000000-0000-0000-0000-0000000009a1', '00000000-0000-0000-0000-00000000d001', 15, '2026-11-18', 'Наличные', 'payment', gen_random_uuid());
alter table service_payments enable trigger service_payments_event_guard;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from parent_dues()), 0, 'П3. пока показ долгов не включен, новых видов нет');

reset role;
insert into club_settings (club_id, key, scope, value) values ('00000000-0000-0000-0000-00000000c001', 'parent_debt_enabled', '', 'true');

select as_user('00000000-0000-0000-0000-0000000000b1');
-- матчи
select is((select count(*)::int from parent_dues() where kind = 'match'), 2, 'П1. оба взноса матчей своего ребенка видны');
select is((select debt from parent_dues() where kind = 'match' and title = 'U9 — Dinamo'), 0::numeric, 'П1. взнос «оплачен» без платежей (импорт) — долга нет');
select is((select paid from parent_dues() where kind = 'match' and title = 'U9 — Dinamo'), 25::numeric, 'П1. взнос «оплачен» без платежей — внесено полностью');
select is((select debt from parent_dues() where kind = 'match' and title = 'U9 — Locomotive'), 15::numeric, 'П1. частичный платеж за матч уменьшает остаток');
select is((select on_date from parent_dues() where kind = 'match' and title = 'U9 — Locomotive'), '2026-10-12'::date, 'П1. дата матча');
-- события
select is((select count(*)::int from parent_dues() where kind = 'event'), 1, 'П1. взнос отмененного турнира не показывается');
select is((select debt from parent_dues() where kind = 'event'), 30::numeric, 'П1. долг за чемпионат = взнос');
select is((select title from parent_dues() where kind = 'event'), 'Чемпионат', 'П1. название турнира');
-- мероприятия
select is((select count(*)::int from parent_dues() where kind = 'club_event'), 1, 'П1/П2. черновик, освобождение без платежей и отмененная запись не показываются');
select is((select title from parent_dues() where kind = 'club_event'), 'День рождения клуба', 'П1. название мероприятия');
select is((select due from parent_dues() where kind = 'club_event'), 40::numeric, 'П1. к оплате = цена мероприятия');
select is((select debt from parent_dues() where kind = 'club_event'), 25::numeric, 'П1. остаток = цена минус платежи мероприятия');
-- доступ
select is((select count(*)::int from parent_dues() where player_id = '00000000-0000-0000-0000-00000000d002'), 0, 'П3. чужого ребенка родитель не видит');

select as_user('00000000-0000-0000-0000-0000000000b2');
select is((select count(*)::int from parent_dues() where player_id = '00000000-0000-0000-0000-00000000d001'), 0, 'П3. другой родитель не видит долги Ани');
select is((select count(*)::int from parent_dues() where kind in ('match', 'club_event')), 2, 'П3. другой родитель видит долги своего ребенка');

reset role;
select ok(not has_function_privilege('anon', 'parent_dues()', 'execute'), 'П3. anon не вызывает parent_dues');
select ok(has_function_privilege('authenticated', 'parent_dues()', 'execute'), 'П3. родитель вызывает parent_dues');

-- сообщение после оплаты
select ok(not exists (select 1 from pg_trigger where tgname = 'payments_notify' and not tgisinternal), 'П5. триггера payments_notify нет');
select ok(to_regprocedure('public.notify_payment()') is null, 'П5. функции notify_payment нет');
insert into payments (player_id, amount, paid_on, method) values ('00000000-0000-0000-0000-00000000d001', 165, '2026-12-05', 'Наличные');
select is((select count(*)::int from notifications where kind = 'payment'), 0, 'П5. после оплаты абонемента «Спасибо» в очередь не ставится');

select * from finish();
rollback;
