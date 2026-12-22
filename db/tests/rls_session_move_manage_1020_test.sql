-- pgTAP: перенос заранее с рассылкой, удаление и перепривязка переноса (#1020, доработка 17.12, 0366).
-- Условия: docs/acceptance/session-moved-unscheduled-1020.md, П22-П33. Фикстуры вымышленные.
-- Даты от сегодняшнего дня по Тбилиси (T). У G1 групповой слот в день недели T-9 (то же у T-2, T-16, T+5, T+12, T+19).
begin;
create extension if not exists pgtap;
select plan(55);

create temp table dd as select tbilisi_day(now()) as t;
grant select on dd to public;
create or replace function pg_temp.t(n int) returns date language sql stable as $$ select t + n from dd $$;
grant execute on function pg_temp.t(int) to public;

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб'), ('00000000-0000-0000-0000-00000000c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 10301, 'Админ', true, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000c1', 10302, 'Тренер', false, null),
  ('00000000-0000-0000-0000-0000000000b1', 10303, 'Родитель', false, null),
  ('00000000-0000-0000-0000-0000000000c2', 10304, 'Тренер другого клуба', false, null);
insert into groups (id, club_id, name) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'G1'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c002', 'X1');
insert into coach_groups (user_id, group_id) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e3');
insert into weekly_schedule (group_id, weekday, starts_at, kind) values
  ('00000000-0000-0000-0000-0000000000e1', extract(isodow from pg_temp.t(-9))::int, '17:00', 'Групповая');
insert into players (id, club_id, group_id, full_name, status, external_id) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Аня', 'active', 'KS-1021');
update player_group_history set valid_from = date '1970-01-01' where player_id = '00000000-0000-0000-0000-00000000d001';
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'test', now());
insert into rules (club_id, code, points, explanation, active_from) values ('00000000-0000-0000-0000-00000000c001', 'attendance_present', 1, 'Тренировка', date '2020-01-01');
-- T-2: обычное занятие с отметкой (нельзя перенести)
insert into sessions (id, group_id, starts_at, kind, source_key, class) values
  ('00000000-0000-0000-0000-0000000005b2', '00000000-0000-0000-0000-0000000000e1', (pg_temp.t(-2) + time '17:00') at time zone 'Asia/Tbilisi', 'training', 'ATT|' || pg_temp.t(-2), 'regular');
insert into attendance (session_id, player_id, status, marked_by) values ('00000000-0000-0000-0000-0000000005b2', '00000000-0000-0000-0000-00000000d001', 'present', '00000000-0000-0000-0000-0000000000c1');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

-- П33. Права и конфигурация
select ok((select bool_and(p.prosecdef and p.proconfig = array['search_path=""']) from pg_proc p where p.oid in (
  'public.session_move_plan(uuid,date,time,date,boolean)'::regprocedure, 'public.session_special_delete(uuid,uuid,text,boolean)'::regprocedure,
  'public.session_move_relink(uuid,uuid,text,date,boolean)'::regprocedure)), 'новые функции: security definer, search_path пустой');
select ok(not has_function_privilege('anon', 'public.session_move_plan(uuid,date,time,date,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.session_special_delete(uuid,uuid,text,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.session_move_relink(uuid,uuid,text,date,boolean)', 'execute'), 'anon не вызывает');
select ok(not has_function_privilege('authenticated', 'public.smv_create(uuid,date,time,date)', 'execute')
  and not has_function_privilege('authenticated', 'public.smv_notify(uuid,date,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.smv_take_original(uuid,date,date,uuid)', 'execute'), 'внутренние функции закрыты от приложения');
select ok(not has_table_privilege('authenticated', 'public.session_move_log', 'select') and not has_table_privilege('authenticated', 'public.session_move_log', 'insert'), 'журнал переносов закрыт');

-- П22-П24. Перенос заранее
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(6), '18:00', pg_temp.t(5), true)$$, '42501', 'forbidden', 'родитель не планирует перенос');
select throws_ok($$insert into public.attendance(session_id,player_id,status) values ('00000000-0000-0000-0000-0000000005b2','00000000-0000-0000-0000-00000000d001','present')$$,'42501',null,'[public.attendance] rls');
select as_user('00000000-0000-0000-0000-0000000000c2');
select throws_ok($$select session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(6), '18:00', pg_temp.t(5), true)$$, '42501', 'forbidden', '[public.session_move_plan(uuid,date,time without time zone,date,boolean)] cross-club');
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-1), '18:00', pg_temp.t(5), true)$$, '22023', 'date in the past', 'план только на сегодня и позже');
select throws_ok($$select session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(6), '18:00', pg_temp.t(-2), true)$$, '22023', 'original already marked', 'отмеченный день не переносится и заранее');
-- рассылка выключена: перенос создан, сообщений нет
create temp table p1 as select session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(6), '18:00', pg_temp.t(5), true) as r;
grant select on p1 to public;
select is((select (r->>'created')::boolean from p1), true, '[public.session_move_plan(uuid,date,time without time zone,date,boolean)] direct');
select is((select (r->>'queued')::int from p1), 0, 'schedule.notify выключена: в очереди 0');
select is((select (r->>'notify_enabled')::boolean from p1), false, 'ответ сообщает, что рассылка выключена');
reset role;
select is((select class || '|' || moved_from from sessions where id = (select (r->>'id')::uuid from p1)), 'moved|' || pg_temp.t(5), 'будущий перенос в базе');
select is((select count(*)::int from notifications where kind = 'schedule_change'), 0, 'уведомлений нет');
select is((select count(*)::int from session_move_log where action = 'create' and session_id = (select (r->>'id')::uuid from p1)), 1, 'журнал: создание');
-- рассылка включена
insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-00000000c001', 'schedule.notify', 'on', '');
select as_user('00000000-0000-0000-0000-0000000000c1');
create temp table p2 as select session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(13), '10:00', pg_temp.t(12), true) as r;
grant select on p2 to public;
select is((select (r->>'queued')::int from p2), 1, 'рассылка включена: одна семья в очереди');
select is((session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(13), '10:00', pg_temp.t(12), true)->>'created')::boolean, false, 'повтор плана не создает занятие');
create temp table p3 as select session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(20), '10:00', pg_temp.t(19), false) as r;
grant select on p3 to public;
select is((select (r->>'queued')::int from p3), 0, 'без галочки «Сообщить» сообщений нет');
reset role;
select is((select count(*)::int from notifications where kind = 'schedule_change'), 1, 'повтор и план без галочки второй раз не пишут');
select ok((select text like 'G1: тренировка % в 17:00 перенесена на % в 10:00%Дети: Аня' from notifications where kind = 'schedule_change' limit 1), 'текст: что, куда, дети');
-- П25. Будущий перенос нельзя отметить заранее; исходный день не открывается обычным
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select mark_attendance((select (r->>'id')::uuid from p1), '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"}]')$$, 'P0001', 'date in the future', 'отметки на будущее занятие запрещены');
reset role;
select throws_ok($$insert into attendance (session_id, player_id, status) values ((select (r->>'id')::uuid from p1), '00000000-0000-0000-0000-00000000d001', 'present')$$, 'P0001', 'date in the future', '[public.attendance] constraint');

-- П26-П28. Перепривязка
select as_user('00000000-0000-0000-0000-0000000000c1');
create temp table mv as select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-7), '18:00', 'moved', pg_temp.t(-9)) as id;
grant select on mv to public;
select lives_ok($$select mark_attendance((select id from mv), '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"}]')$$, 'отметка на переносе T-9 → T-7');
select throws_ok($$select session_move_relink((select id from mv), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from mv)), pg_temp.t(-2), false)$$, '22023', 'original already marked', 'к отмеченному дню привязать нельзя');
select throws_ok($$select session_move_relink((select id from mv), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from mv)), pg_temp.t(5), false)$$, '22023', 'original already moved', 'к уже перенесенному дню привязать нельзя');
select throws_ok($$select session_move_relink((select id from mv), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from mv)), pg_temp.t(-8), false)$$, '22023', 'no training scheduled on original day', 'к дню без слота привязать нельзя');
select is((session_move_relink((select id from mv), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from mv)), pg_temp.t(-9), false)->>'changed')::boolean, false, 'тот же день: без изменений');
select is((session_move_relink((select id from mv), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from mv)), pg_temp.t(-16), false)->>'changed')::boolean, true, '[public.session_move_relink(uuid,uuid,text,date,boolean)] direct');
reset role;
-- Stale selected source-day is never authorized against the same stable target ID.
create temp table cas_before as select to_jsonb(s) snapshot,(select count(*) from public.session_move_log) logs,(select count(*) from public.notifications) notices from public.sessions s where id=(select id from mv);
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select session_special_delete((select id from mv),'00000000-0000-0000-0000-0000000000e1','ATT|'||pg_temp.t(-7)||'|moved|1800|'||pg_temp.t(-9),true)$$,'22023','session changed','stale selected source cannot delete the reattached occurrence');
select throws_ok($$select session_move_relink((select id from mv),'00000000-0000-0000-0000-0000000000e1','ATT|'||pg_temp.t(-7)||'|moved|1800|'||pg_temp.t(-9),pg_temp.t(-23),true)$$,'22023','session changed','stale selected source cannot relink or notify');
select throws_ok($$select session_move_relink((select id from mv),'00000000-0000-0000-0000-0000000000e3',(select source_key from public.sessions where id=(select id from mv)),pg_temp.t(-23),true)$$,'22023','session changed','wrong selected group cannot relink');
select throws_ok($$select session_special_delete((select id from mv),'00000000-0000-0000-0000-0000000000e1',null,true)$$,'22023','session changed','missing expected source cannot delete');
reset role;
select ok((select to_jsonb(s) from public.sessions s where id=(select id from mv))=(select snapshot from cas_before) and (select count(*) from public.session_move_log)=(select logs from cas_before) and (select count(*) from public.notifications)=(select notices from cas_before),'stale actions leave exact row, audit and queue unchanged');
select ok(to_regprocedure('public.session_special_delete(uuid,boolean)') is null and to_regprocedure('public.session_move_relink(uuid,date,boolean)') is null,'unsafe legacy overloads never created');
select is((select moved_from::text || '|' || source_key from sessions where id = (select id from mv)), pg_temp.t(-16) || '|ATT|' || pg_temp.t(-7) || '|moved|1800|' || pg_temp.t(-16), 'исходный день и ключ обновлены');
select is((select count(*)::int from attendance where session_id = (select id from mv)), 1, 'отметки занятия сохранены');
select as_user('00000000-0000-0000-0000-0000000000c1');
select isnt(open_session('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-9)), null, 'прежний исходный день снова открывается обычным');
select throws_ok($$select open_session('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-16))$$, 'P0001', 'training_moved', 'новый исходный день закрыт');
create temp table un as select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-3), '19:00', 'unscheduled', null) as id;
grant select on un to public;
select throws_ok($$select session_move_relink((select id from un), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from un)), pg_temp.t(-9), false)$$, '22023', 'only moved sessions', 'внеплановую не привязывают');
select as_user('00000000-0000-0000-0000-0000000000c2');
select throws_ok($$select session_move_relink((select id from mv), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from mv)), pg_temp.t(-9), false)$$, '42501', 'forbidden', '[public.session_move_relink(uuid,uuid,text,date,boolean)] cross-club');

-- П29-П31. Удаление
select throws_ok($$select session_special_delete((select (r->>'id')::uuid from p1), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select (r->>'id')::uuid from p1)), false)$$, '42501', 'forbidden', '[public.session_special_delete(uuid,uuid,text,boolean)] cross-club');
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select session_special_delete((select id from mv), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from mv)), false)$$, '22023', 'session has marks', 'занятие с отметками не удаляется');
select throws_ok($$select session_special_delete('00000000-0000-0000-0000-0000000005b2', '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id='00000000-0000-0000-0000-0000000005b2'), false)$$, '22023', 'only special sessions', 'обычное занятие этим не удаляется');
select is((session_special_delete((select id from un), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from un)), false)->>'deleted')::boolean, true, '[public.session_special_delete(uuid,uuid,text,boolean)] direct');
select is((session_special_delete((select (r->>'id')::uuid from p2), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select (r->>'id')::uuid from p2)), true)->>'queued')::int, 1, 'отмена запланированного переноса: сообщение семье');
reset role;
select is((select count(*)::int from sessions where id in ((select id from un), (select (r->>'id')::uuid from p2))), 0, 'удаленных занятий нет в базе');
select is((select count(*)::int from notifications where kind = 'schedule_change' and text like 'G1: перенос отменен. Тренировки % в 10:00 не будет, тренировка % в 17:00 по расписанию%Дети: Аня'), 1, 'текст отмены переноса');
select as_user('00000000-0000-0000-0000-0000000000c1');
select is((select state from session_move_candidates('00000000-0000-0000-0000-0000000000e1', pg_temp.t(6)) where day = pg_temp.t(12)), 'free', 'после удаления исходный день снова свободен');
select is((session_move_plan('00000000-0000-0000-0000-0000000000e1', pg_temp.t(13), '11:00', pg_temp.t(12), false)->>'created')::boolean, true, 'тот же день можно перенести снова');
reset role;
select is((select count(*)::int from session_move_log where action = 'delete' and group_id = '00000000-0000-0000-0000-0000000000e1'), 2, 'журнал: два удаления');
select is((select count(*)::int from session_move_log where action = 'relink' and group_id = '00000000-0000-0000-0000-0000000000e1'), 1, 'журнал: одна перепривязка');
-- П32. Прошедший перенос: рассылки нет даже с галочкой
select as_user('00000000-0000-0000-0000-0000000000c1');
create temp table mv2 as select session_special_open('00000000-0000-0000-0000-0000000000e1', pg_temp.t(-1), '18:00', 'moved', pg_temp.t(-9)) as id;
grant select on mv2 to public;
select is((session_special_delete((select id from mv2), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from mv2)), true)->>'queued')::int, 0, 'прошедший перенос: сообщения нет');
-- гость на особом занятии (П34)
reset role;
insert into players (id, club_id, group_id, full_name, status, external_id) values
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', null, 'Гость Боря', 'active', 'KS-1022');
select as_user('00000000-0000-0000-0000-0000000000c1');
select lives_ok($$select session_guest_add((select id from mv), '00000000-0000-0000-0000-00000000d002')$$, 'гостя можно добавить на перенесенное занятие');
select lives_ok($$select session_move_relink((select id from mv), '00000000-0000-0000-0000-0000000000e1', (select source_key from public.sessions where id=(select id from mv)), pg_temp.t(-9), false)$$, 'перепривязка к дню с пустой открытой сессией');
reset role;
select is((select count(*)::int from session_guests where session_id = (select id from mv)), 1, 'гость перенесенного занятия сохранен после перепривязки');

select * from finish();
rollback;
