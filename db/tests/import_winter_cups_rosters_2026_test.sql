-- pgTAP: составы зимних кубков 2026 (db/ops/import-winter-cups-rosters-2026.sql). Условия: docs/acceptance/import-winter-cups-rosters-2026-2026-12-10.md.
begin;
create extension if not exists pgtap;
select plan(39);

create function tx(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid
$$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values (tx(10), tx(1), 'U10-A'), (tx(11), tx(1), 'U10-A2'), (tx(13), tx(1), 'U13-B'), (tx(14), tx(1), 'U9-A');
insert into groups (id, club_id, name) values (tx(12), tx(1), 'U13-A');
insert into users (id, telegram_id, display_name, is_admin) values (tx(21), 9301, 'Родитель Kotov', false), (tx(22), 9302, 'Чужой родитель', false);
insert into tournaments (id, club_id, team, external_id, kind, name, fee, starts_on, status) values
  (tx(100), tx(1), 'U10-A', 'T26W-LABUCHA-U10-A', 'festival', 'Cup', 0, '2026-01-31', 'finished'),
  (tx(101), tx(1), 'U13-A', 'T26W-LABUCHA-U13-A', 'festival', 'Cup', 0, '2026-01-31', 'finished'),
  (tx(102), tx(1), 'U9', 'T26W-VAKHO-U9', 'festival', 'Cup', 0, '2026-01-31', 'finished'),
  (tx(103), tx(1), 'U13-B', 'T26W-VAKHO-U13-B', 'festival', 'Cup', 0, '2026-01-31', 'finished');
insert into players (id, club_id, group_id, full_name, status) values
  (tx(201), tx(1), tx(11), 'Kotov Rodion', 'active'),
  (tx(202), tx(1), tx(11), 'Dialameh Kian', 'active'),
  (tx(203), tx(1), tx(11), 'Broytman-Parfenov Mika', 'active'),
  (tx(204), tx(1), tx(11), 'Livenskiy Sasha', 'active'),
  (tx(205), tx(1), tx(11), 'Matusevich Matvey', 'active'),
  (tx(206), tx(1), tx(11), 'Zinchenko Mark', 'active'),
  (tx(207), tx(1), tx(11), 'Rudenko Egor', 'active'),
  (tx(208), tx(1), tx(11), 'Bagulin Misha', 'active'),
  (tx(209), tx(1), tx(11), 'Beresnev Fedor', 'active'),
  (tx(210), tx(1), tx(11), 'Starostenko Timofey', 'active'),
  (tx(211), tx(1), tx(11), 'Khitarishvili Levan', 'active'),
  (tx(212), tx(1), tx(11), 'Pankov Ivan', 'active'),
  (tx(214), tx(1), tx(10), 'Sokovets Semen', 'active'),
  (tx(215), tx(1), tx(10), 'Ishanov Sanzhar', 'active'),
  (tx(216), tx(1), tx(10), 'Yaremchuk Vova', 'active'),
  (tx(217), tx(1), tx(10), 'Malyi Ilia', 'active'),
  (tx(218), tx(1), tx(10), 'Kobylskiy Misha', 'active'),
  (tx(219), tx(1), tx(10), 'Kabanov Daniil', 'active'),
  (tx(220), tx(1), tx(10), 'Holubov Denys', 'active'),
  (tx(221), tx(1), tx(10), 'Chernyshov Peter', 'active'),
  (tx(222), tx(1), tx(10), 'Omelchenko Egor', 'active'),
  (tx(223), tx(1), tx(10), 'Rybchinskiy Daniil', 'active'),
  (tx(224), tx(1), tx(10), 'Sumarokov Seva', 'active'),
  (tx(225), tx(1), tx(10), 'Rak Dorian', 'active'),
  (tx(226), tx(1), tx(10), 'Babilua Vaso', 'active'),
  (tx(227), tx(1), tx(10), 'Kulinich Denis', 'active'),
  (tx(228), tx(1), tx(14), 'Goltsev Max', 'active'),
  (tx(229), tx(1), tx(14), 'Krivolapov Timofey', 'active'),
  (tx(230), tx(1), tx(14), 'Perebeynos Roman', 'active'),
  (tx(231), tx(1), tx(14), 'Semenov Misha', 'active'),
  (tx(232), tx(1), tx(14), 'Slepakurov Egor', 'active'),
  (tx(233), tx(1), tx(14), 'Pashkin Denis', 'active'),
  (tx(234), tx(1), tx(14), 'Kyral Dzhan', 'active'),
  (tx(235), tx(1), tx(14), 'Belich Luka', 'active'),
  (tx(236), tx(1), tx(14), 'Siachko Ilia', 'active'),
  (tx(237), tx(1), tx(14), 'Cherkasov Mikhail', 'active'),
  (tx(239), tx(1), tx(14), 'Polosin Kirill', 'active'),
  (tx(241), tx(1), tx(14), 'Kiriiak Vova', 'active'),
  (tx(242), tx(1), tx(14), 'German Georgiy', 'active'),
  (tx(243), tx(1), tx(13), 'Semenov Slava', 'active'),
  (tx(244), tx(1), tx(13), 'Degtyarenko Daniil', 'active'),
  (tx(245), tx(1), tx(13), 'Luitikov Mart', 'active'),
  (tx(246), tx(1), tx(13), 'Voronov Artem', 'active'),
  (tx(247), tx(1), tx(13), 'Vasilev Ivan', 'active'),
  (tx(248), tx(1), tx(13), 'Stulnikov Yaroslav', 'active'),
  (tx(249), tx(1), tx(13), 'Khambatov Fuad', 'active'),
  (tx(250), tx(1), tx(13), 'Eliseev Evgeniy', 'active'),
  (tx(251), tx(1), tx(13), 'Chebotarev Andrey', 'active'),
  (tx(252), tx(1), tx(13), 'Zaripov Ruslan', 'active'),
  (tx(253), tx(1), tx(13), 'Sevim Mert', 'active'),
  (tx(254), tx(1), tx(13), 'Goldenzweig Filipp', 'active'),
  (tx(256), tx(1), tx(13), 'Ugulava Sasha', 'active'),
  (tx(257), tx(1), tx(13), 'Fedorov Evgeniy', 'active'),
  (tx(258), tx(1), tx(13), 'Dvali Daniil', 'active'),
  (tx(259), tx(1), tx(13), 'Bagulin Filipp', 'active'),
  (tx(260), tx(1), tx(13), 'Pollack Veniamin', 'active'),
  (tx(261), tx(1), tx(13), 'Imnaishvili Giorgi', 'active');
insert into players (id, club_id, group_id, full_name, status) values (tx(900), tx(1), tx(13), 'Посторонний Игрок', 'active'), (tx(904), tx(1), tx(10), 'Podilchuk George', 'active'), (tx(902), tx(1), tx(11), 'Zaporozhetc Egor', 'active'), (tx(903), tx(1), tx(10), 'Siachko Vladimir', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ((select id from players where full_name = 'Kotov Rodion'), tx(21), 'test', now()), (tx(900), tx(22), 'test', now());

\set body `cat db/ops/import-winter-cups-rosters-2026.sql | awk '/^-- Сверка/{exit} {print}'`
\set rollback `cat db/ops/rollback-import-winter-cups-rosters-2026.sql | awk '/^select t.external_id/{exit} {print}'`

select is((select count(*)::int from players), 61, 'до импорта 61 игрок');
\o /dev/null
\i db/ops/readonly-import-winter-cups-rosters-2026-preview.sql
\o
select is((select count(*)::int from tournament_fees), 0, 'П1: предпросмотр ничего не записал');
select is((select sum(fee)::int from tournaments), 0, 'П1: предпросмотр не менял взнос турниров');
-- П1: поиск игроков в предпросмотре ограничен клубом (как в скрипте записи): блок 3 без проблем при одном клубе, при втором клубе с тем же именем ничего не сопоставляется
\set pvblk `awk '/^-- 3\)/{f=1;next} /^-- 4\)/{f=0} f && !/^--/ && NF' db/ops/readonly-import-winter-cups-rosters-2026-preview.sql`
create temp table pv3a as :pvblk
select is((select count(*)::int from pv3a), 0, 'П1: при одном клубе в блоке 3 нет проблемных имён');
insert into clubs (id, name) values (tx(2), 'Другой клуб');
insert into groups (id, club_id, name) values (tx(20), tx(2), 'U10-A');
insert into players (id, club_id, group_id, full_name, status) values (tx(905), tx(2), tx(20), 'Kotov Rodion', 'active');
create temp table pv3b as :pvblk
select is((select count(*)::int from pv3b), 60, 'П1: при втором клубе с тем же именем предпросмотр не сопоставляет игроков между клубами');
delete from players where id = tx(905); delete from groups where id = tx(20); delete from clubs where id = tx(2);

-- О1: игрок не найден
update players set full_name = 'Другое Имя' where full_name = 'Kotov Rodion';
select throws_like(:'body', 'импорт составов остановлен, ничего не записано:%', 'О1: не найден игрок останавливает импорт');
select is((select count(*)::int from tournament_fees), 0, 'О1: при ненайденном ничего не записано');
-- О1: неоднозначный (двое с одним именем)
update players set full_name = 'Kotov Rodion' where full_name = 'Другое Имя';
insert into players (id, club_id, group_id, full_name, status) values (tx(901), tx(1), tx(11), 'Kotov Rodion', 'active');
select throws_like(:'body', 'импорт составов остановлен, ничего не записано:%', 'О1: два игрока с одним именем останавливают импорт');
delete from players where id = tx(901);
-- О1: нет турнира
update tournaments set external_id = 'X-OTHER' where external_id = 'T26W-VAKHO-U9';
select throws_like(:'body', 'импорт составов остановлен, ничего не записано:%', 'О1: нет турнира останавливает импорт');
update tournaments set external_id = 'T26W-VAKHO-U9' where external_id = 'X-OTHER';
-- О1: взнос турнира не 0 и не 100
update tournaments set fee = 50 where external_id = 'T26W-VAKHO-U9';
select throws_like(:'body', 'импорт составов остановлен, ничего не записано:%', 'О1: взнос турнира 50 останавливает импорт');
update tournaments set fee = 0 where external_id = 'T26W-VAKHO-U9';
-- О1: уже есть строка с другой суммой
insert into tournament_fees (tournament_id, player_id, amount, paid) select t.id, p.id, 50, false from tournaments t, players p where t.external_id = 'T26W-LABUCHA-U10-A' and p.full_name = 'Kotov Rodion';
select throws_like(:'body', 'импорт составов остановлен, ничего не записано:%', 'О1: строка с другой суммой останавливает импорт');
select is((select count(*)::int from tournament_fees), 1, 'О1: чужая строка не тронута, ничего не добавлено');
delete from tournament_fees;
-- О1: уже есть корректная строка 100 и оплачено: импорт останавливается, чтобы откат не удалил то, что создал не он
insert into tournament_fees (tournament_id, player_id, amount, paid) select t.id, p.id, 100, true from tournaments t, players p where t.external_id = 'T26W-LABUCHA-U10-A' and p.full_name = 'Kotov Rodion';
select throws_like(:'body', 'импорт составов остановлен, ничего не записано:%', 'О1: уже существующая корректная строка останавливает импорт');
select is((select count(*)::int from tournament_fees), 1, 'О1: существующая строка не тронута, ничего не добавлено');
delete from tournament_fees;

-- Основной прогон
select lives_ok(:'body', 'З1: запись составов выполняется');
select is((select count(*)::int from tournament_fees), 60, 'З1: 60 строк состава');
select is((select count(*)::int from tournament_fees f join tournaments t on t.id = f.tournament_id where t.external_id = 'T26W-LABUCHA-U10-A'), 14, 'З1: Labucha U10-A 14 (с Zaporozhetc Egor и Podilchuk George)');
select is((select count(*)::int from tournament_fees f join tournaments t on t.id = f.tournament_id where t.external_id = 'T26W-LABUCHA-U13-A'), 15, 'З1: Labucha U13-A 15 (с Siachko Vladimir)');
select is((select count(*)::int from tournament_fees f join tournaments t on t.id = f.tournament_id where t.external_id = 'T26W-VAKHO-U9'), 13, 'З1: Vakho U9 13 (без Bykov, Kazintsev)');
select is((select count(*)::int from tournament_fees f join tournaments t on t.id = f.tournament_id where t.external_id = 'T26W-VAKHO-U13-B'), 18, 'З1: Vakho U13-B 18 (без Mikhaylenko)');
select is((select count(*)::int from tournament_fees where amount = 100 and paid), 60, 'З1: у всех взнос 100 и оплачено');
select is((select count(*)::int from tournaments where fee = 100), 4, 'З1: взнос четырёх турниров 100');
select is((select count(*)::int from tournament_fees f join players p on p.id = f.player_id where p.full_name in ('Broytman-Parfenov Mika', 'Goltsev Max', 'Siachko Ilia', 'Starostenko Timofey', 'Imnaishvili Giorgi', 'Krivolapov Timofey', 'Kiriiak Vova', 'Sokovets Semen', 'Luitikov Mart', 'Podilchuk George')), 10, 'З1: замены имён ov (Parfenov-Broytman, Goltcev, Sechko) нашлись');
select is((select count(*)::int from tournament_fees where player_id = tx(900)), 0, 'З1: посторонний игрок в составы не попал');
select is((select count(*)::int from tournament_payments), 0, 'З2: платежей по турнирам нет');
select is((select count(*)::int from service_payments) + (select count(*)::int from notifications) + (select count(*)::int from points_ledger) + (select count(*)::int from match_fees), 0, 'З2: нет платежей услуг, уведомлений, баллов и взносов матчей');
select is((select count(*)::int from tournament_fees where amount > 0 and not paid), 0, 'З2: неоплаченных строк (долга в кассе) нет');
select throws_like(:'body', 'импорт составов остановлен, ничего не записано:%', 'И1: повторный запуск останавливается, строки уже есть');
select is((select count(*)::int from tournament_fees), 60, 'И1: повтор ничего не добавил и не удалил');
-- В1
select as_user(tx(21));
select is((select count(*)::int from my_tournaments() where name = 'Cup'), 1, 'В1: родитель игрока из заявки видит турнир');
select as_user(tx(22));
select is((select count(*)::int from my_tournaments()), 0, 'В1: родитель постороннего игрока турниров не видит');
reset role;
-- Р1
update tournament_fees set amount = 80 where tournament_id = (select id from tournaments where external_id = 'T26W-VAKHO-U13-B') and player_id = (select id from players where full_name = 'Dvali Daniil');
select throws_like(:'rollback', 'откат остановлен, ничего не удалено:%', 'Р1: откат отказывает, если строку правили вручную');
update tournament_fees set amount = 100 where amount = 80;
-- Р1: строка, добавленная руками (игрок вне списков), и другой турнир T26W-% не затрагиваются
insert into tournament_fees (tournament_id, player_id, amount, paid) values ((select id from tournaments where external_id = 'T26W-VAKHO-U13-B'), tx(900), 100, true);
insert into tournaments (id, club_id, team, external_id, kind, name, fee, starts_on, status) values (tx(104), tx(1), 'U9', 'T26W-DECOY', 'festival', 'Decoy', 100, '2026-01-31', 'finished');
insert into tournament_fees (tournament_id, player_id, amount, paid) values (tx(104), tx(900), 100, true);
select lives_ok(:'rollback', 'Р1: откат выполняется');
select is((select count(*)::int from tournament_fees), 2, 'Р1: удалены только строки из списков, остались ручная строка и строка другого турнира');
select is((select count(*)::int from tournaments where fee = 0 and external_id <> 'T26W-DECOY'), 3, 'Р1: взнос вернулся в 0 у трёх турниров без оставшихся строк, у четвёртого с ручной строкой остался 100');
select is((select fee::int from tournaments where external_id = 'T26W-DECOY') + (select count(*)::int from tournament_fees where tournament_id = tx(104)), 101, 'Р1: другой турнир T26W-% не тронут (взнос 100 и его строка)');
delete from tournament_fees where player_id = tx(900);
delete from tournaments where id = tx(104);
update tournaments set fee = 0 where external_id = 'T26W-VAKHO-U13-B';
select is((select count(*)::int from players), 61, 'Р1: игроки не тронуты');
select lives_ok(:'body', 'Р1: после отката запись составов снова проходит');
insert into tournament_payments (tournament_id, player_id, amount, paid_on, method) select t.id, f.player_id, 10, '2026-12-10', 'cash' from tournament_fees f join tournaments t on t.id = f.tournament_id where t.external_id = 'T26W-VAKHO-U9' limit 1;
select throws_like(:'rollback', 'откат остановлен, ничего не удалено:%', 'Р1: откат отказывает при платежах по турниру');

select * from finish();
rollback;
