-- pgTAP: #1020 (0475). Перенесенная и внеплановая тренировка в календаре ребенка совпадают с календарем родителя.
-- Условия: docs/acceptance/child-calendar-moved-session-1020.md. Даты в 2099 году: 7.11 суббота, 9.11 понедельник.
begin;
create extension if not exists pgtap;
select plan(14);

create function t_id(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(1020500+n), 12, '0'))::uuid $$;
create function t_as(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', t_id(n), 'role', 'authenticated')::text, true);
end $$;
grant execute on function t_id(int), t_as(int) to authenticated;

insert into clubs (id, name) values (t_id(1), 'Клуб 1020');
insert into groups (id, club_id, name, location) values (t_id(3), t_id(1), 'U9-1020C', 'Поле группы');
insert into users (id, telegram_id, display_name, club_id, chosen_role) values
  (t_id(11), 1020511, 'Родитель', t_id(1), 'parent'), (t_id(13), 1020513, 'Ребенок', t_id(1), 'child'), (t_id(14), 1020514, 'Без привязки', t_id(1), 'child');
insert into players (id, club_id, group_id, full_name) values (t_id(20), t_id(1), t_id(3), 'Игрок');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (t_id(20), t_id(11), 'test', now());
insert into child_links (user_id, player_id) values (t_id(13), t_id(20));
insert into weekly_schedule (id, group_id, weekday, starts_at, kind, location) values
  (t_id(31), t_id(3), 6, '17:00', 'Групповая', 'Поле слота'), (t_id(32), t_id(3), 6, '20:00', 'Групповая', 'Поле слота'),
  (t_id(33), t_id(3), 1, '17:00', 'Групповая', 'Поле слота');
insert into sessions (id, group_id, starts_at, kind, class, moved_from, source_key) values
  (t_id(41), t_id(3), '2099-11-08 12:00+04', 'training', 'moved', '2099-11-07', 'T1020|moved'),
  (t_id(42), t_id(3), '2099-11-09 17:00+04', 'training', 'unscheduled', null, 'T1020|extra'),
  (t_id(43), t_id(3), '2099-11-14 17:00+04', 'training', 'regular', null, 'T1020|regular'),
  (t_id(44), t_id(3), '2099-11-16 12:00+04', 'training', 'unscheduled', null, 'T1020|extra2');
insert into schedule_day_changes (group_id, day, slot_id, new_starts, new_location, cancelled) values
  (t_id(3), '2099-11-14', t_id(32), '20:00', 'Другой зал', false), (t_id(3), '2099-11-16', t_id(33), null, null, true);

create function ev(d date) returns text language sql stable as $$
  select string_agg(concat_ws(' ', split_part(event_id, ':', 1), to_char(event_time, 'HH24:MI'), title, location, event_status), '; ' order by event_time, event_id)
  from child_calendar(d, d) where event_type = 'training' $$;
grant execute on function ev(date) to authenticated;

select t_as(13);
select is(ev('2099-11-07'), 'schedule 17:00 Тренировка перенесена на 08.11 Поле слота cancelled; schedule 20:00 Тренировка по расписанию Поле слота upcoming',
  'исходный день: первый слот перенесен, второй на месте');
select is(ev('2099-11-08'), 'session 12:00 Перенесенная тренировка (вместо 07.11) Поле группы upcoming', 'перенесенное занятие названо переносом');
select is(ev('2099-11-09'), 'schedule 17:00 Тренировка по расписанию Поле слота upcoming; session 17:00 Внеплановая тренировка Поле группы upcoming',
  'внеплановое занятие не скрывает слот расписания');
select is(ev('2099-11-14'), 'session 17:00 Групповая тренировка Поле слота upcoming; schedule 20:00 Тренировка по расписанию, место изменено Другой зал upcoming',
  'изменение второго слота не относится к тренировке первого');
select is(ev('2099-11-16'), 'session 12:00 Внеплановая тренировка Поле группы upcoming; schedule 17:00 Тренировка отменена Поле слота cancelled',
  'отмена слота не скрывает внеплановое занятие');

-- 6. совпадение с родителем
create temp table kid as select * from child_calendar('2099-11-01', '2099-11-30') where event_type = 'training';
select t_as(11);
create temp table par as select * from parent_calendar(t_id(20), '2099-11-01', '2099-11-30') where event_type = 'training';
reset role;
select is((select count(*) from ((table kid except table par) union all (table par except table kid)) x), 0::bigint, 'строки тренировок у ребенка и родителя совпадают');
select cmp_ok((select count(*) from kid), '>', 8::bigint, 'сравнение не пустое');

-- журнал не скрывает строку переноса
insert into training_log (club_id, external_id, held_on, coach, group_label, kind, starts_at, held) values (t_id(1), 'T1020|log', '2099-11-07', 'Тренер', 'U9-1020C', 'Групповая', '17:00', true);
select t_as(13);
select ok(ev('2099-11-07') like '%Тренировка перенесена на 08.11%', 'запись журнала не убирает строку переноса');
reset role;
-- отменяем перенос: день снова обычный
delete from training_log where external_id = 'T1020|log';
delete from sessions where id = t_id(41);
select t_as(13);
select is(ev('2099-11-07'), 'schedule 17:00 Тренировка по расписанию Поле слота upcoming; schedule 20:00 Тренировка по расписанию Поле слота upcoming', 'перенос удален: оба слота обычные');
select is(ev('2099-11-08'), null, 'перенос удален: лишнего занятия нет');

select t_as(14);
select throws_ok($$select ev('2099-11-07')$$, '42501', null, 'аккаунт без привязки календарь не видит');
reset role;
select ok(not has_function_privilege('authenticated', 'calendar_private.child_calendar_rows(uuid,date,date)', 'execute') and not has_function_privilege('anon', 'calendar_private.child_calendar_rows(uuid,date,date)', 'execute'), 'служебная функция закрыта');
select ok((select proconfig = array['search_path=""'] from pg_proc where oid = 'calendar_private.child_calendar_rows(uuid,date,date)'::regprocedure), 'search_path пустой');
select ok((select prosrc not like '%@TZ@%' and prosrc not like '%@D@%' from pg_proc where oid = 'calendar_private.child_calendar_rows(uuid,date,date)'::regprocedure), 'в теле не осталось шаблона пояса');
select * from finish();
rollback;
