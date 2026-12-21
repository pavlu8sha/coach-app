-- #700 PR-2: взнос матча одной транзакцией (match_fee_save); синтетические данные.
begin;
create extension if not exists pgtap;
select plan(22);
insert into clubs (id, name) values
  ('70070000-0000-0000-0000-000000000c01', 'Клуб 700-2'), ('70070000-0000-0000-0000-000000000c02', 'Другой клуб 700-2');
insert into users (id, telegram_id, display_name, club_id, is_admin) values
  ('70070000-0000-0000-0000-000000000a01', 700701, 'Админ', '70070000-0000-0000-0000-000000000c01', true),
  ('70070000-0000-0000-0000-000000000a02', 700702, 'Не тренер', '70070000-0000-0000-0000-000000000c01', false);
insert into players (id, club_id, full_name) values
  ('70070000-0000-0000-0000-000000000d01', '70070000-0000-0000-0000-000000000c01', 'Игрок 1'),
  ('70070000-0000-0000-0000-000000000d02', '70070000-0000-0000-0000-000000000c01', 'Игрок 2 оплатил'),
  ('70070000-0000-0000-0000-000000000d03', '70070000-0000-0000-0000-000000000c01', 'Игрок 3 новый'),
  ('70070000-0000-0000-0000-000000000d09', '70070000-0000-0000-0000-000000000c02', 'Чужой игрок');
insert into tournaments (id, club_id, team, kind, name, fee) values
  ('70070000-0000-0000-0000-000000000b01', '70070000-0000-0000-0000-000000000c01', 'U9', 'championship', 'Чемпионат 700', 40);
insert into matches (id, club_id, played_on, team, kind, lifecycle_status, starts_at, fee, tournament_id) values
  ('70070000-0000-0000-0000-000000000001', '70070000-0000-0000-0000-000000000c01', current_date, 'U9', 'friendly', 'legacy', null, null, null),
  ('70070000-0000-0000-0000-000000000002', '70070000-0000-0000-0000-000000000c01', current_date, 'U9', 'friendly', 'published', now(), 20, null),
  ('70070000-0000-0000-0000-000000000003', '70070000-0000-0000-0000-000000000c01', current_date, 'U9', 'game', 'legacy', null, null, '70070000-0000-0000-0000-000000000b01');
insert into match_fees (match_id, player_id, amount, paid) values
  ('70070000-0000-0000-0000-000000000001', '70070000-0000-0000-0000-000000000d01', 30, false),
  ('70070000-0000-0000-0000-000000000001', '70070000-0000-0000-0000-000000000d02', 12, true);
-- Снимок, который клиент видел на экране: {player_id: сумма} из match_fees_list.
create function pg_temp.snap(m uuid) returns jsonb language sql as $$
  select coalesce(jsonb_object_agg(f.player_id, f.due), '{}'::jsonb) from match_fees_list(m) f
$$;
create function pg_temp.due(pid text) returns numeric language sql as $$
  select amount from match_fees where match_id = '70070000-0000-0000-0000-000000000001' and player_id = pid::uuid
$$;
-- Синтетический сбой второго шага: смена суммы у игрока 1 на 77 падает.
create function test_700_fee_update_fails() returns trigger language plpgsql as $$
begin
  if new.player_id = '70070000-0000-0000-0000-000000000d01' and new.amount = 77 then raise exception 'synthetic fee failure'; end if;
  return new;
end $$;
create trigger z_test_700_fee_update_fails before update of amount on match_fees
for each row execute function test_700_fee_update_fails();

select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', '70070000-0000-0000-0000-000000000a01', 'role', 'authenticated')::text, true);
create temp table op700 as select pg_temp.snap('70070000-0000-0000-0000-000000000001') s;

select throws_ok($$select match_fee_save('70070000-0000-0000-0000-000000000001', array['70070000-0000-0000-0000-000000000d03']::uuid[], 77, (select s from op700))$$,
  'P0001', 'synthetic fee failure', 'сбой смены суммы отклоняет всю операцию');
select is((select count(*)::int from match_fees where match_id = '70070000-0000-0000-0000-000000000001'), 2, 'добавленный игрок откатился вместе с ошибкой');
select is(pg_temp.due('70070000-0000-0000-0000-000000000d01'), 30::numeric, 'сумма игрока 1 прежняя');

reset role;
drop trigger z_test_700_fee_update_fails on match_fees;
select set_config('role', 'authenticated', true);

select is(match_fee_save('70070000-0000-0000-0000-000000000001', array['70070000-0000-0000-0000-000000000d03', '70070000-0000-0000-0000-000000000d09']::uuid[], 77, (select s from op700)),
  1, 'полный сценарий: добавлен один игрок своего клуба');
select is(pg_temp.due('70070000-0000-0000-0000-000000000d01'), 77::numeric, 'неоплаченный получил новую сумму');
select is(pg_temp.due('70070000-0000-0000-0000-000000000d03'), 77::numeric, 'новый игрок получил новую сумму');
select is(pg_temp.due('70070000-0000-0000-0000-000000000d02'), 12::numeric, 'оплаченный взнос не изменился');
select is((select count(*)::int from match_fees where player_id = '70070000-0000-0000-0000-000000000d09'), 0, 'игрок чужого клуба не добавлен');

select throws_ok($$select match_fee_save('70070000-0000-0000-0000-000000000001', array['70070000-0000-0000-0000-000000000d03']::uuid[], 77, (select s from op700))$$,
  '40001', 'match fees changed', 'повтор старого снимка не пишет снова');
select is(match_fee_save('70070000-0000-0000-0000-000000000001', array['70070000-0000-0000-0000-000000000d03']::uuid[], 77, pg_temp.snap('70070000-0000-0000-0000-000000000001')),
  0, 'повтор на свежем снимке без дублей');
select is((select count(*)::int from match_fees where match_id = '70070000-0000-0000-0000-000000000001'), 3, 'строк по-прежнему три');

-- Другой администратор сделал скидку после того, как экран прочитал взносы.
truncate op700;
insert into op700 select pg_temp.snap('70070000-0000-0000-0000-000000000001');
select lives_ok($$select match_discount('70070000-0000-0000-0000-000000000001', '70070000-0000-0000-0000-000000000d03', 50, 'скидка теста')$$, 'параллельная скидка');
select throws_ok($$select match_fee_save('70070000-0000-0000-0000-000000000001', '{}'::uuid[], 90, (select s from op700))$$,
  '40001', 'match fees changed', 'устаревший снимок не перезаписывает скидку');
select is(pg_temp.due('70070000-0000-0000-0000-000000000d03'), 50::numeric, 'скидка сохранилась');
select is(pg_temp.due('70070000-0000-0000-0000-000000000d01'), 77::numeric, 'остальные суммы не изменились');

select throws_ok($$select match_fee_save('70070000-0000-0000-0000-000000000001', '{}'::uuid[], -1, pg_temp.snap('70070000-0000-0000-0000-000000000001'))$$,
  'P0001', 'invalid fee', 'отрицательная сумма отклоняется');
select throws_ok($$select match_fee_save('70070000-0000-0000-0000-000000000001', '{}'::uuid[], 10, null)$$,
  '22023', 'invalid expected fees', 'без снимка запись невозможна');
select throws_ok($$select match_fee_save('70070000-0000-0000-0000-000000000002', array['70070000-0000-0000-0000-000000000d01']::uuid[], 10, '{}'::jsonb)$$,
  '22023', 'fee is managed in match details', 'матч с подтверждением меняется только в карточке матча');
select throws_ok($$select match_fee_save('70070000-0000-0000-0000-000000000003', array['70070000-0000-0000-0000-000000000d01']::uuid[], 10, '{}'::jsonb)$$,
  '22023', 'use guest fee assignment', 'гостевой взнос чемпионата запрещён');

select set_config('request.jwt.claims', json_build_object('sub', '70070000-0000-0000-0000-000000000a02', 'role', 'authenticated')::text, true);
select throws_ok($$select match_fee_save('70070000-0000-0000-0000-000000000001', '{}'::uuid[], 10, '{}'::jsonb)$$,
  '42501', 'forbidden', 'не тренер и не админ не меняет взнос');

reset role;
select ok(not has_function_privilege('anon', 'match_fee_save(uuid,uuid[],numeric,jsonb)', 'execute'), 'анонимный вызов невозможен');
select ok(has_function_privilege('authenticated', 'match_fee_save(uuid,uuid[],numeric,jsonb)', 'execute'), 'authenticated может вызвать');
select * from finish();
rollback;
