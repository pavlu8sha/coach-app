-- pgTAP: календарь родителя показывает матч, только если ребёнок приглашён или играл (миграция 0353).
-- Условия: docs/acceptance/parent-calendar-match-invited-only.md. Фикстуры вымышленные.
-- Случай из жизни: матч команды U13, приглашена часть группы U13-C; остальные родители матч видеть не должны.
begin;
create extension if not exists pgtap;
select plan(14);

create function mi_id(n int) returns uuid language sql immutable as
$$ select ('00000000-0000-0000-0000-' || lpad(to_hex(353000+n), 12, '0'))::uuid $$;
create function mi_td(n int) returns date language sql as $$ select (now() at time zone 'Asia/Tbilisi')::date + n $$;
create function mi_user(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', mi_id(n), 'role', 'authenticated')::text, true);
end $$;
grant execute on function mi_id(int), mi_td(int), mi_user(int) to authenticated;
create function mi_cnt(player int, match int) returns bigint language sql stable as $$
  select count(*) from parent_calendar(mi_id(player), mi_td(-5), mi_td(10)) where event_id = 'match:' || mi_id(match)
$$;
grant execute on function mi_cnt(int, int) to authenticated;

insert into clubs (id, name) values (mi_id(1), 'Клуб #353'), (mi_id(2), 'Другой клуб #353');
insert into groups (id, club_id, name) values (mi_id(3), mi_id(1), 'U13-C'), (mi_id(4), mi_id(1), 'U13-A');
insert into users (id, telegram_id, display_name, club_id, is_admin) values
  (mi_id(10), 353010, 'Родитель приглашённого', mi_id(1), false),
  (mi_id(11), 353011, 'Родитель неприглашённого', mi_id(1), false),
  (mi_id(12), 353012, 'Родитель из группы без буквы', mi_id(1), false);
insert into players (id, club_id, group_id, full_name) values
  (mi_id(20), mi_id(1), mi_id(3), 'Приглашённый Игрок'),
  (mi_id(21), mi_id(1), mi_id(3), 'Неприглашённый Игрок'),
  (mi_id(22), mi_id(1), mi_id(4), 'Игрок группы U13-A');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (mi_id(20), mi_id(10), 'test', now()), (mi_id(21), mi_id(11), 'test', now()), (mi_id(22), mi_id(12), 'test', now());

-- команда матча «U13» совпадает с названиями групп U13-C и U13-A без буквы (старый путь показа по команде)
insert into matches (id, club_id, played_on, team, opponent, lifecycle_status, starts_at) values
  (mi_id(30), mi_id(1), mi_td(1), 'U13', 'FC Tbilisi 2025', 'published', ((mi_td(1) + time '10:50') at time zone 'Asia/Tbilisi')),
  (mi_id(31), mi_id(1), mi_td(2), 'U13-C', 'Точное имя группы', 'published', ((mi_td(2) + time '11:00') at time zone 'Asia/Tbilisi')),
  (mi_id(32), mi_id(1), mi_td(3), 'U13', 'Приглашение снято', 'published', ((mi_td(3) + time '11:00') at time zone 'Asia/Tbilisi')),
  (mi_id(33), mi_id(1), mi_td(4), 'U13', 'Отказ семьи', 'published', ((mi_td(4) + time '11:00') at time zone 'Asia/Tbilisi'));
insert into matches (id, club_id, played_on, team, opponent) values
  (mi_id(34), mi_id(1), mi_td(5), 'U13', 'Старый матч без приглашений');
insert into match_invitations (match_id, club_id, player_id, status) values
  (mi_id(30), mi_id(1), mi_id(20), 'invited'),
  (mi_id(31), mi_id(1), mi_id(20), 'invited'),
  (mi_id(32), mi_id(1), mi_id(20), 'removed'),
  (mi_id(33), mi_id(1), mi_id(20), 'invited');
update match_invitations set response = 'no', responded_at = now() where match_id = mi_id(33) and player_id = mi_id(20);

select mi_user(10);
select is(mi_cnt(20, 30), 1::bigint, 'приглашённый ребёнок видит матч');
select is(mi_cnt(20, 31), 1::bigint, 'приглашённый видит и матч с точным названием группы');
select is(mi_cnt(20, 32), 0::bigint, 'снятое приглашение скрывает матч');
select is(mi_cnt(20, 33), 1::bigint, 'отказ семьи не скрывает матч: приглашение действует');
select is(mi_cnt(20, 34), 0::bigint, 'старый матч команды без приглашения и без игры не показывается');
select is((select event_status from parent_calendar(mi_id(20), mi_td(-5), mi_td(10)) where event_id = 'match:' || mi_id(30)), 'upcoming', 'статус предстоящего матча прежний');

select mi_user(11);
select is(mi_cnt(21, 30), 0::bigint, 'ребёнок той же группы без приглашения матч не видит (случай со скриншота)');
select is(mi_cnt(21, 31), 0::bigint, 'совпадение команды с названием группы матч не открывает');
select is(mi_cnt(21, 34), 0::bigint, 'неприглашённый не видит и старый матч команды');

select mi_user(12);
select is(mi_cnt(22, 30), 0::bigint, 'группа U13-A: совпадение с командой «U13» без приглашения матч не открывает');

-- отметка «играл» открывает матч и без приглашения; другой клуб матч не открывает
reset role;
insert into match_players (match_id, player_id, played, goals) values (mi_id(34), mi_id(21), true, 0);
insert into matches (id, club_id, played_on, team, opponent, lifecycle_status, starts_at) values
  (mi_id(35), mi_id(2), mi_td(1), 'U13', 'Матч другого клуба', 'published', ((mi_td(1) + time '12:00') at time zone 'Asia/Tbilisi')),
  -- из #1187: приглашение на матч чужой команды (U15) открывает матч
  (mi_id(36), mi_id(1), mi_td(6), 'U15', 'Приглашение вне группы', 'published', ((mi_td(6) + time '12:00') at time zone 'Asia/Tbilisi'));
insert into match_invitations (match_id, club_id, player_id) values (mi_id(36), mi_id(1), mi_id(21));
select mi_user(11);
select is(mi_cnt(21, 34), 1::bigint, 'ребёнок с отметкой «играл» видит матч без приглашения');
select is((select attendance_status from parent_calendar(mi_id(21), mi_td(-5), mi_td(10)) where event_id = 'match:' || mi_id(34)), 'played', 'отметка посещения «играл» сохранена');
select is(mi_cnt(21, 35), 0::bigint, 'матч другого клуба не показывается');
select is(mi_cnt(21, 36), 1::bigint, 'приглашение на матч другой команды клуба показывает матч (#1187)');

select * from finish();
rollback;
