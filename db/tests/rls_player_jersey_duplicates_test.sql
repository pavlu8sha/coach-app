-- pgTAP: игровой номер, повторы допустимы и номер у групп вне команд (миграция 0279). Условия: docs/PLAYER_JERSEY_DUPLICATES_ACCEPTANCE.md.
begin;
create extension if not exists pgtap;
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
select plan(25);

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values
  (tx(11), tx(1), 'U10-A'), (tx(12), tx(1), 'U10-B'), (tx(13), tx(1), 'Isani'), (tx(14), tx(1), 'Ortachala U9'), (tx(15), tx(1), 'Индивидуальные / вратарские'), (tx(16), tx(1), 'weekends');
insert into players (id, club_id, group_id, full_name, status) values
  (tx(101), tx(1), tx(11), 'Первый', 'active'), (tx(102), tx(1), tx(12), 'Второй', 'active'),
  (tx(103), tx(1), tx(13), 'Исани Один', 'active'), (tx(104), tx(1), tx(14), 'Орта Один', 'active'),
  (tx(105), tx(1), tx(15), 'Вратарь', 'active'), (tx(106), tx(1), tx(16), 'Выходной', 'active');
\set rollback `cat db/ops/rollback-0279-player-jersey-duplicates.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`

-- Н1. Команда по названию группы
select is(player_team('U10-A'), 'U10', 'Н1: U10-A по-прежнему команда U10');
select is(player_team('U13-B'), 'U13-B/C', 'Н1: U13-B по-прежнему U13-B/C');
select is(player_team('Isani'), 'ISANI', 'Н1: Isani: командой становится сама группа');
select is(player_team(' weekends '), 'WEEKENDS', 'Н1: пробелы по краям не важны');
select is(player_team('Индивидуальные / вратарские'), null, 'Н1: индивидуальные и вратарские без команды');
select is(player_team('индивидуальные'), null, 'Н1: «индивидуальные» в нижнем регистре без команды');
select is(player_team(''), null, 'Н1: пустое название без команды');

-- Н2/Н3. Повтор допустим; прочие правила на месте
update player_profiles set jersey_number = 7 where player_id = tx(101);
select lives_ok($$update player_profiles set jersey_number = 7 where player_id = tx(102)$$, 'Н2: тот же номер у второго игрока команды U10 допустим');
select is((select count(*)::int from player_profiles where jersey_number = 7 and jersey_team = 'U10'), 2, 'Н2: оба сохранили номер 7 в команде U10');
select is((select count(*)::int from player_jersey_history where team = 'U10' and number = 7 and valid_to is null), 2, 'Н2: в истории два действующих номера 7');
select is(to_regclass('public.player_jersey_history_open_number'), null, 'Н2: индекс уникальности номера снят');
select ok(position('already taken' in (select prosrc from pg_proc where proname = 'player_profiles_before_write')) = 0, 'Н2: проверки «номер занят» в триггере больше нет');
select lives_ok($$update player_profiles set jersey_number = 5 where player_id = tx(103)$$, 'Н1: номер у игрока группы Isani записывается');
select is((select jersey_team from player_profiles where player_id = tx(103)), 'ISANI', 'Н1: команда номера ISANI');
select lives_ok($$update player_profiles set jersey_number = 5 where player_id = tx(104)$$, 'Н1: номер у игрока Ortachala U9 записывается');
select is((select jersey_team from player_profiles where player_id = tx(104)), 'ORTACHALA U9', 'Н1: команда номера ORTACHALA U9');
select throws_ok($$update player_profiles set jersey_number = 3 where player_id = tx(105)$$, '22023', null, 'Н3: у индивидуальных и вратарских номер недоступен');
select throws_ok($$update player_profiles set jersey_number = 100 where player_id = tx(106)$$, '23514', null, 'Н3: номер больше 99 отклоняется');
select ok(to_regclass('public.player_jersey_history_open_player') is not null, 'Н3: один действующий номер на игрока остаётся');
update players set group_id = tx(11) where id = tx(103);
select is((select jersey_number from player_profiles where player_id = tx(103)), null, 'Н3: при смене команды (Isani → U10) номер сбрасывается');
select is(player_team_of(tx(101)), 'U10', 'Н5: team игрока берётся из группы');

-- Н6. Откат останавливается при повторах и работает после их устранения
select throws_like(:'rollback', 'откат остановлен:%', 'Н6: откат остановлен при повторе номера в команде');
update player_profiles set jersey_number = null where player_id = tx(102);
select throws_like(:'rollback', 'откат остановлен:%', 'Н6: откат остановлен при номере у группы без U-команды');
update player_profiles set jersey_number = null where player_id = tx(104);
select lives_ok(:'rollback', 'Н6: после устранения повторов откат выполняется');
select throws_ok($$update player_profiles set jersey_number = 7 where player_id = tx(102)$$, '23505', null, 'Н6: после отката повтор снова запрещён');

select * from finish();
rollback;
