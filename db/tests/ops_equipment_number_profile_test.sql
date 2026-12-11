-- pgTAP: перенос номера из заказов экипировки в профиль (db/ops/equipment-number-*.sql). Условия: docs/EQUIPMENT_NUMBER_PROFILE_ACCEPTANCE.md, часть 1; повторы и группы вне команд: docs/PLAYER_JERSEY_DUPLICATES_ACCEPTANCE.md (0279).
begin;
create extension if not exists pgtap;
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
select plan(30);

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name, location) values
  (tx(11), tx(1), 'U10-A', 'Красный парк'), (tx(12), tx(1), 'U9-A', 'Красный парк'), (tx(13), tx(1), 'U13-B', 'Красный парк'), (tx(14), tx(1), 'Индивидуальные / вратарские', 'Красный парк'), (tx(15), tx(1), 'Isani', 'Исани');
insert into players (id, club_id, group_id, full_name, status) values
  (tx(101), tx(1), tx(11), 'Перенос Один', 'active'),
  (tx(102), tx(1), tx(12), 'Дубль Первый', 'active'),
  (tx(103), tx(1), tx(12), 'Дубль Второй', 'active'),
  (tx(104), tx(1), tx(11), 'Совпал Номер', 'active'),
  (tx(105), tx(1), tx(11), 'Другой Номер', 'active'),
  (tx(106), tx(1), tx(14), 'Без Команды', 'active'),
  (tx(107), tx(1), tx(11), 'Не Число', 'active'),
  (tx(108), tx(1), tx(13), 'Занят Номер', 'active'),
  (tx(109), tx(1), tx(13), 'Держит Номер', 'active'),
  (tx(110), tx(1), tx(11), 'Только Отмена', 'active'),
  (tx(111), tx(1), tx(11), 'Два Заказа', 'active'),
  (tx(112), tx(1), tx(11), 'Excl', 'active'),
  (tx(113), tx(1), tx(11), 'Ушёл Игрок', 'inactive'),
  (tx(114), tx(1), tx(15), 'Исани Игрок', 'active');
insert into player_profiles (player_id, jersey_number) values (tx(104), 7), (tx(105), 8), (tx(109), 10)
  on conflict (player_id) do update set jersey_number = excluded.jersey_number;
insert into equipment_orders (club_id, player_id, ordered_on, number, status) values
  (tx(1), tx(101), '2026-09-10', '23', 'accepted'),
  (tx(1), tx(102), '2026-09-10', '5', 'accepted'),
  (tx(1), tx(103), '2026-09-10', '5', 'accepted'),
  (tx(1), tx(104), '2026-09-10', '7', 'accepted'),
  (tx(1), tx(105), '2026-09-10', '9', 'accepted'),
  (tx(1), tx(106), '2026-09-10', '3', 'accepted'),
  (tx(1), tx(107), '2026-09-10', 'A7', 'accepted'),
  (tx(1), tx(108), '2026-09-10', '10', 'accepted'),
  (tx(1), tx(111), '2026-01-01', '4', 'accepted'),
  (tx(1), tx(111), '2026-09-01', '12', 'accepted'),
  (tx(1), tx(112), '2026-09-10', '30', 'accepted'),
  (tx(1), tx(113), '2026-09-10', '31', 'accepted'),
  (tx(1), tx(114), '2026-09-10', '14', 'accepted');

-- отменённый заказ вставляется напрямую: функция отмены требует администратора
set local session_replication_role = replica;
insert into equipment_orders (club_id, player_id, ordered_on, number, status, cancelled_at, status_before_cancel) values (tx(1), tx(110), '2026-09-10', '11', 'cancelled', now(), 'accepted');
set local session_replication_role = origin;
create temp table verdicts (full_name text, group_name text, order_number text, prof_n int, prof_valid boolean, verdict text);
\set preview `cat db/ops/readonly-equipment-number-vs-profile.sql`
\set apply `cat db/ops/equipment-number-to-profile.sql`
\set rollback `cat db/ops/rollback-equipment-number-to-profile.sql`

select lives_ok('insert into verdicts ' || :'preview', 'П1.1: предпросмотр выполняется');
select is((select count(*)::int from player_profiles where jersey_number is not null), 3, 'П1.1: предпросмотр ничего не записал');
select is((select verdict from verdicts where full_name = 'Перенос Один'), 'перенести', 'П1.1: нет номера в профиле, группа допускает номер');
select is((select verdict from verdicts where full_name = 'Совпал Номер'), 'уже совпадает', 'П1.1: номер профиля совпал');
select is((select verdict from verdicts where full_name = 'Другой Номер'), 'в профиле другой номер', 'П1.3: расхождение не переносится');
select is((select verdict from verdicts where full_name = 'Без Команды'), 'нет группы для номера', 'П1.1: индивидуальные и вратарские без номера');
select is((select verdict from verdicts where full_name = 'Не Число'), 'не число 1..99', 'П1.2: «A7» не число');
select is((select verdict from verdicts where full_name = 'Занят Номер'), 'перенести', 'П1.1: номер уже у другого игрока команды не мешает (повторы допустимы)');
select is((select verdict from verdicts where full_name = 'Дубль Первый'), 'перенести', 'П1.1: один номер у двух игроков списка: оба переносятся');
select is((select verdict from verdicts where full_name = 'Исани Игрок'), 'перенести', 'П1.1: группа вне команд (Isani) получает номер');
select is((select order_number from verdicts where full_name = 'Два Заказа'), '12', 'П1.1: берётся самый свежий заказ');
select is((select count(*)::int from verdicts where full_name in ('Только Отмена', 'Ушёл Игрок')), 0, 'П1.1: отменённый заказ и ушедший игрок в списке не участвуют');

select throws_like(replace(:'apply', 'player_team(''Isani'')', 'player_team(''Индивидуальные'')'), '%ОШИБКА: сначала примените миграцию 0279%', 'П1.2: без миграции 0279 скрипт останавливается с понятным сообщением');
select is((select count(*)::int from player_profiles where jersey_number is not null), 3, 'П1.2: при остановке ничего не записано');
select lives_ok(replace(:'apply', 'array[]::text[]', 'array[''Excl''::text]'), 'П1.4: запись выполняется, исключение из списка задано');
select is((select jersey_number from player_profiles where player_id = tx(101)), 23, 'П1.4: «Перенос Один» получил номер 23');
select is((select jersey_team from player_profiles where player_id = tx(101)), 'U10', 'П1.4: команду поставил триггер профиля');
select is((select jersey_number from player_profiles where player_id = tx(105)), 8, 'П1.3: другой номер в профиле не перезаписан');
select is((select jersey_number from player_profiles where player_id = tx(111)), 12, 'П1.4: перенесён номер самого свежего заказа');
select is((select jersey_number from player_profiles where player_id = tx(112)), null, 'П1.4: исключённый игрок не тронут');
select is((select count(*)::int from player_profiles where player_id = tx(112) and jersey_number is not null), 0, 'П1.4: исключённый игрок не тронут');
select is((select count(*)::int from player_profiles where jersey_number is not null and player_id in (tx(106), tx(107))), 0, 'П1.4: индивидуальная группа и «A7» не записаны');
select is((select count(*)::int from player_profiles where jersey_number = 5 and player_id in (tx(102), tx(103))), 2, 'П1.4: оба игрока с повторным номером 5 записаны');
select is((select jersey_team from player_profiles where player_id = tx(114)), 'ISANI', 'П1.4: игрок Isani получил номер 14 в команде ISANI');
select is((select number from equipment_orders where player_id = tx(101)), '23', 'П1.7: заказ не изменился');
select lives_ok(:'apply', 'П1.4: повторный запуск без ошибок');
select is((select count(*)::int from player_jersey_history where player_id = tx(101)), 1, 'П1.4: повтор ничего не изменил (одна запись истории номера)');

select lives_ok(replace(:'rollback', 'array[]::text[]', 'array[''Перенос Один''::text]'), 'П1.6: откат по списку выполняется');
select is((select jersey_number from player_profiles where player_id = tx(101)), null, 'П1.6: у «Перенос Один» номер снят');
select is((select jersey_number from player_profiles where player_id = tx(111)), 12, 'П1.6: остальные не тронуты');

select * from finish();
rollback;
