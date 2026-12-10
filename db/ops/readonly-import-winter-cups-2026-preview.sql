-- ТОЛЬКО ЧТЕНИЕ. Предпросмотр импорта зимних кубков 2026 (условия приёмки: docs/acceptance/import-winter-cups-2026-2026-12-10.md).
-- Запускать блоки по очереди; ничего не пишет.

-- 1) Группы: U13-A, U10-A, U13-B обязательны; для команды U9 нужна хотя бы одна из U9-A/U9-B (отдельной группы «U9» может не быть).
select g.name, count(p.id) filter (where p.status = 'active') as active_players, count(p.id) as all_players
  from groups g left join players p on p.group_id = g.id
 where g.name in ('U13-A', 'U10-A', 'U9', 'U13-B', 'U9-A', 'U9-B')
 group by g.name order by g.name;

-- 2) Бомбардиры (12 фамилий): кандидаты в игроки. Скрипт записи берёт только кандидатов с in_team_group = true (для U9 это U9-A и U9-B);
--    игрок из другой группы допускается лишь для явного списка fb в скрипте (сейчас только U10-A|Khitarishvili) или через ov. 22 строки составов будут записаны. Нужно ровно один кандидат на строку.
with sc(team, surname, rx, n_matches, goals) as (values
  ('U13-A', 'Yaremchuk', 'yarem', 1, 2), ('U13-A', 'Kabanov', 'kaban', 1, 1), ('U13-A', 'Omelchenko', 'omel', 1, 1), ('U13-A', 'Sechko', 'se?chko|siachko|sia?chk', 1, 1),
  ('U10-A', 'Kotov', 'kotov', 3, 6), ('U10-A', 'Matusevich', 'matus', 4, 6), ('U10-A', 'Parfenov', 'parfen', 4, 6), ('U10-A', 'Khitarishvili', 'k?hitar', 2, 2),
  ('U10-A', 'Zaporozhets', 'zaporozhet', 1, 1), ('U10-A', 'Dialameh', 'dial|dilam', 2, 2), ('U9', 'Kyral', 'kyral|kiral', 1, 1), ('U9', 'Goltsev', 'gol[tc]', 1, 1))
select sc.team, sc.surname, sc.n_matches as matches_in_list, sc.goals,
       p.full_name, g.name as player_group, p.status, p.birth_date, (g.name = sc.team or g.name like sc.team || '-%') as in_team_group,
       count(*) over (partition by sc.team, sc.surname) as candidates
  from sc left join players p on p.full_name ~* ('(^|[\s-])(' || sc.rx || ')') left join groups g on g.id = p.group_id
 order by sc.team, sc.surname, in_team_group desc nulls last, p.full_name;

-- 3) Матчи, которые уже есть в базе на те же команды и даты (ожидается 0 строк).
select m.id, m.team, m.played_on, m.opponent, m.goals_for, m.goals_against, m.external_id
  from matches m
 where (m.team, m.played_on) in (values ('U13-A', date '2026-01-17'), ('U13-A', date '2026-01-31'), ('U13-A', date '2026-02-01'),
   ('U10-A', date '2026-01-31'), ('U10-A', date '2026-02-01'), ('U10-A', date '2026-02-07'), ('U10-A', date '2026-02-08'), ('U10-A', date '2026-02-12'), ('U10-A', date '2026-02-14'),
   ('U9', date '2026-02-01'), ('U9', date '2026-02-08'), ('U9', date '2026-02-15'),
   ('U13-B', date '2026-01-31'), ('U13-B', date '2026-02-07'), ('U13-B', date '2026-02-15'));

-- 4) Уже импортированное (ожидается 0 и 0; при повторе скрипт пропустит существующее).
select (select count(*) from tournaments where external_id like 'T26W-%') as tournaments_imported,
       (select count(*) from matches where external_id like 'T26W-%') as matches_imported,
       (select count(*) from matches where played_on between '2026-01-01' and '2026-02-28') as matches_in_jan_feb_all;

-- 5) Поиск игрока, которого не нашли по фамилии из таблицы (подставьте часть фамилии/имени).
select p.id, p.full_name, g.name as player_group, p.status, p.birth_date
  from players p left join groups g on g.id = p.group_id
 where p.full_name ~* 'par[fph]|farf|парф'
 order by p.full_name;
