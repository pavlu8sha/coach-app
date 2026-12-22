-- pgTAP: перенесённое и внеплановое занятие (#1020, 0366). Условия: docs/acceptance/session-moved-unscheduled-1020.md. Фикстуры вымышленные.
-- Даты от сегодняшнего дня по Тбилиси (T). У G1 один групповой слот в день недели W = день недели T-9 (то же у T-2, T-16, T+5, T+12).
begin;
create extension if not exists pgtap;
select plan(81);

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

-- П13. Права и конфигурация функций
select ok((select bool_and(p.prosecdef and p.proconfig = array['search_path=""']) from pg_proc p where p.oid in (
  'public.session_special_open(uuid,date,time,text,date)'::regprocedure, 'public.session_move_candidates(uuid,date)'::regprocedure,
  'public.open_session(uuid,date)'::regprocedure, 'public.open_session_special(uuid,date,time,text)'::regprocedure)), 'новые и пересозданные функции: security definer, search_path пустой');
select ok(not has_function_privilege('anon', 'public.session_special_open(uuid,date,time,text,date)', 'execute')
  and not has_function_privilege('anon', 'public.session_move_candidates(uuid,date)', 'execute')
  and not has_function_privilege('anon', 'public.open_session(uuid,date)', 'execute'), 'anon не вызывает функции занятий');
select ok(has_function_privilege('authenticated', 'public.session_special_open(uuid,date,time,text,date)', 'execute')
  and has_function_privilege('authenticated', 'public.session_move_candidates(uuid,date)', 'execute'), 'authenticated вызывает');
select ok((select p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.parent_calendar(uuid,date,date)'::regprocedure)
  and (select p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.player_training_history(uuid,date,date)'::regprocedure), 'календарь и история: пустой search_path');

-- П1. Доступ
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'moved', pg_temp.t(-9))$$, '42501', 'forbidden', 'родитель не создаёт перенос');
select throws_ok($$select * from session_move_candidates('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7))$$, '42501', 'forbidden', 'родитель не видит кандидатов');
select as_user('00000000-0000-0000-0000-0000000000c2');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'unscheduled', null)$$, '42501', 'forbidden', '[public.session_special_open(uuid,date,time without time zone,text,date)] cross-club');
select throws_ok($$select open_session('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-9))$$, '42501', 'forbidden', '[public.open_session(uuid,date)] cross-club');
select throws_ok($$select * from session_move_candidates('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7))$$, '42501', 'forbidden', '[public.session_move_candidates(uuid,date)] cross-club');

-- П2-П4. Проверки входа
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'regular', null)$$, '22023', 'invalid class', 'обычный класс нельзя');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(3), '18:00', 'moved', pg_temp.t(-9))$$, 'P0001', 'date in the future', 'будущую дату нельзя');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), null, 'unscheduled', null)$$, '22023', 'date and time required', 'время обязательно');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'moved', null)$$, '22023', 'original day required', 'перенос без исходного дня нельзя');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-9), '18:00', 'moved', pg_temp.t(-9))$$, '22023', 'original day equals session day', 'исходный день не равен дню занятия');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'moved', pg_temp.t(-44))$$, '22023', 'original day too far', 'исходный день не дальше 31 дня');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'moved', pg_temp.t(-8))$$, '22023', 'no training scheduled on original day', 'в исходный день должна быть тренировка по расписанию');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'unscheduled', pg_temp.t(-9))$$, '22023', 'original day only for moved', 'у внеплановой исходного дня нет');

-- П4, П6. Перенос T-9 → T-7 18:00; повтор возвращает то же; второй перенос того же дня отклоняется
create temp table mv as select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'moved', pg_temp.t(-9)) as id;
grant select on mv to public;
select is((select class || '|' || moved_from || '|' || to_char(starts_at at time zone 'Asia/Tbilisi', 'YYYY-MM-DD HH24:MI') from sessions where id = (select id from mv)),
  'moved|' || pg_temp.t(-9) || '|' || pg_temp.t(-7) || ' 18:00', '[public.session_special_open(uuid,date,time without time zone,text,date)] direct');
select is(session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'moved', pg_temp.t(-9)), (select id from mv), 'повтор того же переноса возвращает то же занятие');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-6), '18:00', 'moved', pg_temp.t(-9))$$, '22023', 'original already moved', 'второй перенос того же дня на другую дату отклонён');
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '19:00', 'moved', pg_temp.t(-9))$$, '22023', 'original already moved', 'второй перенос того же дня на другое время отклонён');
-- П8. Исходный день больше не открывается как обычный
select throws_ok($$select open_session('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-9))$$, 'P0001', 'training_moved', 'перенесённый день нельзя отметить обычным занятием');
-- П5. Занятие с отметками перенести нельзя; пустая сессия исходного дня удаляется
select throws_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-1), '18:00', 'moved', pg_temp.t(-2))$$, '22023', 'original already marked', 'исходное занятие с отметками не переносится');
select lives_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-15), '10:00', 'moved', pg_temp.t(-16))$$, 'перенос дня с пустой открытой сессией');
reset role;
select is((select count(*)::int from sessions where id = '00000000-0000-0000-0000-0000000005b3'), 0, 'пустая сессия исходного дня удалена');
select is((select count(*)::int from sessions where id = '00000000-0000-0000-0000-0000000005b2'), 1, 'занятие с отметками не тронуто');

-- П3. Внеплановое в день обычного занятия не трогает обычное
select as_user('00000000-0000-0000-0000-0000000000c1');
create temp table un as select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-2), '19:30', 'unscheduled', null) as id;
grant select on un to public;
select is(session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-2), '19:30', 'unscheduled', null), (select id from un), 'повтор внеплановой возвращает то же занятие');
select isnt(session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-2), '20:30', 'unscheduled', null), (select id from un), 'внеплановая в другое время того же дня — отдельное занятие');
reset role;
select is((select string_agg(class, ',' order by starts_at) from sessions where group_id = '00000000-0000-0000-0000-0000000000e1' and tbilisi_day(starts_at) = pg_temp.t(-2)), 'regular,unscheduled,unscheduled', 'в день T-2: обычное и две внеплановые');
select is((select count(*)::int from attendance where session_id = '00000000-0000-0000-0000-0000000005b2'), 1, 'отметки обычного занятия на месте');

-- П9, П10. Отметки через mark_attendance: баллы по классу, один визит за перенос
select as_user('00000000-0000-0000-0000-0000000000c1');
select lives_ok($$select mark_attendance((select id from mv), '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"}]')$$, 'отметка на перенесённом занятии');
select lives_ok($$select mark_attendance((select id from un), '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"}]')$$, 'отметка на внеплановом');
reset role;
select is((select sum(points)::int from points_ledger where source_id = (select id from mv) and status = 'active'), 1, 'перенос: баллы moved_group (1)');
select is((select sum(points)::int from points_ledger where source_id = (select id from un) and status = 'active'), 2, 'внеплановая: баллы extra (2)');
select is((select count(*)::int from own_visits where session_id = (select id from mv)), 1, 'за перенос один визит');
select is((select count(*)::int from own_visits v join sessions s on s.id = v.session_id where v.player_id = '00000000-0000-0000-0000-00000000d001' and s.group_id = '00000000-0000-0000-0000-0000000000e1' and (tbilisi_day(s.starts_at) = pg_temp.t(-9) or s.moved_from = pg_temp.t(-9))), 1, 'за исходный день и его перенос — один визит');
select is((select count(*)::int from own_visits where session_id = (select id from un)), 1, 'внеплановая — отдельный визит');
select as_user('00000000-0000-0000-0000-0000000000c1');
select lives_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'moved', pg_temp.t(-9))$$, 'повтор переноса после отметок (повторное сохранение) не падает');
reset role;
select is((select count(*)::int from sessions where moved_from = pg_temp.t(-9)), 1, 'дубля переноса нет');

-- П11. Кандидаты
select as_user('00000000-0000-0000-0000-0000000000c1');
select is((select state || '|' || coalesce(moved_to::text, '') from session_move_candidates('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7)) where day = pg_temp.t(-9)), 'moved|' || pg_temp.t(-7), '[public.session_move_candidates(uuid,date)] direct');
select is((select state from session_move_candidates('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7)) where day = pg_temp.t(-2)), 'marked', 'T-2: есть отметки');
select is((select state || '|' || to_char(starts, 'HH24:MI') from session_move_candidates('00000000-0000-0000-0000-0000000000e1', pg_temp.t(0)) where day = pg_temp.t(5)), 'free|17:00', 'T+5: свободен, время слота');
select is((select state from session_move_candidates('00000000-0000-0000-0000-0000000000e1', pg_temp.t(0)) where day = pg_temp.t(12)), 'cancelled', 'T+12: отменённый день можно перенести');
select is((select count(*)::int from session_move_candidates('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-2)) where day = pg_temp.t(-2)), 0, 'сам день занятия в кандидатах не показывается');

-- П12. Старая функция
create temp table os as select open_session_special('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-3), '12:00', 'unscheduled') as id;
grant select on os to public;
select is((select class from sessions where id = (select id from os)), 'unscheduled', '[public.open_session_special(uuid,date,time without time zone,text)] direct');
select throws_ok($$select open_session_special('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-3), '12:00', 'moved')$$, '22023', 'original day required', 'open_session_special: перенос без исходного дня отклонён');

-- Перенос будущего дня T+5 на сегодня (для календаря родителя)
select lives_ok($$select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(0), '09:00', 'moved', pg_temp.t(5))$$, 'перенос будущего дня на сегодня');
-- Перенос на время отдельного обычного слота его не заменяет.
select lives_ok($$select session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(19), '17:00', pg_temp.t(12), false)$$, 'перенос на время обычного слота календаря');
-- П13. Прямая запись в sessions от тренера запрещена; дубль переноса запрещён индексом
select throws_ok($$insert into sessions (group_id, starts_at, source_key, class, moved_from) values ('00000000-0000-0000-0000-0000000000e1', now(), 'x', 'moved', pg_temp.t(-30))$$, '42501', null, '[public.sessions] rls');
reset role;
select throws_ok($$insert into sessions (group_id, starts_at, source_key, class, moved_from) values ('00000000-0000-0000-0000-0000000000e1', now(), 'dup', 'moved', pg_temp.t(-9))$$, '23505', null, '[public.sessions] constraint');

-- Два изменения расписания в день с фактическим обычным и внеплановым занятиями.
insert into weekly_schedule (group_id, weekday, starts_at, kind)
values ('00000000-0000-0000-0000-0000000000e1', extract(isodow from pg_temp.t(-2))::int, '21:00', 'Групповая');
insert into schedule_day_changes (group_id, day, slot_id, cancelled, new_starts, new_location)
select group_id, pg_temp.t(-2), id, false, starts_at, case when starts_at = time '17:00' then 'Первое поле' else 'Второе поле' end
from weekly_schedule where group_id = '00000000-0000-0000-0000-0000000000e1' and weekday = extract(isodow from pg_temp.t(-2));

-- An unrelated conducted log item survives a special session on the same day, while its matching group log does not duplicate it.
insert into training_log (id, club_id, external_id, held_on, coach, group_label, kind, starts_at)
values
  ('00000000-0000-0000-0000-000000000ab1','00000000-0000-0000-0000-00000000c001','1020-distinct-log',pg_temp.t(-3),'Тренер','G1','Групповая','14:00'),
  ('00000000-0000-0000-0000-000000000ab2','00000000-0000-0000-0000-00000000c001','1020-matching-log',pg_temp.t(-3),'Тренер','G1','Групповая','12:00');

-- П14. Календарь родителя
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select title from parent_calendar('00000000-0000-0000-0000-00000000d001', pg_temp.t(-20), pg_temp.t(14)) where event_id = 'session:' || (select id from mv)),
  'Перенесенная тренировка (вместо ' || to_char(pg_temp.t(-9), 'DD.MM') || ')', '[public.parent_calendar(uuid,date,date)] direct');
select is((select title from parent_calendar('00000000-0000-0000-0000-00000000d001', pg_temp.t(-20), pg_temp.t(14)) where event_id = 'session:' || (select id from un)), 'Внеплановая тренировка', 'календарь: внеплановая');
select is((select title || '|' || event_status from parent_calendar('00000000-0000-0000-0000-00000000d001', pg_temp.t(-20), pg_temp.t(14)) where event_date = pg_temp.t(5) and event_time = time '17:00' and event_id like 'schedule:%'),
  'Тренировка перенесена на ' || to_char(pg_temp.t(0), 'DD.MM') || '|cancelled', 'календарь: будущий перенесённый день отменён с датой переноса');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', pg_temp.t(19), pg_temp.t(19)) where event_type = 'training' and event_time = '17:00'), 2, 'перенос и обычный слот в одно время видны отдельно');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', pg_temp.t(12), pg_temp.t(12)) where title = 'Тренировка перенесена на ' || to_char(pg_temp.t(19), 'DD.MM')), 1, 'показан перенос второго исходного дня, а не отдельная отмена');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', pg_temp.t(-2), pg_temp.t(-2)) where event_id = 'session:' || (select id from un)), 1, 'два исключения расписания не дублируют внеплановое занятие');
select is((select location from parent_calendar('00000000-0000-0000-0000-00000000d001', pg_temp.t(-2), pg_temp.t(-2)) where event_id = 'session:00000000-0000-0000-0000-0000000005b2'), 'Первое поле', '[public.parent_calendar(uuid,date,date)] legacy');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', pg_temp.t(-3), pg_temp.t(-3)) where event_id = 'training-log:00000000-0000-0000-0000-000000000ab1'), 1, 'внеплановая не скрывает отдельную проведенную тренировку журнала');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', pg_temp.t(-3), pg_temp.t(-3)) where event_time = time '12:00'), 1, 'совпадающая строка журнала не дублирует внеплановую тренировку');
-- П15. История игрока
select is((select string_agg(distinct title, ',' order by title) from player_training_history('00000000-0000-0000-0000-00000000d001', pg_temp.t(-20), pg_temp.t(0)) where kind = 'group'),
  'Внеплановая тренировка,Групповая тренировка,Перенесенная тренировка (вместо ' || to_char(pg_temp.t(-9), 'DD.MM') || ')', '[public.player_training_history(uuid,date,date)] direct');
reset role;

-- Existing 0120 session: retry only, exact key/time/role; no new source-less write.
insert into sessions (id, group_id, starts_at, kind, source_key, class)
values ('00000000-0000-0000-0000-0000000005ff','00000000-0000-0000-0000-0000000000e1',(pg_temp.t(-18) + time '11:11') at time zone 'Asia/Tbilisi','training','ATT|' || pg_temp.t(-18) || '|moved|1111','moved');
create temp table legacy_before as
select to_jsonb(s) as snapshot, (select count(*) from session_move_log) as logs, (select count(*) from sessions) as all_sessions
from sessions s where s.id='00000000-0000-0000-0000-0000000005ff';
select as_user('00000000-0000-0000-0000-0000000000c1');
select is(open_session_special('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-18),'11:11','moved'),'00000000-0000-0000-0000-0000000005ff'::uuid,'[public.open_session_special(uuid,date,time without time zone,text)] legacy');
select is(open_session_special('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-18),'11:11','moved'),'00000000-0000-0000-0000-0000000005ff'::uuid,'legacy repeated retry remains idempotent');
select throws_ok($$select open_session_special('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-18),'11:11:01','moved')$$,'22023','original day required','same minute different time is not legacy retry');
select throws_ok($$select open_session_special('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-7),'18:00','moved')$$,'22023','original day required','new linked moved cannot be reopened without original');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select open_session_special('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-18),'11:11','moved')$$,'42501','forbidden','parent cannot retry legacy');
select as_user('00000000-0000-0000-0000-0000000000c2');
select throws_ok($$select open_session_special('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-18),'11:11','moved')$$,'42501','forbidden','[public.open_session_special(uuid,date,time without time zone,text)] cross-club');
reset role;
select is((select to_jsonb(s) from sessions s where s.id='00000000-0000-0000-0000-0000000005ff'),(select snapshot from legacy_before),'legacy row unchanged');
select ok((select count(*) from session_move_log)=(select logs from legacy_before) and (select count(*) from sessions)=(select all_sessions from legacy_before),'legacy calls created no sessions or move logs');


-- Contract evidence: exact old regular journal, scoped family/training history, and private journal.
select as_user('00000000-0000-0000-0000-0000000000c1');
select is(public.open_session('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-2)), '00000000-0000-0000-0000-0000000005b2'::uuid,'[public.open_session(uuid,date)] direct');
select is(public.open_session('00000000-0000-0000-0000-0000000000e1',pg_temp.t(-2)), '00000000-0000-0000-0000-0000000005b2'::uuid,'[public.open_session(uuid,date)] legacy');
select is(public.session_class_title('unscheduled',null),'Внеплановая тренировка','[public.session_class_title(text,date)] direct');
select as_user('00000000-0000-0000-0000-0000000000c2');
select is(public.session_class_title('unscheduled',null),'Внеплановая тренировка','[public.session_class_title(text,date)] cross-club');
select throws_ok($$select * from public.parent_calendar('00000000-0000-0000-0000-00000000d001',pg_temp.t(-2),pg_temp.t(0))$$,'42501','forbidden','[public.parent_calendar(uuid,date,date)] cross-club');
select throws_ok($$select * from public.player_training_history('00000000-0000-0000-0000-00000000d001',pg_temp.t(-2),pg_temp.t(0))$$,'42501','forbidden','[public.player_training_history(uuid,date,date)] cross-club');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select * from public.session_move_log$$,'42501',null,'[public.session_move_log] rls');
select is((select title from public.player_training_history('00000000-0000-0000-0000-00000000d001',pg_temp.t(-2),pg_temp.t(-2)) where starts_at='17:00' and kind='group'),'Групповая тренировка','[public.player_training_history(uuid,date,date)] legacy');
-- Temp relation names cannot shadow canonical family reads after empty search_path.
create temp table players(id uuid);
create temp table sessions(id uuid);
create temp table player_guardians(player_id uuid,user_id uuid);
select ok(exists(select from public.parent_calendar('00000000-0000-0000-0000-00000000d001',pg_temp.t(-20),pg_temp.t(0)) where event_id='session:'||(select id from mv)), 'calendar ignores temp relation shadows');
select ok(exists(select from public.player_training_history('00000000-0000-0000-0000-00000000d001',pg_temp.t(-20),pg_temp.t(0)) where title like 'Перенесенная тренировка%'), 'history ignores temp relation shadows');
drop table pg_temp.players,pg_temp.sessions,pg_temp.player_guardians;
reset role;
select throws_ok($$insert into public.session_move_log(session_id,group_id,action) values ('00000000-0000-0000-0000-0000000005b2','00000000-0000-0000-0000-0000000000e1','invalid')$$,'23514',null,'[public.session_move_log] constraint');
select ok(not has_table_privilege('service_role','public.session_move_log','select,insert,update,delete,truncate,references,trigger')
  and not has_any_column_privilege('service_role','public.session_move_log','select,insert,update,references')
  and not has_any_column_privilege('authenticated','public.session_move_log','select,insert,update,references'),'journal ACL is least privilege');
select ok(not exists(select from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('session_class_title','smv_slot','smv_take_original','smv_create','smv_text','smv_notify','session_special_open','session_move_candidates','session_move_plan','session_special_delete','session_move_relink','coach_today_schedule') and has_function_privilege('service_role',p.oid,'execute')),'new RPCs and helpers denied to service_role');

select * from finish();
rollback;
