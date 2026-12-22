-- pgTAP: «Все долги» (0286, docs/CLUB_DUES_ACCEPTANCE.md): club_dues() показывает администратору все открытые долги клуба
-- по всем направлениям, одно обязательство одной строкой; тренеру и родителю закрыто, anon не может вызвать.
begin;
create extension if not exists pgtap;
select plan(47);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 9301, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000b1', 9302, 'Родитель', false),
  ('00000000-0000-0000-0000-0000000000b2', 9303, 'Второй родитель', false);
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c001', 'U9', 'Isani');
insert into prices (club_id, group_id, kind, amount, valid_from) values
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'subscription', 100, '2026-09-01');
-- external_id задан: дата добавления игрока не ограничивает месяцы (0248)
insert into players (id, club_id, group_id, full_name, status, external_id) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'Аня', 'active', 'X1'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'Боря', 'inactive', 'X2');
-- у Ани два родителя: долг не должен удваиваться
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'v', now()),
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b2', 'v', now());

-- абонемент Ани: текущий месяц без строки и без оплаты (100), прошлый месяц со строкой и оплатой 40 (60), позапрошлый со скидкой (нет долга)
insert into subscriptions (player_id, group_id, month, discount, closed_kind, closed_reason) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000f1', (date_trunc('month', tbilisi_day(now())) - interval '1 month')::date, false, null, null),
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000f1', (date_trunc('month', tbilisi_day(now())) - interval '2 month')::date, true, 'discount', 'тест');
insert into payments (player_id, amount, paid_on, for_month) values
  ('00000000-0000-0000-0000-00000000d001', 40, tbilisi_day(now()), (date_trunc('month', tbilisi_day(now())) - interval '1 month')::date);

-- экипировка: ушедший Боря должен 50; отмененный заказ Ани долгом не считается
-- отмененный заказ сразу создать нельзя (защита 0185), поэтому вставка без триггеров, как в ops_equipment_number_profile_test
set local session_replication_role = replica;
insert into equipment_orders (id, club_id, player_id, ordered_on, total, paid, location, status, cancelled_at, status_before_cancel) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-00000000d002', '2026-10-10', 80, 30, 'Ortachala', 'new', null, null),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-00000000d001', '2026-10-10', 90, 0, 'Isani', 'cancelled', now(), 'new');
insert into equipment_order_lines (order_id, kit, quantity, unit_price) values ('00000000-0000-0000-0000-0000000000e1', 'Форма', 1, 80);
set local session_replication_role = origin;

-- индивидуальные: прошедшее неоплаченное — долг, будущее — нет
insert into individual_sessions (id, club_id, external_id, starts_at, goalkeepers) values
  ('00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-00000000c001', 'i1', now() at time zone 'Asia/Tbilisi' - interval '3 days', true),
  ('00000000-0000-0000-0000-0000000005a2', '00000000-0000-0000-0000-00000000c001', 'i2', now() at time zone 'Asia/Tbilisi' + interval '3 days', false);
insert into individual_bookings (session_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-00000000d001', 50, false),
  ('00000000-0000-0000-0000-0000000005a2', '00000000-0000-0000-0000-00000000d001', 50, false);

-- дополнительные: прошедшая — долг, отмененная — нет
insert into extra_sessions (id, club_id, starts_on, amount, place, cancelled_at) values
  ('00000000-0000-0000-0000-0000000005e1', '00000000-0000-0000-0000-00000000c001', tbilisi_day(now()) - 2, 20, 'Зал', null),
  ('00000000-0000-0000-0000-0000000005e2', '00000000-0000-0000-0000-00000000c001', tbilisi_day(now()) - 3, 20, 'Зал', now());
insert into extra_bookings (session_id, player_id, paid) values
  ('00000000-0000-0000-0000-0000000005e1', '00000000-0000-0000-0000-00000000d001', false),
  ('00000000-0000-0000-0000-0000000005e2', '00000000-0000-0000-0000-00000000d001', false);

-- сбор: цена 300, внесено 100 — остаток 200
insert into camps (id, club_id, name, starts_on, ends_on, location) values
  ('00000000-0000-0000-0000-0000000006c1', '00000000-0000-0000-0000-00000000c001', 'Winter Camp', '2027-01-02', '2027-01-09', 'Surami');
insert into camp_participants (id, camp_id, player_id, amount, status) values
  ('00000000-0000-0000-0000-0000000006d1', '00000000-0000-0000-0000-0000000006c1', '00000000-0000-0000-0000-00000000d001', 300, 'registered');
insert into camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind) values
  ('00000000-0000-0000-0000-0000000006c1', '00000000-0000-0000-0000-0000000006d1', '00000000-0000-0000-0000-00000000d001', 100, tbilisi_day(now()), 'payment');

-- матчи: флаг paid без платежей (импорт) — оплачено; частичная оплата 10 из 25 — остаток 15
insert into matches (id, club_id, played_on, team, opponent) values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000c001', '2026-10-05', 'U9', 'Dinamo'),
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000c001', '2026-10-12', 'U9', 'Locomotive');
insert into match_fees (match_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000d001', 25, true),
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000d001', 25, false);
insert into match_payments (match_id, player_id, amount, paid_on) values
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000d001', 10, '2026-10-12');

-- события: отмененный турнир долга не дает
insert into tournaments (id, club_id, team, kind, name, fee, status) values
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'Кубок', 30, 'active'),
  ('00000000-0000-0000-0000-0000000008a2', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'Отмененный', 30, 'active');
insert into tournament_fees (tournament_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-00000000d001', 30, false),
  ('00000000-0000-0000-0000-0000000008a2', '00000000-0000-0000-0000-00000000d001', 30, false);
-- взнос остается в таблице, турнир отменяют после записи (как в жизни)
update tournaments set status = 'cancelled', cancelled_at = now() where id = '00000000-0000-0000-0000-0000000008a2';

-- мероприятия клуба: открытое — долг, черновик — нет
insert into club_events (id, club_id, name, starts_on, place, base_price, status) values
  ('00000000-0000-0000-0000-0000000009a1', '00000000-0000-0000-0000-00000000c001', 'Поход', '2026-11-20', 'Боржоми', 40, 'active'),
  ('00000000-0000-0000-0000-0000000009a2', '00000000-0000-0000-0000-00000000c001', 'Черновик', '2026-12-20', null, 40, 'draft');
insert into club_event_participants (event_id, player_id, status) values
  ('00000000-0000-0000-0000-0000000009a1', '00000000-0000-0000-0000-00000000d001', 'active'),
  ('00000000-0000-0000-0000-0000000009a2', '00000000-0000-0000-0000-00000000d001', 'active');
-- освобождение от оплаты (docs/CLUB_EVENTS_MISSING_EXEMPT_ACCEPTANCE.md, О5): индивидуальная цена 0 при цене мероприятия 40 — не долг
insert into club_event_participants (event_id, player_id, status, individual_price) values
  ('00000000-0000-0000-0000-0000000009a1', '00000000-0000-0000-0000-00000000d002', 'active', 0);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table d on commit drop as select * from club_dues();
reset role;

select is((select count(*)::int from d where kind = 'sub' and on_date <= date_trunc('month', tbilisi_day(now()))::date), 2, 'абонемент: текущий месяц и прошлый с частичной оплатой; месяц со скидкой не долг');
select is((select debt from d where kind = 'sub' and on_date = date_trunc('month', tbilisi_day(now()))::date), 100::numeric, 'абонемент текущего месяца без оплаты: 100');
select is((select debt from d where kind = 'sub' and on_date = (date_trunc('month', tbilisi_day(now())) - interval '1 month')::date), 60::numeric, 'абонемент с оплатой 40 из 100: долг 60');
select is((select location from d where kind = 'sub' limit 1), 'Isani', 'абонемент: филиал из группы абонемента');
select is((select count(*)::int from d where kind = 'sub' and player_id = '00000000-0000-0000-0000-00000000d001' and on_date <= date_trunc('month', tbilisi_day(now()))::date), 2, 'два родителя у ребенка не удваивают долг');
select is((select debt from d where kind = 'eq'), 50::numeric, 'экипировка ушедшего игрока: 80 минус 30');
select is((select player_status from d where kind = 'eq'), 'inactive', 'долг ушедшего игрока виден со статусом');
select is((select count(*)::int from d where kind = 'eq'), 1, 'отмененный заказ экипировки не долг');
select is((select count(*)::int from d where kind = 'ind'), 1, 'индивидуальные: прошедшее неоплаченное видно, будущее нет');
select is((select detail from d where kind = 'ind'), 'gk', 'вратарская тренировка помечена');
select is((select count(*)::int from d where kind = 'extra'), 1, 'отмененная дополнительная тренировка не долг');
select is((select debt from d where kind = 'camp'), 200::numeric, 'сбор: 300 минус 100');
select is((select location from d where kind = 'camp'), 'Surami', 'сбор: место из карточки сбора');
select is((select count(*)::int from d where kind = 'match'), 1, 'матч с флагом оплаты из импорта не долг');
select is((select debt from d where kind = 'match'), 15::numeric, 'матч: 25 минус 10');
select is((select count(*)::int from d where kind = 'event'), 1, 'отмененный турнир не долг');
select is((select debt from d where kind = 'club_event'), 40::numeric, 'мероприятие клуба: цена 40 без оплат');
select is((select count(*)::int from d where kind = 'club_event'), 1, 'черновик мероприятия не долг');
select is((select count(*)::int from d where kind = 'club_event' and player_id = '00000000-0000-0000-0000-00000000d002'), 0, 'освобожденный от оплаты мероприятия (цена 0) не долг');
select is((select count(*)::int from d where debt <= 0), 0, 'в сводке только строки с остатком больше нуля');

select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok('select * from club_dues()', '42501', 'forbidden', 'родителю сводка закрыта');
reset role;

-- два клуба: администратор видит только свой клуб; клуб не определен — отказ
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c002', 'Второй клуб');
update users set club_id = '00000000-0000-0000-0000-00000000c001' where id = '00000000-0000-0000-0000-0000000000a1';
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a2', 9304, 'Админ второго клуба', true, '00000000-0000-0000-0000-00000000c002'),
  ('00000000-0000-0000-0000-0000000000a3', 9305, 'Админ без клуба', true, null);
insert into players (id, club_id, full_name, status, external_id) values
  ('00000000-0000-0000-0000-00000000d009', '00000000-0000-0000-0000-00000000c002', 'Чужой Игрок', 'active', 'Y1');
insert into extra_sessions (id, club_id, starts_on, amount, place, cancelled_at) values
  ('00000000-0000-0000-0000-0000000005e9', '00000000-0000-0000-0000-00000000c002', tbilisi_day(now()) - 2, 30, 'Другой зал', null);
insert into extra_bookings (session_id, player_id, paid) values
  ('00000000-0000-0000-0000-0000000005e9', '00000000-0000-0000-0000-00000000d009', false);

select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table da on commit drop as select * from club_dues();
reset role;
select is((select count(*)::int from da where player_id = '00000000-0000-0000-0000-00000000d009'), 0, 'администратор клуба A не видит долги игроков клуба B');
select is((select count(*)::int from da), (select count(*)::int from d), 'администратор клуба A видит свои долги как раньше');

select as_user('00000000-0000-0000-0000-0000000000a2');
create temp table db on commit drop as select * from club_dues();
reset role;
select is((select count(*)::int from db where player_id <> '00000000-0000-0000-0000-00000000d009'), 0, 'администратор клуба B не видит долги клуба A');
select is((select debt from db where kind = 'extra'), 30::numeric, 'администратор клуба B видит долг своего игрока');

select as_user('00000000-0000-0000-0000-0000000000a3');
select throws_ok('select * from club_dues()', '42501', 'forbidden', 'клуб не определен (два клуба, у пользователя клуба нет): отказ, а не общая выборка');
reset role;

select ok(not has_function_privilege('anon', 'public.club_dues()', 'execute'), 'anon не может вызвать club_dues');
select ok(has_function_privilege('authenticated', 'public.club_dues()', 'execute'), 'authenticated может вызвать (проверка прав внутри)');

create function test_dues_home_rows()
returns table (player_id uuid, full_name text, player_status text, group_name text, kind text, ref_id text,
  detail text, extra text, on_date date, location text, due numeric, paid numeric, debt numeric, home_location text)
language sql stable security invoker as $$
  select * from jsonb_to_recordset(public.club_dues_home_branch()->'rows')
    as x(player_id uuid, full_name text, player_status text, group_name text, kind text, ref_id text,
      detail text, extra text, on_date date, location text, due numeric, paid numeric, debt numeric, home_location text)
$$;
-- 0327: the old report is the exact source; group provenance is enrichment only.
insert into groups(id,club_id,name,location) values
 ('00000000-0000-0000-0000-00000000f002','00000000-0000-0000-0000-00000000c001','U11','Ortachala'),
 ('00000000-0000-0000-0000-00000000f009','00000000-0000-0000-0000-00000000c002','U9','Red Garden');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 ('00000000-0000-0000-0000-00000000a004',9341,'Owner without admin',false,'00000000-0000-0000-0000-00000000c001'),
 ('00000000-0000-0000-0000-00000000a005',9342,'Local admin',false,'00000000-0000-0000-0000-00000000c001'),
 ('00000000-0000-0000-0000-00000000a006',9343,'Coach',false,'00000000-0000-0000-0000-00000000c001');
insert into owner_private.grants(user_id,role,club_id) values
 ('00000000-0000-0000-0000-00000000a004','owner','00000000-0000-0000-0000-00000000c001');
insert into location_admins(user_id,location) values ('00000000-0000-0000-0000-00000000a005','Isani');
insert into coach_groups(user_id,group_id) values ('00000000-0000-0000-0000-00000000a006','00000000-0000-0000-0000-0000000000f1');
select as_user('00000000-0000-0000-0000-0000000000a1');
select is_empty($$select to_jsonb(d) from club_dues() d except all select to_jsonb(x)-'home_location' from test_dues_home_rows() x$$,'every historical amount and venue retained');
select is_empty($$select to_jsonb(x)-'home_location' from test_dues_home_rows() x except all select to_jsonb(d) from club_dues() d$$,'no added, duplicated or foreign debt');
select is((select home_location from test_dues_home_rows() where kind='eq' and player_status='inactive' and location='Ortachala'),'Isani','inactive player with current group keeps current home branch');
select is((select home_location from test_dues_home_rows() where kind='camp' and location='Surami'),'Isani','camp keeps venue but uses home branch');
select is((select home_location from test_dues_home_rows() where kind='ind' and detail='gk' and location is null),'Isani','goalkeeper debt uses current group even with no venue');
select is_empty($$select * from test_dues_home_rows() where player_id='00000000-0000-0000-0000-00000000d001' and home_location is distinct from 'Isani'$$,'all directions use exactly one home group');
reset role;
update players set group_id='00000000-0000-0000-0000-00000000f002' where id='00000000-0000-0000-0000-00000000d001';
select as_user('00000000-0000-0000-0000-0000000000a1');
select is((select concat_ws('|',group_name,home_location,location,debt) from test_dues_home_rows() where kind='camp'),'U11|Ortachala|Surami|200.00','transfer moves the filter and keeps amount and venue');
reset role;
-- Do not infer from named venue when a valid same-club group is unavailable.
select as_user('00000000-0000-0000-0000-0000000000a2');
select ok(exists(select from test_dues_home_rows() where kind='extra' and location='Другой зал' and home_location is null),'unassigned stays unknown');
reset role;
select as_user('00000000-0000-0000-0000-00000000a004');
select throws_ok('select * from test_dues_home_rows()','42501','forbidden','owner role alone does not grant administrative report');
select as_user('00000000-0000-0000-0000-00000000a005');
select throws_ok('select * from test_dues_home_rows()','42501','forbidden','local admin does not gain club report');
select as_user('00000000-0000-0000-0000-00000000a006');
select throws_ok('select * from test_dues_home_rows()','42501','forbidden','coach does not gain club report');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok('select * from test_dues_home_rows()','42501','forbidden','parent does not gain club report');
reset role;
select ok(not has_function_privilege('anon','club_dues_home_branch()','execute') and not has_function_privilege('service_role','club_dues_home_branch()','execute'),'no anonymous or service grant');
select ok((select not prosecdef and provolatile='s' and not proretset and proconfig=array['search_path=""'] and prorettype='jsonb'::regtype
  from pg_proc where oid='public.club_dues_home_branch()'::regprocedure), 'invoker scalar stable hardened contract');
select ok(not exists(select from pg_proc p,aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid='public.club_dues_home_branch()'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'PUBLIC cannot execute');


-- The full report is one JSON value even with >1,000 actual obligations.
insert into players (id,club_id,full_name,status)
  select md5('0327-player-'||i)::uuid,'00000000-0000-0000-0000-00000000c002','Synthetic '||i,'inactive'
  from generate_series(1,1001) i;
insert into extra_bookings (session_id,player_id,paid)
  select '00000000-0000-0000-0000-0000000005e9',md5('0327-player-'||i)::uuid,false
  from generate_series(1,1001) i;
select as_user('00000000-0000-0000-0000-0000000000a2');
select is((club_dues_home_branch()->>'count')::int,1002,'scalar count includes every obligation');
select is(jsonb_array_length(club_dues_home_branch()->'rows'),1002,'JSON array contains >1,000 actual obligations');
select is((select sum(debt) from test_dues_home_rows()),(select sum(debt) from club_dues()),'complete report has original sum');
select is_empty($$select * from test_dues_home_rows() where home_location is not null$$,'unassigned/archived players keep unknown branch');
reset role;

select * from finish();
rollback;
