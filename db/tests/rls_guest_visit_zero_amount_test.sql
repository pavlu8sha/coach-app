-- pgTAP 0431 (#1437): гостевой визит не закрывается суммой 0. Условия: docs/acceptance/coach-cabinet-finish-911.md, К1–К4. Данные вымышленные.
begin;
create extension if not exists pgtap;
select plan(17);
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0431-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
end $$;
insert into clubs (id, name) values (pg_temp.u(1), 'Клуб 431');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (pg_temp.u(11), 943101, 'Админ', true, pg_temp.u(1), null), (pg_temp.u(12), 943102, 'Тренер', false, pg_temp.u(1), 'coach'),
  (pg_temp.u(13), 943103, 'Родитель', false, pg_temp.u(1), 'parent');
insert into groups (id, club_id, name, location) values (pg_temp.u(21), pg_temp.u(1), 'U11-431', 'Исани'), (pg_temp.u(22), pg_temp.u(1), 'U10-431', 'Исани');
insert into coach_groups (user_id, group_id) values (pg_temp.u(12), pg_temp.u(21));
insert into players (id, club_id, group_id, full_name, status) values (pg_temp.u(31), pg_temp.u(1), pg_temp.u(22), 'Гость', 'active');
update players set created_at = timestamptz '2026-01-01 12:00+04' where id = pg_temp.u(31);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.u(31), pg_temp.u(13), 'test', now());
insert into club_settings (club_id, key, value) values (pg_temp.u(1), 'parent_debt_enabled', 'true');
insert into sessions (id, group_id, starts_at, kind, source_key, class) values
  (pg_temp.u(41), pg_temp.u(21), '2026-11-02 15:00+04', 'training', 'ATT|2026-11-02', 'regular'),
  (pg_temp.u(42), pg_temp.u(21), '2026-11-03 15:00+04', 'training', 'ATT|2026-11-03', 'regular');
insert into session_guests (session_id, player_id, amount) values (pg_temp.u(41), pg_temp.u(31), 15), (pg_temp.u(42), pg_temp.u(31), 0);

select pg_temp.login(12);
select throws_ok(format('select session_guest_set_paid(%L, %L, true, %L, 0)', pg_temp.u(41), pg_temp.u(31), 'Наличные'), '22023', 'zero amount', 'К1: тренер, сумма 0');
select throws_ok(format('select session_guest_set_paid(%L, %L, true, %L, 0.004)', pg_temp.u(41), pg_temp.u(31), 'Наличные'), '22023', 'zero amount', 'К1: тренер, сумма округляется до 0');
select throws_ok(format('select session_guest_set_paid(%L, %L, true, %L, -1)', pg_temp.u(41), pg_temp.u(31), 'Наличные'), '22023', 'bad amount', 'отрицательная сумма как раньше');
select throws_ok(format('select session_guest_discount(%L, %L, 0, %L)', pg_temp.u(41), pg_temp.u(31), 'причина'), '42501', 'forbidden', 'К2: тренер не закрывает без оплаты');
select pg_temp.login(11);
select throws_ok(format('select session_guest_set_paid(%L, %L, true, %L, 0)', pg_temp.u(41), pg_temp.u(31), 'Наличные'), '22023', 'zero amount', 'К1: администратор тоже только с причиной');
select pg_temp.login(13);
select is((select sum(debt)::numeric from parent_dues() where kind = 'visit'), 15::numeric, 'К4: долг родителя прежний');
reset role;
select ok((select not paid and paid_amount is null and amount = 15 from session_guests where session_id = pg_temp.u(41)), 'К1: визит не изменился');
select is((select count(*)::int from fee_discount_log where player_id = pg_temp.u(31)), 0, 'К1: журнал пуст');
select is((select count(*)::int from service_payments where player_id = pg_temp.u(31)), 0, 'К1: платежей нет');

select pg_temp.login(12);
select lives_ok(format('select session_guest_set_paid(%L, %L, true, %L)', pg_temp.u(42), pg_temp.u(31), 'Наличные'), 'К3: визит с ценой 0 отмечается');
select lives_ok(format('select session_guest_set_paid(%L, %L, true, %L, null, %L)', pg_temp.u(41), pg_temp.u(31), 'Наличные', '2026-11-02'), 'К3: тренер принимает обычную оплату');
reset role;
select ok((select paid and paid_amount = 15 from session_guests where session_id = pg_temp.u(41)), 'К3: оплачено 15');
select pg_temp.login(11);
select lives_ok(format('select session_guest_set_paid(%L, %L, false)', pg_temp.u(41), pg_temp.u(31)), 'К3: администратор отменяет оплату');
select lives_ok(format('select session_guest_discount(%L, %L, 0, %L)', pg_temp.u(41), pg_temp.u(31), 'договоренность'), 'К2: администратор закрывает с причиной');
reset role;
select ok((select paid and paid_amount = 0 from session_guests where session_id = pg_temp.u(41)), 'К2: визит закрыт');
select is((select count(*)::int from fee_discount_log where player_id = pg_temp.u(31)), 1, 'К2: запись в журнале');
select ok(not has_function_privilege('anon', 'public.session_guest_set_paid(uuid,uuid,boolean,text,numeric,date)', 'execute'), 'права прежние: гостю закрыто');
select * from finish();
rollback;
