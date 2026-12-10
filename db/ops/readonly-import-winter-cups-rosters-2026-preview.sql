-- ТОЛЬКО ЧТЕНИЕ. Предпросмотр записи составов зимних кубков 2026 (условия: docs/acceptance/import-winter-cups-rosters-2026-2026-12-10.md).
-- Запускать блоки по очереди; ничего не пишет. Поле name_db уже учитывает замены из ov скрипта записи.

-- 0) Клубы: нужен ровно один (как в скрипте записи); иначе сопоставление ниже ничего не найдёт и запись остановится.
select count(*) as clubs, case when count(*) = 1 then 'ok' else 'ОШИБКА: нужен ровно один клуб' end as status from clubs;

-- 1) Турниры: должны быть 4 строки (запись из import-winter-cups-2026.sql); взнос 0 (или уже 100 при повторе).
select t.external_id, t.team, t.name, t.kind, t.status, t.fee,
       (select count(*) from tournament_fees f where f.tournament_id = t.id) as roster_now,
       (select count(*) from tournament_payments p where p.tournament_id = t.id) as payments_now
  from tournaments t where t.external_id like 'T26W-%' order by t.external_id;

-- 2) 60 игроков из списков: сколько нашлось по точному имени (нужно ровно 1 в колонке found), группа и статус.
with src(t, n, name_in, name_db) as (values
  ('T26W-LABUCHA-U10-A', 1, 'Kotov Rodion', 'Kotov Rodion'),
  ('T26W-LABUCHA-U10-A', 2, 'Dialameh Kian', 'Dialameh Kian'),
  ('T26W-LABUCHA-U10-A', 3, 'Parfenov-Broytman Mika', 'Broytman-Parfenov Mika'),
  ('T26W-LABUCHA-U10-A', 4, 'Livenskiy Sasha', 'Livenskiy Sasha'),
  ('T26W-LABUCHA-U10-A', 5, 'Matusevich Matvey', 'Matusevich Matvey'),
  ('T26W-LABUCHA-U10-A', 6, 'Zinchenko Mark', 'Zinchenko Mark'),
  ('T26W-LABUCHA-U10-A', 7, 'Rudenko Egor', 'Rudenko Egor'),
  ('T26W-LABUCHA-U10-A', 8, 'Bagulin Misha', 'Bagulin Misha'),
  ('T26W-LABUCHA-U10-A', 9, 'Beresnev Fedor', 'Beresnev Fedor'),
  ('T26W-LABUCHA-U10-A', 10, 'Starostenko Tima', 'Starostenko Timofey'),
  ('T26W-LABUCHA-U10-A', 11, 'Khitarishvili Levan', 'Khitarishvili Levan'),
  ('T26W-LABUCHA-U10-A', 12, 'Pankov Ivan', 'Pankov Ivan'),
  ('T26W-LABUCHA-U10-A', 13, 'Poilchuk George', 'Podilchuk George'),
  ('T26W-LABUCHA-U10-A', 14, 'Zaporozhetc Egor', 'Zaporozhetc Egor'),
  ('T26W-LABUCHA-U13-A', 1, 'Sokovetc Sema', 'Sokovets Semen'),
  ('T26W-LABUCHA-U13-A', 2, 'Ishanov Sanzhar', 'Ishanov Sanzhar'),
  ('T26W-LABUCHA-U13-A', 3, 'Yaremchuk Vova', 'Yaremchuk Vova'),
  ('T26W-LABUCHA-U13-A', 4, 'Malyi Ilia', 'Malyi Ilia'),
  ('T26W-LABUCHA-U13-A', 5, 'Kobylskiy Misha', 'Kobylskiy Misha'),
  ('T26W-LABUCHA-U13-A', 6, 'Kabanov Daniil', 'Kabanov Daniil'),
  ('T26W-LABUCHA-U13-A', 7, 'Holubov Denys', 'Holubov Denys'),
  ('T26W-LABUCHA-U13-A', 8, 'Chernyshov Peter', 'Chernyshov Peter'),
  ('T26W-LABUCHA-U13-A', 9, 'Omelchenko Egor', 'Omelchenko Egor'),
  ('T26W-LABUCHA-U13-A', 10, 'Rybchinskiy Daniil', 'Rybchinskiy Daniil'),
  ('T26W-LABUCHA-U13-A', 11, 'Sumarokov Seva', 'Sumarokov Seva'),
  ('T26W-LABUCHA-U13-A', 12, 'Rak Dorian', 'Rak Dorian'),
  ('T26W-LABUCHA-U13-A', 13, 'Babilua Vaso', 'Babilua Vaso'),
  ('T26W-LABUCHA-U13-A', 14, 'Kulinich Denis', 'Kulinich Denis'),
  ('T26W-LABUCHA-U13-A', 15, 'Siachko Vladimir', 'Siachko Vladimir'),
  ('T26W-VAKHO-U9', 1, 'Goltcev Max', 'Goltsev Max'),
  ('T26W-VAKHO-U9', 2, 'Krivopalov Timofey', 'Krivolapov Timofey'),
  ('T26W-VAKHO-U9', 3, 'Perebeynos Roman', 'Perebeynos Roman'),
  ('T26W-VAKHO-U9', 4, 'Semenov Misha', 'Semenov Misha'),
  ('T26W-VAKHO-U9', 5, 'Slepakurov Egor', 'Slepakurov Egor'),
  ('T26W-VAKHO-U9', 6, 'Pashkin Denis', 'Pashkin Denis'),
  ('T26W-VAKHO-U9', 7, 'Kyral Dzhan', 'Kyral Dzhan'),
  ('T26W-VAKHO-U9', 8, 'Belich Luka', 'Belich Luka'),
  ('T26W-VAKHO-U9', 9, 'Sechko Ilia', 'Siachko Ilia'),
  ('T26W-VAKHO-U9', 10, 'Cherkasov Mikhail', 'Cherkasov Mikhail'),
  ('T26W-VAKHO-U9', 12, 'Polosin Kirill', 'Polosin Kirill'),
  ('T26W-VAKHO-U9', 14, 'Kiriyak Vova', 'Kiriiak Vova'),
  ('T26W-VAKHO-U9', 15, 'German Georgiy', 'German Georgiy'),
  ('T26W-VAKHO-U13-B', 1, 'Semenov Slava', 'Semenov Slava'),
  ('T26W-VAKHO-U13-B', 2, 'Degtyarenko Daniil', 'Degtyarenko Daniil'),
  ('T26W-VAKHO-U13-B', 3, 'Lutikov Mart', 'Luitikov Mart'),
  ('T26W-VAKHO-U13-B', 4, 'Voronov Artem', 'Voronov Artem'),
  ('T26W-VAKHO-U13-B', 5, 'Vasilev Ivan', 'Vasilev Ivan'),
  ('T26W-VAKHO-U13-B', 6, 'Stulnikov Yaroslav', 'Stulnikov Yaroslav'),
  ('T26W-VAKHO-U13-B', 7, 'Khambatov Fuad', 'Khambatov Fuad'),
  ('T26W-VAKHO-U13-B', 8, 'Eliseev Evgeniy', 'Eliseev Evgeniy'),
  ('T26W-VAKHO-U13-B', 9, 'Chebotarev Andrey', 'Chebotarev Andrey'),
  ('T26W-VAKHO-U13-B', 10, 'Zaripov Ruslan', 'Zaripov Ruslan'),
  ('T26W-VAKHO-U13-B', 11, 'Sevim Mert', 'Sevim Mert'),
  ('T26W-VAKHO-U13-B', 12, 'Goldenzweig Filipp', 'Goldenzweig Filipp'),
  ('T26W-VAKHO-U13-B', 14, 'Ugulava Sasha', 'Ugulava Sasha'),
  ('T26W-VAKHO-U13-B', 15, 'Fedorov Evgeniy', 'Fedorov Evgeniy'),
  ('T26W-VAKHO-U13-B', 16, 'Dvali Daniil', 'Dvali Daniil'),
  ('T26W-VAKHO-U13-B', 17, 'Bagulin Filipp', 'Bagulin Filipp'),
  ('T26W-VAKHO-U13-B', 18, 'Pollack Veniamin', 'Pollack Veniamin'),
  ('T26W-VAKHO-U13-B', 19, 'Imnaishvili George', 'Imnaishvili Giorgi'))
select s.t, s.n, s.name_in, s.name_db, count(p.id) as found, string_agg(g.name || ' / ' || p.status, '; ') as group_status
  from src s left join players p on lower(btrim(p.full_name)) = lower(btrim(s.name_db)) and p.club_id = (select c.id from clubs c where (select count(*) from clubs) = 1) left join groups g on g.id = p.group_id
 group by s.t, s.n, s.name_in, s.name_db order by s.t, s.n;

-- 3) Только те, кого нужно разобрать: не нашлись или найдены неоднозначно, с похожими именами по первым четырём буквам.
with src(t, n, name_in, name_db) as (values
  ('T26W-LABUCHA-U10-A', 1, 'Kotov Rodion', 'Kotov Rodion'),
  ('T26W-LABUCHA-U10-A', 2, 'Dialameh Kian', 'Dialameh Kian'),
  ('T26W-LABUCHA-U10-A', 3, 'Parfenov-Broytman Mika', 'Broytman-Parfenov Mika'),
  ('T26W-LABUCHA-U10-A', 4, 'Livenskiy Sasha', 'Livenskiy Sasha'),
  ('T26W-LABUCHA-U10-A', 5, 'Matusevich Matvey', 'Matusevich Matvey'),
  ('T26W-LABUCHA-U10-A', 6, 'Zinchenko Mark', 'Zinchenko Mark'),
  ('T26W-LABUCHA-U10-A', 7, 'Rudenko Egor', 'Rudenko Egor'),
  ('T26W-LABUCHA-U10-A', 8, 'Bagulin Misha', 'Bagulin Misha'),
  ('T26W-LABUCHA-U10-A', 9, 'Beresnev Fedor', 'Beresnev Fedor'),
  ('T26W-LABUCHA-U10-A', 10, 'Starostenko Tima', 'Starostenko Timofey'),
  ('T26W-LABUCHA-U10-A', 11, 'Khitarishvili Levan', 'Khitarishvili Levan'),
  ('T26W-LABUCHA-U10-A', 12, 'Pankov Ivan', 'Pankov Ivan'),
  ('T26W-LABUCHA-U10-A', 13, 'Poilchuk George', 'Podilchuk George'),
  ('T26W-LABUCHA-U10-A', 14, 'Zaporozhetc Egor', 'Zaporozhetc Egor'),
  ('T26W-LABUCHA-U13-A', 1, 'Sokovetc Sema', 'Sokovets Semen'),
  ('T26W-LABUCHA-U13-A', 2, 'Ishanov Sanzhar', 'Ishanov Sanzhar'),
  ('T26W-LABUCHA-U13-A', 3, 'Yaremchuk Vova', 'Yaremchuk Vova'),
  ('T26W-LABUCHA-U13-A', 4, 'Malyi Ilia', 'Malyi Ilia'),
  ('T26W-LABUCHA-U13-A', 5, 'Kobylskiy Misha', 'Kobylskiy Misha'),
  ('T26W-LABUCHA-U13-A', 6, 'Kabanov Daniil', 'Kabanov Daniil'),
  ('T26W-LABUCHA-U13-A', 7, 'Holubov Denys', 'Holubov Denys'),
  ('T26W-LABUCHA-U13-A', 8, 'Chernyshov Peter', 'Chernyshov Peter'),
  ('T26W-LABUCHA-U13-A', 9, 'Omelchenko Egor', 'Omelchenko Egor'),
  ('T26W-LABUCHA-U13-A', 10, 'Rybchinskiy Daniil', 'Rybchinskiy Daniil'),
  ('T26W-LABUCHA-U13-A', 11, 'Sumarokov Seva', 'Sumarokov Seva'),
  ('T26W-LABUCHA-U13-A', 12, 'Rak Dorian', 'Rak Dorian'),
  ('T26W-LABUCHA-U13-A', 13, 'Babilua Vaso', 'Babilua Vaso'),
  ('T26W-LABUCHA-U13-A', 14, 'Kulinich Denis', 'Kulinich Denis'),
  ('T26W-LABUCHA-U13-A', 15, 'Siachko Vladimir', 'Siachko Vladimir'),
  ('T26W-VAKHO-U9', 1, 'Goltcev Max', 'Goltsev Max'),
  ('T26W-VAKHO-U9', 2, 'Krivopalov Timofey', 'Krivolapov Timofey'),
  ('T26W-VAKHO-U9', 3, 'Perebeynos Roman', 'Perebeynos Roman'),
  ('T26W-VAKHO-U9', 4, 'Semenov Misha', 'Semenov Misha'),
  ('T26W-VAKHO-U9', 5, 'Slepakurov Egor', 'Slepakurov Egor'),
  ('T26W-VAKHO-U9', 6, 'Pashkin Denis', 'Pashkin Denis'),
  ('T26W-VAKHO-U9', 7, 'Kyral Dzhan', 'Kyral Dzhan'),
  ('T26W-VAKHO-U9', 8, 'Belich Luka', 'Belich Luka'),
  ('T26W-VAKHO-U9', 9, 'Sechko Ilia', 'Siachko Ilia'),
  ('T26W-VAKHO-U9', 10, 'Cherkasov Mikhail', 'Cherkasov Mikhail'),
  ('T26W-VAKHO-U9', 12, 'Polosin Kirill', 'Polosin Kirill'),
  ('T26W-VAKHO-U9', 14, 'Kiriyak Vova', 'Kiriiak Vova'),
  ('T26W-VAKHO-U9', 15, 'German Georgiy', 'German Georgiy'),
  ('T26W-VAKHO-U13-B', 1, 'Semenov Slava', 'Semenov Slava'),
  ('T26W-VAKHO-U13-B', 2, 'Degtyarenko Daniil', 'Degtyarenko Daniil'),
  ('T26W-VAKHO-U13-B', 3, 'Lutikov Mart', 'Luitikov Mart'),
  ('T26W-VAKHO-U13-B', 4, 'Voronov Artem', 'Voronov Artem'),
  ('T26W-VAKHO-U13-B', 5, 'Vasilev Ivan', 'Vasilev Ivan'),
  ('T26W-VAKHO-U13-B', 6, 'Stulnikov Yaroslav', 'Stulnikov Yaroslav'),
  ('T26W-VAKHO-U13-B', 7, 'Khambatov Fuad', 'Khambatov Fuad'),
  ('T26W-VAKHO-U13-B', 8, 'Eliseev Evgeniy', 'Eliseev Evgeniy'),
  ('T26W-VAKHO-U13-B', 9, 'Chebotarev Andrey', 'Chebotarev Andrey'),
  ('T26W-VAKHO-U13-B', 10, 'Zaripov Ruslan', 'Zaripov Ruslan'),
  ('T26W-VAKHO-U13-B', 11, 'Sevim Mert', 'Sevim Mert'),
  ('T26W-VAKHO-U13-B', 12, 'Goldenzweig Filipp', 'Goldenzweig Filipp'),
  ('T26W-VAKHO-U13-B', 14, 'Ugulava Sasha', 'Ugulava Sasha'),
  ('T26W-VAKHO-U13-B', 15, 'Fedorov Evgeniy', 'Fedorov Evgeniy'),
  ('T26W-VAKHO-U13-B', 16, 'Dvali Daniil', 'Dvali Daniil'),
  ('T26W-VAKHO-U13-B', 17, 'Bagulin Filipp', 'Bagulin Filipp'),
  ('T26W-VAKHO-U13-B', 18, 'Pollack Veniamin', 'Pollack Veniamin'),
  ('T26W-VAKHO-U13-B', 19, 'Imnaishvili George', 'Imnaishvili Giorgi'))
select s.t, s.name_in, count(p.id) as found,
       (select string_agg(q.full_name || ' (' || coalesce(gq.name, 'без группы') || ', ' || q.status || ')', '; ')
          from players q left join groups gq on gq.id = q.group_id where lower(left(q.full_name, 4)) = lower(left(s.name_db, 4)) and q.club_id = (select c.id from clubs c where (select count(*) from clubs) = 1)) as similar
  from src s left join players p on lower(btrim(p.full_name)) = lower(btrim(s.name_db)) and p.club_id = (select c.id from clubs c where (select count(*) from clubs) = 1)
 group by s.t, s.n, s.name_in, s.name_db having count(p.id) <> 1 order by s.t, s.n;

-- 4) Бомбардиры матчей этих турниров, которых нет в заявке (для информации; скрипт записи их в заявку НЕ добавляет).
select t.external_id, p.full_name, sum(mp.goals) as goals
  from match_players mp join matches m on m.id = mp.match_id join tournaments t on t.id = m.tournament_id join players p on p.id = mp.player_id
 where t.external_id like 'T26W-%' and not exists (select 1 from tournament_fees f where f.tournament_id = t.id and f.player_id = p.id)
 group by t.external_id, p.full_name order by t.external_id, p.full_name;
