-- pgTAP: импорт зимних кубков 2026 (db/ops/import-winter-cups-2026.sql). Условия: docs/acceptance/import-winter-cups-2026-2026-12-10.md.
begin;
create extension if not exists pgtap;
select plan(57);

create function tx(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid
$$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values
  (tx(10), tx(1), 'U13-A'), (tx(11), tx(1), 'U10-A'), (tx(12), tx(1), 'U9-B'), (tx(13), tx(1), 'U13-B'), (tx(14), tx(1), 'U9-A');
insert into users (id, telegram_id, display_name, is_admin) values
  (tx(21), 9101, 'Родитель Kotov', false), (tx(22), 9102, 'Родитель Kyral', false);
insert into players (id, club_id, group_id, full_name, status, birth_date) values
  (tx(101), tx(1), tx(10), 'Yaremchuk Ivan', 'active', '2013-03-01'),
  (tx(102), tx(1), tx(10), 'Kabanov Petr', 'active', '2013-04-01'),
  (tx(103), tx(1), tx(10), 'Omelchenko Oleg', 'inactive', '2013-05-01'),
  (tx(104), tx(1), tx(10), 'Sechko Maxim', 'active', '2013-06-01'),
  (tx(105), tx(1), tx(14), 'Sechko Danil', 'active', '2017-06-01'),
  (tx(106), tx(1), tx(11), 'Kotov Alex', 'active', '2016-01-01'),
  (tx(107), tx(1), tx(11), 'Matusevich Nikita', 'active', '2016-02-01'),
  (tx(108), tx(1), tx(11), 'Broytman-Parfenov Mika', 'active', '2016-03-01'),
  (tx(109), tx(1), tx(11), 'Khitarishvili Giorgi', 'active', '2016-04-01'),
  (tx(110), tx(1), tx(11), 'Zaporozhets Roman', 'active', '2016-05-01'),
  (tx(111), tx(1), tx(11), 'Dialameh Karim', 'active', '2016-06-01'),
  (tx(112), tx(1), tx(14), 'Kyral Misha', 'active', '2017-01-01'),
  (tx(113), tx(1), tx(14), 'Goltsev Lev', 'active', '2017-02-01'),
  (tx(114), tx(1), tx(13), 'Другой Игрок', 'active', '2012-01-01'),
  (tx(115), tx(1), null, 'Zaporozhichenko Maksim', 'inactive', null);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (tx(106), tx(21), 'test', now()), (tx(112), tx(22), 'test', now());
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against, kind)
  values (tx(900), tx(1), '2026-03-01', 'U10-A', 'Контроль', 1, 0, 'friendly');
insert into points_rule_versions (club_id, effective_from, params, comment) values
  (tx(1), '2026-12-01', '{"enabled":{"match":true},"match":{"model":"rating","rating_min":1,"rating_max":5,"best":1,"cap":6,"technical":0,"played":0,"draw":0,"win":0,"goal":0}}'::jsonb, 'тест');

\set body `cat db/ops/import-winter-cups-2026.sql | awk '/^-- Сверка/{exit} {print}'`
\set rollback `cat db/ops/rollback-import-winter-cups-2026.sql | awk '/^select \(select count/{exit} {print}'`

-- Предпросмотр выполняется и ничего не пишет.
select is((select count(*)::int from matches), 1, 'до предпросмотра одна строка матча');
\o /dev/null
\i db/ops/readonly-import-winter-cups-2026-preview.sql
\o
select is((select count(*)::int from matches), 1, 'П1: предпросмотр ничего не записал');
select is((select count(*)::int from tournaments), 0, 'П1: предпросмотр не создал турниры');

-- О1: матч уже есть под другим external_id: остановка до записи.
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against) values (tx(901), tx(1), '2026-01-17', 'U13-A', 'Vere', 3, 2);
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'О1: дубль матча без external_id останавливает импорт');
select is((select count(*)::int from tournaments where external_id like 'T26W-%'), 0, 'О1: при дубле ничего не записано');
delete from matches where id = tx(901);

-- О1: неоднозначный бомбардир (два Kotov в группе команды).
insert into players (id, club_id, group_id, full_name, status) values (tx(120), tx(1), tx(11), 'Kotov Second', 'active');
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'О1: два кандидата в группе команды останавливают импорт');
select is((select count(*)::int from matches where external_id like 'T26W-%'), 0, 'О1: при неоднозначности матчи не записаны');
select is((select count(*)::int from match_players where player_id = tx(106)), 0, 'О1: составы не записаны');
-- явная замена снимает неоднозначность
select lives_ok(replace(:'body', 'ov jsonb := ''{}''::jsonb', 'ov jsonb := ''{"U10-A|Kotov": "Kotov Alex"}''::jsonb'), 'О1: замена в ov разрешает неоднозначного игрока');
select is((select sum(goals)::int from match_players where player_id = tx(106)), 6, 'О1: голы ушли выбранному Kotov Alex');
select is((select count(*)::int from match_players where player_id = tx(120)), 0, 'О1: второй Kotov без голов');
select lives_ok(:'rollback', 'Р1: откат после замены выполняется');
select is((select count(*)::int from matches where external_id like 'T26W-%'), 0, 'Р1: матчей T26W не осталось');
delete from players where id = tx(120);

-- Группа не найдена: остановка.
update groups set name = 'U13-Bx' where id = tx(13);
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'О1: нет группы U13-B останавливает импорт');
update groups set name = 'U13-B' where id = tx(13);
-- Бомбардир не найден.
update players set full_name = 'Другое Имя' where id = tx(113);
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'О1: бомбардир не найден останавливает импорт');
update players set full_name = 'Goltsev Lev' where id = tx(113);

-- Игрок из другой возрастной группы автоматически не берётся (ревью #1042): Goltsev не в U9-A/U9-B, а в U13-B, при этом в U9-A есть его однофамилец с другим именем.
update players set group_id = tx(13) where id = tx(113);
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'О1: однофамилец из U13-B не получает голы U9, импорт останавливается');
select is((select count(*)::int from match_players), 0, 'О1: при этом ничего не записано');
update players set group_id = tx(14) where id = tx(113);
-- Явный список fb: Khitarishvili допускается из другой группы (в базе он в U11)
update players set group_id = tx(13) where id = tx(109);
select lives_ok(:'body', 'О1: Khitarishvili из другой группы допускается явным списком fb');
select lives_ok(:'rollback', 'Р1: откат после fb выполняется');
update players set group_id = tx(11) where id = tx(109);

-- Явный пропуск бомбардира, которого нет в базе (ov = "-"): остальное пишется, его голы нет.
update players set full_name = 'Другое Имя 2' where id = tx(108);
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'О1: Parfenov не найден останавливает импорт');
select lives_ok(replace(:'body', 'ov jsonb := ''{}''::jsonb', 'ov jsonb := ''{"U10-A|Parfenov": "-"}''::jsonb'), 'О1: ov "-" пропускает отсутствующего бомбардира');
select is((select count(*)::int from match_players mp join matches m on m.id = mp.match_id where m.external_id like 'T26W-%'), 18, 'О1: при пропуске записано 18 строк составов');
select lives_ok(:'rollback', 'Р1: откат после пропуска выполняется');
update players set full_name = 'Broytman-Parfenov Mika' where id = tx(108);

-- Основной прогон.
select lives_ok(:'body', 'З1: импорт выполняется');
select is((select count(*)::int from tournaments where external_id like 'T26W-%'), 4, 'З1: 4 турнира');
select is((select count(*)::int from tournaments where external_id like 'T26W-%' and kind = 'festival' and status = 'finished' and fee = 0), 4, 'З1: турниры festival, завершены, взнос 0');
select is((select count(*)::int from matches where external_id like 'T26W-%' and kind = 'game' and tournament_id is not null), 15, 'З1: 15 матчей kind game с турниром');
select is((select count(*)::int from matches where external_id like 'T26W-%' and played_on between '2026-01-01' and '2026-02-28'), 15, 'З1: даты январь–февраль 2026');
select is((select string_agg(goals_for || ':' || goals_against, ' ' order by team, played_on) from matches where external_id like 'T26W-%'),
  '8:4 5:2 4:6 5:0 2:1 0:7 3:2 1:2 1:9 1:4 1:5 0:17 0:5 1:6 1:2'::text, 'З1: счета по командам и датам, U10-A 12.02 = 2:1');
select is((select count(*)::int from match_players mp join matches m on m.id = mp.match_id where m.external_id like 'T26W-%'), 22, 'З1: 22 строки составов (только бомбардиры)');
select is((select count(*)::int from match_players mp join matches m on m.id = mp.match_id where m.external_id like 'T26W-%' and not mp.played), 0, 'З1: у всех played = true');
select is((select sum(mp.goals)::int from match_players mp join matches m on m.id = mp.match_id where m.external_id like 'T26W-%'), 30, 'З1: сумма голов 30');
select is((select count(*)::int from matches m where m.external_id like 'T26W-%' and not exists (select 1 from match_players x where x.match_id = m.id)), 5, 'З1: 5 матчей без бомбардиров остались без строк составов');
select is((select mp.player_id from match_players mp join matches m on m.id = mp.match_id where m.external_id = 'T26W-U13-A-20260201'), tx(104), 'О2: Sechko в U13-A — старший брат');
select is((select count(*)::int from match_players where player_id = tx(105)), 0, 'О2: младший Sechko без записей');
select is((select count(*)::int from match_players where player_id = tx(110)) + (select count(*)::int from match_players where player_id = tx(115)), 1, 'З1: Zaporozhets — игрок группы, а не Zaporozhichenko');
select is((select count(*)::int from match_players where player_id = tx(103)), 1, 'З1: неактивный игрок группы находится (Omelchenko)');

-- З2: ничего не начисляется
select is((select count(*)::int from points_ledger), 0, 'З2: нет строк points_ledger');
select is((select count(*)::int from point_events), 0, 'З2: нет строк point_events');
select is((select count(*)::int from match_fees) + (select count(*)::int from tournament_fees) + (select count(*)::int from tournament_payments) + (select count(*)::int from service_payments) + (select count(*)::int from notifications), 0, 'З2: нет взносов, платежей и уведомлений');
-- контроль: тот же механизм баллов работает на матче после 1.12, значит ноль выше не случаен
insert into matches (id, club_id, played_on, team, opponent, goals_for, goals_against) values (tx(902), tx(1), '2026-12-02', 'U10-A', 'Контроль 2', 2, 0);
insert into match_players (match_id, player_id, played, goals, performance_rating, best) values (tx(902), tx(106), true, 1, 4, true);
set constraints all immediate;
select cmp_ok((select count(*)::int from points_ledger where source_type = 'match' and source_id = tx(902)), '>', 0, 'Б1: контрольный матч 02.12 баллы получает');
select is((select count(*)::int from points_ledger l join matches m on m.id = l.source_id where l.source_type = 'match' and m.external_id like 'T26W-%'), 0, 'Б1: матчи кубков баллов не дают');
delete from matches where id = tx(902);

-- З3 и И1
select is((select count(*)::int from matches where external_id is null or external_id not like 'T26W-%'), 1, 'З3: чужие матчи не тронуты');
select is((select count(*)::int from players), 15, 'З3: игроки не тронуты');
select lives_ok(:'body', 'И1: повторный запуск не падает');
select is((select count(*)::int from matches where external_id like 'T26W-%') * 100 + (select count(*)::int from match_players mp join matches m on m.id = mp.match_id where m.external_id like 'T26W-%') + (select count(*)::int from tournaments where external_id like 'T26W-%') * 10000, 41522, 'И1: повтор ничего не дублирует');

-- Повтор при расхождении с уже записанным (ревью #1042, P2): импорт останавливается и ничего не меняет
update matches set goals_for = 9 where external_id = 'T26W-U13-A-20260117';
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'И1: тот же external_id с другим счётом останавливает импорт');
select is((select goals_for from matches where external_id = 'T26W-U13-A-20260117'), 9, 'И1: расхождение не затёрто импортом');
update matches set goals_for = 3 where external_id = 'T26W-U13-A-20260117';
update matches set played_on = '2026-01-18' where external_id = 'T26W-U13-A-20260117';
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'И1: тот же external_id с другой датой останавливает импорт');
update matches set played_on = '2026-01-17' where external_id = 'T26W-U13-A-20260117';
update tournaments set fee = 5 where external_id = 'T26W-VAKHO-U9';
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'И1: турнир с другим взносом останавливает импорт');
update tournaments set fee = 0, status = 'active' where external_id = 'T26W-VAKHO-U9';
select throws_like(:'body', 'импорт остановлен, ничего не записано:%', 'И1: турнир с другим статусом останавливает импорт');
update tournaments set status = 'finished' where external_id = 'T26W-VAKHO-U9';
select lives_ok(:'body', 'И1: после восстановления полей повтор снова проходит');

-- В1: видимость голов
select as_user(tx(21));
select is((select goals from parent_match_totals() where player_id = tx(106)), 6, 'В1: родитель видит голы своего ребёнка');
select is((select count(*)::int from parent_match_totals() where player_id = tx(112)), 0, 'В1: чужого ребёнка в агрегате нет');
reset role;

-- Р1: откат отказывает при взносах, затем отрабатывает
insert into tournament_fees (tournament_id, player_id, amount) select id, tx(106), 10 from tournaments where external_id = 'T26W-LABUCHA-U10-A';
select throws_like(:'rollback', 'откат остановлен:%', 'Р1: откат отказывает, если у турнира есть взносы');
delete from tournament_fees;
select lives_ok(:'rollback', 'Р1: откат выполняется');
select is((select count(*)::int from matches), 1, 'Р1: после отката остался только контрольный матч');

select * from finish();
rollback;
