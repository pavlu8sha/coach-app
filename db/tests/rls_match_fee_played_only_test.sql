-- pgTAP (0233): взнос за матч только с игравших. Условия: docs/MATCH_FEE_PLAYED_ONLY_ACCEPTANCE.md. Фикстуры вымышленные.
begin;
create extension if not exists pgtap;
select plan(18);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0233_match_fee_played_only.sql

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 7901, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 7902, 'Тренер', false);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U7-A');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
insert into players (id, club_id, group_id, full_name) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Играл'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Не играл'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Не играл, заплатил'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Играл позже'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Со скидкой');
-- f1: сумма матча 25; f2: сумма не задана (старая форма); f3: чемпионат
insert into matches (id, club_id, played_on, team, opponent, kind, fee) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c001', '2026-11-28', 'U7', 'Соперник', 'friendly', 25),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c001', '2026-11-27', 'U7', 'Без суммы', 'friendly', null);
insert into match_fees (match_id, player_id, amount) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000d001', 25),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000d002', 25),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000d003', 25),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000d001', 25),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000d002', 25);
insert into match_payments (match_id, player_id, amount, paid_on, method) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000d003', 25, '2026-11-27', 'Наличные');

select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000c1', 'role', 'authenticated')::text, true);

-- 5. до игры (никто не «Играл») save_match взносы не снимает
select lives_ok($$select save_match('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000e1', '2026-11-28', 'Соперник', null, null,
  '[{"player_id":"00000000-0000-0000-0000-00000000d001","played":false},{"player_id":"00000000-0000-0000-0000-00000000d002","played":false}]'::jsonb)$$, 'сохранение без «Играл»');
select is((select count(*)::int from match_fees where match_id = '00000000-0000-0000-0000-0000000000f1'), 3, 'никто не играл: взносы на месте');

-- 1. сохранение с игравшим снимает взнос неигравшего без оплат; 3. оплатившего не трогает; 8. игравший позже получает взнос
select lives_ok($$select save_match('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000e1', '2026-11-28', 'Соперник', null, null,
  '[{"player_id":"00000000-0000-0000-0000-00000000d001","played":true},{"player_id":"00000000-0000-0000-0000-00000000d002","played":false},{"player_id":"00000000-0000-0000-0000-00000000d003","played":false},{"player_id":"00000000-0000-0000-0000-00000000d004","played":true}]'::jsonb)$$, 'сохранение с «Играл»');
select is((select count(*)::int from match_fees where match_id = '00000000-0000-0000-0000-0000000000f1' and player_id = '00000000-0000-0000-0000-00000000d002'), 0, 'неигравший без оплат: взноса нет (без веб-вызова)');
select is((select count(*)::int from match_fees where match_id = '00000000-0000-0000-0000-0000000000f1' and player_id = '00000000-0000-0000-0000-00000000d003'), 1, 'неигравший с оплатой: строка остаётся');
reset role;
select is((select count(*)::int from match_payments where match_id = '00000000-0000-0000-0000-0000000000f1' and player_id = '00000000-0000-0000-0000-00000000d003'), 1, 'оплата не удалена');
select set_config('role', 'authenticated', true);
select is((select amount from match_fees where match_id = '00000000-0000-0000-0000-0000000000f1' and player_id = '00000000-0000-0000-0000-00000000d001'), 25.00::numeric, 'игравший: взнос как был');
select is((select amount from match_fees where match_id = '00000000-0000-0000-0000-0000000000f1' and player_id = '00000000-0000-0000-0000-00000000d004'), 25.00::numeric, 'отмеченный позже получает взнос по сумме матча');

-- повтор не дублирует и ничего не меняет
select lives_ok($$select save_match('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000e1', '2026-11-28', 'Соперник', null, null,
  '[{"player_id":"00000000-0000-0000-0000-00000000d001","played":true},{"player_id":"00000000-0000-0000-0000-00000000d002","played":false},{"player_id":"00000000-0000-0000-0000-00000000d003","played":false},{"player_id":"00000000-0000-0000-0000-00000000d004","played":true}]'::jsonb)$$, 'повторное сохранение');
select is((select count(*)::int from match_fees where match_id = '00000000-0000-0000-0000-0000000000f1'), 3, 'повтор: три строки (двое играли, один оплатил)');

-- скидка у игравшего не перезаписывается, у игравшего с взносом иной суммы сумма остаётся
reset role;
insert into match_fees (match_id, player_id, amount) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000d005', 10);
select set_config('role', 'authenticated', true);
select lives_ok($$select save_match('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000e1', '2026-11-28', 'Соперник', null, null,
  '[{"player_id":"00000000-0000-0000-0000-00000000d001","played":true},{"player_id":"00000000-0000-0000-0000-00000000d005","played":true}]'::jsonb)$$, 'сохранение со скидочным игравшим');
select is((select amount from match_fees where match_id = '00000000-0000-0000-0000-0000000000f1' and player_id = '00000000-0000-0000-0000-00000000d005'), 10.00::numeric, 'сумма со скидкой не перезаписана');

-- 2/старая форма: сумма матча не задана, автоназначения нет, но снятие неигравших работает
select lives_ok($$select save_match('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000e1', '2026-11-27', 'Без суммы', null, null,
  '[{"player_id":"00000000-0000-0000-0000-00000000d001","played":true},{"player_id":"00000000-0000-0000-0000-00000000d004","played":true}]'::jsonb)$$, 'матч без суммы сохраняется');
select is((select array_agg(player_id order by player_id)::text from match_fees where match_id = '00000000-0000-0000-0000-0000000000f2'), '{00000000-0000-0000-0000-00000000d001}', 'без суммы матча: неигравший снят, играющему без строки взнос не создан');

-- 6. чемпионат не затрагивается (взнос неигравшего чемпионата остаётся)
reset role;
insert into tournaments (id, club_id, kind, team, name, fee) values ('00000000-0000-0000-0000-0000000000a9', '00000000-0000-0000-0000-00000000c001', 'championship', 'U7', 'Чемпионат', 0);
insert into matches (id, club_id, played_on, team, opponent, kind, tournament_id, fee) values
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c001', '2026-11-02', 'U7', 'Чемпионатный', 'game', '00000000-0000-0000-0000-0000000000a9', 25);
insert into match_fees (match_id, player_id, amount) values ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000d002', 25);
select set_config('role', 'authenticated', true);
select lives_ok($$select save_match('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000e1', '2026-11-02', 'Чемпионатный', null, null,
  '[{"player_id":"00000000-0000-0000-0000-00000000d001","played":true}]'::jsonb)$$, 'матч чемпионата сохраняется');
select is((select count(*)::int from match_fees where match_id = '00000000-0000-0000-0000-0000000000f3' and player_id = '00000000-0000-0000-0000-00000000d002'), 1, 'чемпионат: взнос неигравшего не снят');

-- 9. права: прямой DELETE по match_fees у authenticated по-прежнему запрещён; внутренняя функция недоступна клиенту
delete from match_fees where match_id = '00000000-0000-0000-0000-0000000000f1';
reset role;
select is((select count(*)::int from match_fees where match_id = '00000000-0000-0000-0000-0000000000f1'), 4, 'прямой DELETE по match_fees от тренера ничего не удаляет (4 строки на месте)');
select ok(not has_function_privilege('authenticated', 'match_fees_apply_played(uuid)', 'execute'), 'внутренняя функция недоступна authenticated (при умолчаниях Supabase)');

select * from finish();
rollback;
