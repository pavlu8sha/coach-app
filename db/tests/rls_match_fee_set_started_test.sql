-- pgTAP: взнос за матч с подтверждением после начала матча (0234). Условия: docs/MATCH_FEE_AFTER_START_ACCEPTANCE.md. Фикстуры вымышленные.
begin;
create extension if not exists pgtap;
select plan(52);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0234_match_fee_set_started.sql

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб А'), ('00000000-0000-0000-0000-00000000c002', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 7981, 'Админ А', true,  '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000a2', 7982, 'Админ Б', true,  '00000000-0000-0000-0000-00000000c002'),
  ('00000000-0000-0000-0000-0000000000c1', 7983, 'Тренер А', false, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000b1', 7984, 'Родитель', false, null);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U12');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок 1', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок 2', 'active'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок 3 (не играл)', 'active'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок 4', 'active'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок 5', 'active'),
  ('00000000-0000-0000-0000-00000000d009', '00000000-0000-0000-0000-00000000c002', null, 'Чужой клуб', 'active');
insert into tournaments (id, club_id, kind, team, name, fee) values
  ('00000000-0000-0000-0000-0000000000a9', '00000000-0000-0000-0000-00000000c001', 'championship', 'U12', 'Чемпионат', 0),
  ('00000000-0000-0000-0000-0000000000a8', '00000000-0000-0000-0000-00000000c001', 'cup', 'U12', 'Кубок', 0);

-- матчи: s (начался, взноса нет), f (начался, взнос 20), fut (ещё не начался), dr (черновик), ca (отменён), ch (чемпионат), cup (кубок, начался), leg (legacy), o (чужой клуб)
insert into matches (id, club_id, played_on, team, opponent, kind, lifecycle_status, starts_at, fee, tournament_id) values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000c001', current_date, 'U12', 'Соперник', 'friendly', 'published', now() - interval '3 hours', null, null),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000c001', current_date, 'U12', 'Соперник', 'friendly', 'published', now() - interval '3 hours', 20, null),
  ('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-00000000c001', current_date, 'U12', 'Соперник', 'friendly', 'published', now() + interval '3 hours', null, null),
  ('00000000-0000-0000-0000-00000000f004', '00000000-0000-0000-0000-00000000c001', current_date, 'U12', 'Соперник', 'friendly', 'draft', now() + interval '3 hours', null, null),
  ('00000000-0000-0000-0000-00000000f006', '00000000-0000-0000-0000-00000000c001', current_date, 'U12', 'Соперник', 'game', 'published', now() - interval '3 hours', null, '00000000-0000-0000-0000-0000000000a9'),
  ('00000000-0000-0000-0000-00000000f007', '00000000-0000-0000-0000-00000000c001', current_date, 'U12', 'Соперник', 'game', 'published', now() - interval '3 hours', null, '00000000-0000-0000-0000-0000000000a8'),
  ('00000000-0000-0000-0000-00000000f009', '00000000-0000-0000-0000-00000000c002', current_date, 'U12', 'Соперник', 'friendly', 'published', now() - interval '3 hours', null, null);
insert into matches (id, club_id, played_on, team, opponent, kind, lifecycle_status, starts_at) values
  ('00000000-0000-0000-0000-00000000f005', '00000000-0000-0000-0000-00000000c001', current_date, 'U12', 'Соперник', 'friendly', 'published', now() - interval '3 hours');
update matches set lifecycle_status = 'cancelled' where id = '00000000-0000-0000-0000-00000000f005';
insert into matches (id, club_id, played_on, team, opponent, kind) values ('00000000-0000-0000-0000-00000000f008', '00000000-0000-0000-0000-00000000c001', current_date, 'U12', 'Старый матч', 'friendly');
insert into match_players (match_id, player_id, played) select m.id, p.id, true from matches m, players p
  where m.id in ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-00000000f006', '00000000-0000-0000-0000-00000000f007', '00000000-0000-0000-0000-00000000f008') and p.id in ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000d004');
insert into match_players (match_id, player_id, played) select m.id, '00000000-0000-0000-0000-00000000d003', false from matches m where m.id in ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f002');
insert into match_players (match_id, player_id, played) values ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000d009', true);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to public;
create or replace function fee_of(m uuid, p uuid) returns numeric language sql stable as $$ select amount from match_fees where match_id = m and player_id = p $$;
create or replace function fee_cnt(m uuid) returns bigint language sql stable as $$ select count(*) from match_fees where match_id = m $$;

-- 1. права на выполнение при умолчаниях Supabase
select ok(has_function_privilege('authenticated', 'match_fee_set_started(uuid, numeric)', 'execute'), 'authenticated может вызвать');
select ok(not has_function_privilege('anon', 'match_fee_set_started(uuid, numeric)', 'execute') and not has_function_privilege('public', 'match_fee_set_started(uuid, numeric)', 'execute'), 'anon и public не могут');
select ok((select prosecdef and proconfig @> array['search_path=public, pg_temp'] from pg_proc where oid = 'match_fee_set_started(uuid, numeric)'::regprocedure), 'security definer, search_path = public, pg_temp');

-- 2. не администратор
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', 25)$$, '42501', 'forbidden', 'тренер: отказ');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', 25)$$, '42501', 'forbidden', 'родитель: отказ');
reset role;
select is((select matches.fee from matches where id = '00000000-0000-0000-0000-00000000f001'), null, 'после отказов сумма не задана');
select is(fee_cnt('00000000-0000-0000-0000-00000000f001'), 0::bigint, 'после отказов взносов нет');
select is((select count(*)::int from match_activity where match_id = '00000000-0000-0000-0000-00000000f001'), 0, 'после отказов журнала нет');

-- 3. чужой клуб
select as_user('00000000-0000-0000-0000-0000000000a2');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', 25)$$, '42501', 'forbidden', 'администратор другого клуба: отказ');
reset role;
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f009', 25)$$, '42501', 'forbidden', 'матч чужого клуба: отказ');

-- 4. состояния матча и сумма
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f003', 25)$$, '55000', 'match not started', 'до начала: используйте обычное изменение');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f004', 25)$$, '55000', 'match is not published', 'черновик: отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f005', 25)$$, '55000', 'match is not published', 'отменённый матч: отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f008', 25)$$, '55000', 'match is not published', 'legacy-матч: отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f006', 25)$$, '22023', 'fee not allowed', 'чемпионат: взнос матча не допускается');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000ffff', 25)$$, 'P0002', 'match not found', 'нет такого матча');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', null)$$, '22023', 'bad fee', 'сумма NULL: отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', 0)$$, '22023', 'bad fee', 'сумма 0: отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', -5)$$, '22023', 'bad fee', 'отрицательная сумма: отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', 'NaN'::numeric)$$, '22023', 'bad fee', 'сумма NaN: отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', 0.001)$$, '22023', 'bad fee', 'сумма 0.001 (меньше копейки): отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', 0.004)$$, '22023', 'bad fee', 'сумма 0.004 округляется до 0: отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', 1000000000000)$$, '22023', 'bad fee', 'сумма 1e12: отказ');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-00000000f001', 'Infinity'::numeric)$$, '22023', 'bad fee', 'сумма Infinity: отказ');
reset role;
select is((select count(*)::int from match_fees where match_id in ('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-00000000f004', '00000000-0000-0000-0000-00000000f005', '00000000-0000-0000-0000-00000000f006', '00000000-0000-0000-0000-00000000f008')), 0, 'при отказах взносов нет');

-- 5. основной случай: начавшийся матч без суммы, взнос только игравшим
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(match_fee_set_started('00000000-0000-0000-0000-00000000f001', 25), 3, 'создано 3 взноса (игравшие своего клуба)');
reset role;
select is((select matches.fee from matches where id = '00000000-0000-0000-0000-00000000f001'), 25.00::numeric, 'matches.fee = 25');
select is(fee_of('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000d001'), 25.00::numeric, 'у игравшего взнос 25');
select is(fee_of('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000d003'), null, 'у неигравшего взноса нет');
select is(fee_of('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000d009'), null, 'игрок чужого клуба взноса не получил');
select is((select count(*)::int from match_activity where match_id = '00000000-0000-0000-0000-00000000f001' and action = 'details_changed' and (payload->'after'->>'fee')::numeric = 25 and payload->>'after_start' = 'true'), 1, 'журнал: одна запись об изменении суммы');

-- 6. идемпотентность
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(match_fee_set_started('00000000-0000-0000-0000-00000000f001', 25), 0, 'повтор с той же суммой: 0 новых');
reset role;
select is(fee_cnt('00000000-0000-0000-0000-00000000f001'), 3::bigint, 'после повтора по-прежнему 3 строки');
select is((select count(*)::int from match_activity where match_id = '00000000-0000-0000-0000-00000000f001'), 1, 'повтор журнал не дублирует');

-- 6а. дробная сумма: округляется до копеек, повтор с 25.004 ничего не меняет и журнал не дублирует
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(match_fee_set_started('00000000-0000-0000-0000-00000000f001', 25.004), 0, 'сумма 25.004 при 25.00: ничего не меняется');
select is(match_fee_set_started('00000000-0000-0000-0000-00000000f001', 25.004), 0, 'повтор 25.004: по-прежнему ничего');
reset role;
select is((select count(*)::int from match_activity where match_id = '00000000-0000-0000-0000-00000000f001'), 1, 'журнал по-прежнему одна запись (25.004 не пишет)');
select is((select amount from match_fees where match_id = '00000000-0000-0000-0000-00000000f001' and player_id = '00000000-0000-0000-0000-00000000d001'), 25.00::numeric, 'сумма взноса осталась 25.00');

-- 7. игрока отметили позже: повтор добавляет только его
insert into match_players (match_id, player_id, played) values ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000d005', true);
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(match_fee_set_started('00000000-0000-0000-0000-00000000f001', 25), 1, 'позже отмеченный игрок получает взнос');
reset role;

-- 8. смена суммы: обычные строки меняются, оплаченные, со скидкой и ручные остаются
insert into match_fees (match_id, player_id, amount) values
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d001', 20),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d002', 20),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d004', 10);
insert into match_payments (match_id, player_id, amount, paid_on, method) values ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d001', 20, current_date, 'cash');
insert into fee_discount_log (kind, ref_id, player_id, old_amount, new_amount, reason) values ('match', '00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d002', 20, 20, 'скидка в журнале');
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(match_fee_set_started('00000000-0000-0000-0000-00000000f002', 30), 0, 'смена суммы: новых строк нет (у игравших уже есть)');
reset role;
select is((select matches.fee from matches where id = '00000000-0000-0000-0000-00000000f002'), 30.00::numeric, 'matches.fee = 30');
select is(fee_of('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d001'), 20.00::numeric, 'с оплатой: сумма не меняется');
select is(fee_of('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d002'), 20.00::numeric, 'со скидкой в журнале: сумма не меняется');
select is(fee_of('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d004'), 10.00::numeric, 'ручная сумма: не меняется');
insert into match_fees (match_id, player_id, amount) values ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d005', 30);
insert into match_players (match_id, player_id, played) values ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d005', true);
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(match_fee_set_started('00000000-0000-0000-0000-00000000f002', 35), 0, 'ещё одна смена суммы');
reset role;
select is(fee_of('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000d005'), 35.00::numeric, 'обычная неоплаченная строка получила новую сумму');

-- 8а (#887, решение владельца 25.12: новая цена всем, кто не платил и без скидки, как сейчас).
-- Частичная оплата и оплата с отменой считаются оплатой: сумма не меняется; без оплат и без скидки: новая цена.
insert into matches (id, club_id, played_on, team, opponent, kind, lifecycle_status, starts_at, fee) values
  ('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000c001', current_date, 'U12', 'Соперник', 'friendly', 'published', now() - interval '3 hours', 20);
insert into match_players (match_id, player_id, played) values
  ('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d001', true),
  ('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d002', true),
  ('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d004', true);
insert into match_fees (match_id, player_id, amount) values
  ('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d001', 20),
  ('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d002', 20),
  ('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d004', 20);
insert into match_payments (id, match_id, player_id, amount, paid_on, method, cancels) values
  ('00000000-0000-0000-0000-0000000887a1', '00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d001', 5, current_date, 'cash', null),
  ('00000000-0000-0000-0000-0000000887a2', '00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d002', 20, current_date, 'cash', null),
  ('00000000-0000-0000-0000-0000000887a3', '00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d002', -20, current_date, 'cash', '00000000-0000-0000-0000-0000000887a2');
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(match_fee_set_started('00000000-0000-0000-0000-00000000f010', 40), 0, '#887: смена суммы, новых строк нет');
reset role;
select is(fee_of('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d001'), 20.00::numeric, '#887: частичная оплата: сумма не меняется');
select is(fee_of('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d002'), 20.00::numeric, '#887: оплата с отменой: сумма не меняется');
select is(fee_of('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-00000000d004'), 40.00::numeric, '#887: без оплат и без скидки: новая цена');

-- 9. тренер по-прежнему не пишет в таблицы напрямую (RLS); функция тренеру недоступна (раздел 2)
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$insert into match_fees (match_id, player_id, amount) values ('00000000-0000-0000-0000-00000000f007', '00000000-0000-0000-0000-00000000d001', 25)$$, '42501', null, 'прямой INSERT в match_fees от тренера запрещён');
update matches set fee = 99 where id = '00000000-0000-0000-0000-00000000f007';
reset role;
select is((select matches.fee from matches where id = '00000000-0000-0000-0000-00000000f007'), null, 'прямой UPDATE matches.fee от тренера не меняет строку');

select * from finish();
rollback;
