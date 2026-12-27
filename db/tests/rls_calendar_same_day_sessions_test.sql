-- pgTAP: #1019 (0474). Две тренировки одной группы в один день в календарях родителя и ребенка.
-- Условия: docs/acceptance/calendar-same-day-sessions-1019.md
begin;
create extension if not exists pgtap;
select plan(31);

create function t_id(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(1019500+n), 12, '0'))::uuid $$;
create function td(n int) returns date language sql stable as $$ select (now() at time zone 'Asia/Tbilisi')::date + n $$;
create function t_as(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', t_id(n), 'role', 'authenticated')::text, true);
end $$;
grant execute on function t_id(int), td(int), t_as(int) to authenticated;

insert into clubs (id, name) values (t_id(1), 'Клуб 1019');
insert into groups (id, club_id, name, location) values (t_id(3), t_id(1), 'U9-1019D', 'Поле');
insert into users (id, telegram_id, display_name, club_id, chosen_role) values
  (t_id(11), 1019511, 'Родитель', t_id(1), 'parent'), (t_id(12), 1019512, 'Чужой', t_id(1), 'parent'), (t_id(13), 1019513, 'Ребенок', t_id(1), 'child');
insert into players (id, club_id, group_id, full_name) values (t_id(20), t_id(1), t_id(3), 'Игрок');
update player_group_history set valid_from = td(-60) where player_id = t_id(20);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (t_id(20), t_id(11), 'test', now());
insert into child_links (user_id, player_id) values (t_id(13), t_id(20));

insert into sessions (group_id, starts_at, kind, class, source_key) select t_id(3), (td(d) + st) at time zone 'Asia/Tbilisi', 'training', c, 'T1019|' || d || st from (values
  (-10, time '17:00', 'regular'),   -- своя запись 17:00 и вторая 20:00
  (-11, time '17:00', 'regular'),   -- только запись 18:30: время поправили
  (-12, time '17:00', 'regular'),   -- запись без времени
  (-13, time '17:00', 'regular'),   -- вратарская 20:00
  (-14, time '17:00', 'regular'), (-14, time '20:00', 'regular'),
  (-15, time '17:00', 'regular'),   -- вратарская в то же время
  (-16, time '12:00', 'unscheduled'), -- особое занятие и запись 17:00
  (-17, time '12:00', 'unscheduled')  -- особое занятие и его же запись
) v(d, st, c);
insert into training_log (club_id, external_id, held_on, coach, location, group_label, kind, starts_at, held)
select t_id(1), 'T1019|' || d || coalesce(st::text, '-') || k || coach, td(d), coach, 'Поле', 'U9-1019D', k, st, held from (values
  (-10, 'Групповая',  time '17:00', 'Дима', true), (-10, 'Групповая', time '20:00', 'Дима', true), (-10, 'Групповая', time '20:00', 'Павел', true),
  (-11, 'Групповая',  time '18:30', 'Дима', true),
  (-12, 'Групповая',  null,         'Дима', true),
  (-13, 'Вратарская', time '20:00', 'Дима', true),
  (-14, 'Групповая',  time '17:00', 'Дима', true), (-14, 'Групповая', time '20:00', 'Дима', true),
  (-15, 'Вратарская', time '17:00', 'Дима', true),
  (-16, 'Групповая',  time '17:00', 'Дима', true),
  (-17, 'Групповая',  time '12:00', 'Дима', true)
) v(d, k, st, coach, held);

-- второй клуб с группой того же названия и своей тренировкой в те же дни
insert into clubs (id, name) values (t_id(2), 'Другой клуб 1019');
insert into groups (id, club_id, name, location) values (t_id(4), t_id(2), 'U9-1019D', 'Чужое поле');
insert into users (id, telegram_id, display_name, club_id, chosen_role) values (t_id(14), 1019514, 'Родитель другого клуба', t_id(2), 'parent');
insert into players (id, club_id, group_id, full_name) values (t_id(21), t_id(2), t_id(4), 'Игрок другого клуба');
update player_group_history set valid_from = td(-60) where player_id = t_id(21);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (t_id(21), t_id(14), 'test', now());
insert into training_log (club_id, external_id, held_on, coach, location, group_label, kind, starts_at, held)
  values (t_id(2), 'T1019|other', td(-10), 'Дима', 'Чужое поле', 'U9-1019D', 'Групповая', '19:00', true);

create temp table legacy_expected as
  select jsonb_agg(jsonb_build_array('session:' || s.id, td(-14), (s.starts_at at time zone 'Asia/Tbilisi')::time, 'training', 'Групповая тренировка', 'Поле', 'past', null) order by s.starts_at) as j
  from sessions s where s.source_key like 'T1019|-14%';
grant select on legacy_expected to authenticated;

-- «Источник время» всех тренировок дня
create function pday(n int) returns text language sql stable as $$
  select string_agg(split_part(event_id, ':', 1) || ' ' || coalesce(to_char(event_time, 'HH24:MI'), '-'), ', ' order by event_time nulls last, event_id)
  from parent_calendar(t_id(20), td(n), td(n)) where event_type = 'training' $$;
create function cday(n int) returns text language sql stable as $$
  select string_agg(split_part(event_id, ':', 1) || ' ' || coalesce(to_char(event_time, 'HH24:MI'), '-'), ', ' order by event_time nulls last, event_id)
  from child_calendar(td(n), td(n)) where event_type = 'training' $$;
grant execute on function pday(int), cday(int) to authenticated;

select t_as(11);
select is(pday(-10), 'session 17:00, training-log 20:00', 'родитель: видны обе тренировки дня, каждая один раз');
select is((select count(*)::int from parent_calendar(t_id(20), td(-10), td(-10)) where event_type = 'training'), 2, '[public.parent_calendar(uuid,date,date)] direct');
-- прежний клиент: те же восемь колонок, id тренировок с отметками и их статус
select is((select jsonb_agg(jsonb_build_array(event_id, event_date, event_time, event_type, title, location, event_status, attendance_status) order by event_time) from parent_calendar(t_id(20), td(-14), td(-14))),
  (select j from legacy_expected), '[public.parent_calendar(uuid,date,date)] legacy');
select is(pday(-11), 'session 17:00', 'родитель: единственная запись с другим временем считается той же тренировкой');
select is(pday(-12), 'session 17:00', 'родитель: запись без времени не дублирует тренировку');
select is(pday(-13), 'session 17:00, training-log 20:00', 'родитель: вратарская в другое время видна рядом с групповой');
select is(pday(-14), 'session 17:00, session 20:00', 'родитель: две тренировки с отметками, записи журнала их не дублируют');
select is(pday(-15), 'session 17:00', 'родитель: вратарская в то же время: прежнее поведение');
select is(pday(-16), 'session 12:00, training-log 17:00', 'родитель: внеплановое занятие не скрывает обычное');
select is(pday(-17), 'session 12:00', 'родитель: внеплановое занятие не дублируется своей записью');
select t_as(13);
select is(cday(-10), 'session 17:00, training-log 20:00', 'ребенок: видны обе тренировки дня');
select is(cday(-11), 'session 17:00', 'ребенок: время поправили в журнале: одна тренировка');
select is(cday(-12), 'session 17:00', 'ребенок: запись без времени не дублирует');
select is(cday(-13), 'session 17:00', 'ребенок: вратарская из журнала по-прежнему не показывается');
select is(cday(-14), 'session 17:00, session 20:00', 'ребенок: две тренировки без дублей');
select is(cday(-16), 'session 12:00, training-log 17:00', 'ребенок: внеплановое занятие не скрывает обычное');
select is(cday(-17), 'session 12:00', 'ребенок: внеплановое занятие без дубля');
reset role;

-- снятая запись на время тренировки не доказывает, что вторая запись отдельная
update training_log set held = false where held_on = td(-10) and starts_at = '17:00';
select t_as(11);
select is(pday(-10), 'session 17:00', 'снятая запись 17:00 ничего не подтверждает: прежнее поведение');
reset role;

-- 5. сегодня: два слота группы
insert into weekly_schedule (id, group_id, weekday, starts_at, kind)
  values (t_id(31), t_id(3), extract(isodow from td(0))::int, '17:00', 'Групповая'), (t_id(32), t_id(3), extract(isodow from td(0))::int, '20:00', 'Групповая');
select t_as(11);
select is(pday(0), 'schedule 17:00, schedule 20:00', 'сегодня по расписанию два слота');
reset role;
insert into training_log (id, club_id, external_id, held_on, coach, location, group_label, kind, starts_at, held)
  values (t_id(40), t_id(1), 'T1019|today', td(0), 'Дима', 'Поле', 'U9-1019D', 'Групповая', '17:00', true);
select t_as(11);
select is(pday(0), 'training-log 17:00, schedule 20:00', 'родитель: подтвержденная 17:00 не убирает 20:00');
select t_as(13);
select is(cday(0), 'training-log 17:00, schedule 20:00', 'ребенок: подтвержденная 17:00 не убирает 20:00');
reset role;
update training_log set starts_at = '18:00' where id = t_id(40);
select t_as(11);
select is(pday(0), 'training-log 18:00', 'время вне расписания: прежнее поведение, слоты скрыты');
select t_as(13);
select is(cday(0), 'training-log 18:00', 'ребенок: то же');
reset role;
update training_log set starts_at = null where id = t_id(40);
select t_as(11);
select is(pday(0), 'training-log -', 'неизвестное время: прежнее поведение');

-- 6. доступ и права
select t_as(12);
select throws_ok($$select pday(-10)$$, '42501', 'forbidden', 'чужой родитель календарь не видит');
select t_as(14);
-- родитель другого клуба: календарь этого ребенка закрыт, у своего ребенка видна только тренировка своего клуба
create function pg_temp.other_club() returns text language plpgsql as $$
begin
  perform 1 from parent_calendar(t_id(20), td(-10), td(-10));
  return 'открыт чужой календарь';
exception when insufficient_privilege then
  return (select string_agg(to_char(event_time, 'HH24:MI') || ' ' || location, ',') from parent_calendar(t_id(21), td(-10), td(-10)));
end $$;
select is(pg_temp.other_club(), '19:00 Чужое поле', '[public.parent_calendar(uuid,date,date)] cross-club');
select throws_ok($$select * from calendar_private.child_calendar_rows(t_id(20), td(-1), td(0))$$, '42501', null, 'служебная функция закрыта');
reset role;
update player_guardians set consent_revoked_at = now() where player_id = t_id(20);
select t_as(11);
select throws_ok($$select pday(-10)$$, '42501', 'forbidden', 'после отзыва согласия календарь закрыт');
reset role;
select ok(has_function_privilege('authenticated', 'parent_calendar(uuid,date,date)', 'execute') and not has_function_privilege('anon', 'parent_calendar(uuid,date,date)', 'execute'), 'права parent_calendar прежние');
select ok((select prosecdef and proconfig = array['search_path=public, pg_temp'] from pg_proc where oid = 'parent_calendar(uuid,date,date)'::regprocedure), 'parent_calendar: SECURITY DEFINER и search_path прежние');
select ok((select bool_and(prosrc not like '%@TZ@%') from pg_proc where oid in ('parent_calendar(uuid,date,date)'::regprocedure, 'calendar_private.child_calendar_rows(uuid,date,date)'::regprocedure)), 'в телах не осталось шаблона пояса');
select * from finish();
rollback;
