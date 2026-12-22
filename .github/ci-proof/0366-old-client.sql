-- pgTAP: перенесённое и внеплановое занятие (#1020, 0366). Условия: docs/acceptance/session-moved-unscheduled-1020.md. Фикстуры вымышленные.
-- Даты от сегодняшнего дня по Тбилиси (T). У G1 один групповой слот в день недели W = день недели T-9 (то же у T-2, T-16, T+5, T+12).
begin;
create extension if not exists pgtap;
select plan(10);

create temp table dd as select tbilisi_day(now()) as t;
grant select on dd to public;
create or replace function pg_temp.t(n int) returns date language sql stable as $$ select t + n from dd $$;

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб'), ('00000000-0000-0000-0000-00000000c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 10201, 'Админ', true, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000c1', 10202, 'Тренер', false, null),
  ('00000000-0000-0000-0000-0000000000b1', 10203, 'Родитель', false, null),
  ('00000000-0000-0000-0000-0000000000c2', 10204, 'Тренер другого клуба', false, null);
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'G1', 'Поле 1'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c002', 'X1', null);
insert into coach_groups (user_id, group_id) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e3');
insert into weekly_schedule (group_id, weekday, starts_at, kind) values
  ('00000000-0000-0000-0000-0000000000e1', extract(isodow from pg_temp.t(-9))::int, '17:00', 'Групповая');
-- Аня платит за визит (оплата за визит с T-60), импортная (дата добавления не ограничивает)
insert into players (id, club_id, group_id, full_name, status, external_id, created_at, pay_mode, pay_mode_from) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Аня', 'active', 'KS-1020', now() - interval '200 days', 'per_visit', pg_temp.t(-60));
update player_group_history set valid_from = date '1970-01-01' where player_id = '00000000-0000-0000-0000-00000000d001';
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'v1', now());
insert into rules (club_id, code, points, explanation, active_from) values ('00000000-0000-0000-0000-00000000c001', 'attendance_present', 1, 'Тренировка', date '2020-01-01');
insert into points_rule_versions (id, club_id, effective_from, params) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c001', date '2020-01-01', jsonb_build_object(
  'training', jsonb_build_object('group', 1, 'individual', 2, 'goalkeeper', 2, 'extra', 2, 'moved_group', 1),
  'match', jsonb_build_object('played', 1, 'draw', 1, 'win', 2, 'goal', 1, 'best', 2, 'cap', 5, 'technical', 0),
  'manual', jsonb_build_object('values', jsonb_build_array(1, 2, 3), 'limits', jsonb_build_object('1', 3, '2', 2, '3', 1), 'month_cap', 10),
  'series', jsonb_build_object('thresholds', jsonb_build_array()),
  'group_benchmark', jsonb_build_object('min_size', 5),
  'enabled', jsonb_build_object('training', true, 'match', true, 'series', true, 'manual', true, 'benchmark', true)));
-- T-2: обычное занятие с отметкой; T-16: открытая пустая сессия без отметок; T+12: день отменён в «Изменить время на этот день»
insert into sessions (id, group_id, starts_at, kind, source_key, class) values
  ('00000000-0000-0000-0000-0000000005b2', '00000000-0000-0000-0000-0000000000e1', (pg_temp.t(-2) + time '17:00') at time zone 'Asia/Tbilisi', 'training', 'ATT|' || pg_temp.t(-2), 'regular'),
  ('00000000-0000-0000-0000-0000000005b3', '00000000-0000-0000-0000-0000000000e1', (pg_temp.t(-16) + time '17:00') at time zone 'Asia/Tbilisi', 'training', 'ATT|' || pg_temp.t(-16), 'regular');
insert into attendance (session_id, player_id, status, marked_by) values ('00000000-0000-0000-0000-0000000005b2', '00000000-0000-0000-0000-00000000d001', 'absent', '00000000-0000-0000-0000-0000000000c1');
insert into schedule_day_changes (group_id, day, slot_id, cancelled) select '00000000-0000-0000-0000-0000000000e1', pg_temp.t(12), id, true from weekly_schedule where group_id = '00000000-0000-0000-0000-0000000000e1';

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;
grant execute on function pg_temp.t(int) to public;


-- Old-client contract; exactly the same transactional probe before and after 0366.
insert into schedule_day_changes(group_id,day,slot_id,cancelled)
select group_id,pg_temp.t(-9),id,true from weekly_schedule where group_id='00000000-0000-0000-0000-0000000000e1';
insert into users(id,telegram_id,display_name,is_admin,club_id) values
('00000000-0000-0000-0000-0000000000a2',10205,'Локальный админ',false,'00000000-0000-0000-0000-00000000c001');
insert into location_admins(user_id,location) values ('00000000-0000-0000-0000-0000000000a2','Поле 1');
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(open_session('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-2)),'00000000-0000-0000-0000-0000000005b2'::uuid,'global admin: existing session is unchanged');
reset role;
select as_user('00000000-0000-0000-0000-0000000000c1');
select is(open_session('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-2)),'00000000-0000-0000-0000-0000000005b2'::uuid,'assigned coach: existing session is unchanged');
select throws_ok($$select open_session('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-9))$$,'P0001','training_cancelled','assigned coach: cancelled slot stays cancelled');
create temp table existing_special as select open_session_special('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-3),'12:00','unscheduled') as id;
select ok((select id is not null from existing_special),'old unscheduled wrapper returns an ID');
select is(open_session_special('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-3),'12:00','unscheduled'),(select id from existing_special),'old wrapper remains idempotent');
select is((select class || '|' || to_char(starts_at at time zone 'Asia/Tbilisi','HH24:MI') from sessions where id=(select id from existing_special)),'unscheduled|12:00','legacy special class and time preserved');
select lives_ok($$select mark_attendance('00000000-0000-0000-0000-0000000005b2', '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"}]')$$,'ordinary mark still saves');
reset role;
select as_user('00000000-0000-0000-0000-0000000000a2');
select throws_ok($$select open_session('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-2))$$,'42501',null,'local-only admin does not gain attendance rights');
reset role;
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select event_type || '|' || to_char(event_time,'HH24:MI') from parent_calendar('00000000-0000-0000-0000-00000000d001',pg_temp.t(-2),pg_temp.t(-2)) where event_id='session:' || '00000000-0000-0000-0000-0000000005b2'),'training|17:00','parent sees same ordinary calendar event');
select is((select count(*)::int from player_training_history('00000000-0000-0000-0000-00000000d001',pg_temp.t(-2),pg_temp.t(-2)) where kind='group'),1,'parent sees one ordinary history row');
reset role;
select * from finish();
rollback;
