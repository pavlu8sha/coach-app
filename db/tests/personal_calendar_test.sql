-- #987. Матчи личного календаря, включая приглашение вне группы.
begin;
create extension if not exists pgtap;
select plan(7);


create function td(n int) returns date language sql as $$ select (now() at time zone 'Asia/Tbilisi')::date + n $$;
create function ts(n int, t time) returns timestamptz language sql as $$ select ((td(n) + t) at time zone 'Asia/Tbilisi') $$;

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 9401, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000b1', 9402, 'Родитель А', false),
  ('00000000-0000-0000-0000-0000000000b2', 9403, 'Родитель Б', false),
  ('00000000-0000-0000-0000-0000000000b3', 9404, 'Родитель В', false);
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9', 'Поле U9'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000c001', 'U11', 'Поле U11'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c001', 'U13', 'Поле U13');
-- А: был в U9, переведён в U11. Б: другая семья, всегда в U9. В: другая семья, всегда в U13.
insert into players (id, club_id, group_id, full_name) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок А'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок Б'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e3', 'Игрок В');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'test', now()),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'test', now()),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000000b3', 'test', now());

-- перевод А из U9 в U11 «задним числом»: триггер ведёт историю с сегодняшнего дня, сдвигаем границу на T = сегодня - 5
update players set group_id = '00000000-0000-0000-0000-0000000000e2' where id = '00000000-0000-0000-0000-00000000d001';
-- матчи команды U11 (текущая группа А)
insert into matches (id, club_id, played_on, team, opponent, lifecycle_status, starts_at) values
  ('00000000-0000-0000-0000-0000000005b1', '00000000-0000-0000-0000-00000000c001', td(2), 'U15', 'Опубликованный', 'published', ts(2, '12:00')),
  ('00000000-0000-0000-0000-0000000005b2', '00000000-0000-0000-0000-00000000c001', td(3), 'U11', 'Черновик',       'draft',     ts(3, '12:00')),
  ('00000000-0000-0000-0000-0000000005b3', '00000000-0000-0000-0000-00000000c001', td(4), 'U11', 'Отменённый',     'cancelled', ts(4, '12:00'));
insert into matches (id, club_id, played_on, team, opponent) values
  ('00000000-0000-0000-0000-0000000005b4', '00000000-0000-0000-0000-00000000c001', td(5), 'U11', 'Старый без цикла');

insert into match_invitations(match_id,club_id,player_id)
select id,club_id,'00000000-0000-0000-0000-00000000d001' from matches where id='00000000-0000-0000-0000-0000000005b1';
insert into match_players(match_id,player_id,played,goals)
select id,'00000000-0000-0000-0000-00000000d001',opponent='Старый без цикла',0 from matches where id='00000000-0000-0000-0000-0000000005b4';

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select event_status from parent_calendar('00000000-0000-0000-0000-00000000d001', td(-10), td(6)) where event_id = 'match:00000000-0000-0000-0000-0000000005b1'), 'upcoming', '#629: опубликованный будущий матч показывается как предстоящий');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', td(-10), td(6)) where event_id = 'match:00000000-0000-0000-0000-0000000005b2'), 0, '#629: черновик родителю не виден');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', td(-10), td(6)) where event_id = 'match:00000000-0000-0000-0000-0000000005b3'), 0, '#629: отменённый матч не возвращается');
select is((select event_status from parent_calendar('00000000-0000-0000-0000-00000000d001', td(-10), td(6)) where event_id = 'match:00000000-0000-0000-0000-0000000005b4'), 'upcoming', '#629: старый матч без жизненного цикла (legacy) показывается как раньше');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', td(-10), td(6)) where event_type = 'match'), 2, '#629: из четырёх матчей возвращаются только published и legacy');
reset role;
update match_invitations set response='no',responded_at=now() where match_id='00000000-0000-0000-0000-0000000005b1';
set local role authenticated;
select is((select count(*) from parent_calendar('00000000-0000-0000-0000-00000000d001',td(-10),td(6)) where event_type='match'),2::bigint,'#987 отказ сохраняет приглашение');
reset role;
update match_invitations set status='removed',removed_at=now() where match_id='00000000-0000-0000-0000-0000000005b1';
update match_players set played=false where match_id='00000000-0000-0000-0000-0000000005b4';
set local role authenticated;
select is((select count(*) from parent_calendar('00000000-0000-0000-0000-00000000d001',td(-10),td(6)) where event_type='match'),0::bigint,'#987 отзыв, команда и строка без игры не дают доступ');
select * from finish();
rollback;
