-- pgTAP: изменение времени или отмена тренировки группы на один день (0280). Условия: docs/SCHEDULE_DAY_CHANGE_ACCEPTANCE.md (ДС-01...ДС-14, ДС-20).
-- Тесты написаны до миграции: на master без 0280 они красные. Права проверяются на базе с привилегиями по умолчанию Supabase.
-- Даты будущего: 2099-11-07 (суббота, isodow 6). Для open_session нужен слот на сегодняшний день недели (по Тбилиси).
begin;
create extension if not exists pgtap;
select plan(80);

drop table if exists schedule_day_change_log, schedule_day_changes cascade;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0280_schedule_day_change.sql

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб'), ('00000000-0000-0000-0000-00000000c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 9901, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 9902, 'Тренер U9', false),
  ('00000000-0000-0000-0000-0000000000c2', 9903, 'Тренер другого клуба', false),
  ('00000000-0000-0000-0000-0000000000b1', 9911, 'Родитель 1 (двое детей)', false),
  ('00000000-0000-0000-0000-0000000000b2', 9912, 'Родитель 2 (другая группа)', false),
  ('00000000-0000-0000-0000-0000000000b3', 9913, 'Родитель 3 (уведомления выключены)', false),
  ('00000000-0000-0000-0000-0000000000b4', 9914, 'Родитель 4 (согласие отозвано)', false),
  ('00000000-0000-0000-0000-0000000000b5', 9915, 'Родитель 5 (ребёнок на паузе)', false);
update users set notifications_enabled = false where id = '00000000-0000-0000-0000-0000000000b3';
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9', 'Исани'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000c001', 'U11', 'Исани'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c001', 'U13', 'Исани'),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-00000000c001', 'U15', 'Исани'),
  ('00000000-0000-0000-0000-0000000000e9', '00000000-0000-0000-0000-00000000c002', 'X1', null);
insert into coach_groups (user_id, group_id) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e9');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Гриша', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e2', 'Боря', 'active'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Вера', 'active'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Даша', 'active'),
  ('00000000-0000-0000-0000-00000000d006', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Егор', 'paused');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'test', now()),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-0000000000b1', 'test', now()),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'test', now()),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000000b3', 'test', now()),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-0000000000b4', 'test', now()),
  ('00000000-0000-0000-0000-00000000d006', '00000000-0000-0000-0000-0000000000b5', 'test', now());
update player_guardians set consent_revoked_at = now() where user_id = '00000000-0000-0000-0000-0000000000b4';
-- слоты: U9 по субботам 17:00-18:30 (групповая) и 20:00 (вратарская); U13 и U15 на сегодняшний день недели (по Тбилиси); X1 другого клуба по субботам
insert into weekly_schedule (id, group_id, weekday, starts_at, ends_at, location, kind) values
  ('00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000000e1', 6, '17:00', '18:30', 'Исани', 'Групповая'),
  ('00000000-0000-0000-0000-0000000005a2', '00000000-0000-0000-0000-0000000000e1', 6, '20:00', '21:00', 'Исани', 'Вратарская'),
  ('00000000-0000-0000-0000-0000000005a3', '00000000-0000-0000-0000-0000000000e3', extract(isodow from (now() at time zone 'Asia/Tbilisi'))::int, '17:00', '18:30', 'Исани', 'Групповая'),
  ('00000000-0000-0000-0000-0000000005a4', '00000000-0000-0000-0000-0000000000e4', extract(isodow from (now() at time zone 'Asia/Tbilisi'))::int, '17:00', '18:30', 'Исани', 'Групповая'),
  ('00000000-0000-0000-0000-0000000005a5', '00000000-0000-0000-0000-0000000000e9', 6, '17:00', '18:30', null, 'Групповая'),
  ('00000000-0000-0000-0000-0000000005a6', '00000000-0000-0000-0000-0000000000e2', 6, '16:00', '17:30', 'Исани', 'Групповая');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

-- ДС-01: таблица и журнал есть, RLS включена, прямая запись от authenticated закрыта
select ok(to_regclass('public.schedule_day_changes') is not null and to_regclass('public.schedule_day_change_log') is not null, 'ДС-01: таблица исключений и журнал созданы');
select ok((select relrowsecurity from pg_class where oid = 'public.schedule_day_changes'::regclass), 'ДС-01: RLS на schedule_day_changes включена');
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$insert into schedule_day_changes (group_id, day, slot_id, new_starts) values ('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '18:00')$$, '42501', null, 'ДС-01: прямой INSERT администратора отклонён (запись только через функции)');
select throws_ok($$update schedule_day_changes set new_starts = '19:00'$$, '42501', null, 'ДС-01: прямой UPDATE отклонён');
select throws_ok($$delete from schedule_day_changes$$, '42501', null, 'ДС-01: прямой DELETE отклонён');
select throws_ok($$select count(*) from schedule_day_changes$$, '42501', null, 'ДС-01: прямое чтение таблицы закрыто (экраны читают через schedule_day_changes_list)');
reset role;

-- ДС-02: права на функции
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '18:00', null, null, false, null, false)$$, '42501', null, 'ДС-02: родитель не может менять время');
select throws_ok($$select schedule_day_change_preview('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '18:00', null, null, false, null)$$, '42501', null, 'ДС-02: родителю предпросмотр недоступен');
reset role;
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '18:00', null, null, false, null, false)$$, '42501', null, 'ДС-02: без входа отказ');
select as_user('00000000-0000-0000-0000-0000000000c2');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '18:00', null, null, false, null, false)$$, '42501', null, 'ДС-02: тренер другого клуба не меняет группу чужого клуба');
reset role;

-- ДС-03: проверки входных данных (администратор)
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2000-01-01', '00000000-0000-0000-0000-0000000005a1', '18:00', null, null, false, null, false)$$, '22023', null, 'ДС-03: прошедшая дата отклонена');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-08', '00000000-0000-0000-0000-0000000005a1', '18:00', null, null, false, null, false)$$, '22023', null, 'ДС-03: день недели не совпадает со слотом');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '18:00', '17:00', null, false, null, false)$$, '22023', null, 'ДС-03: конец раньше начала отклонён');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a2', '19:00', null, null, false, null, false)$$, '22023', null, 'ДС-03: вратарский слот не меняется этой функцией');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e2', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '18:00', null, null, false, null, false)$$, '22023', null, 'ДС-03: слот чужой группы отклонён');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', null, null, null, false, null, false)$$, '22023', null, 'ДС-03: без нового времени и без отмены отклонено');

-- предпросмотр: получатели считаются, ничего не меняется и не отправляется
create temp table pv (j jsonb);
grant all on pv to authenticated;
insert into pv select schedule_day_change_preview('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '18:30', '20:00', 'Сабуртало', false, 'Дождь на поле');
select is((select (j->>'families')::int from pv), 1, 'ДС-10: предпросмотр: получает одна семья (выключенные уведомления, отозванное согласие, пауза не считаются)');
select is((select (j->>'children')::int from pv), 2, 'ДС-10: предпросмотр: двое детей одного родителя');
select ok((select j->>'text' from pv) like 'U9: время тренировки в сб 07.11 изменено: 18:30 вместо 17:00%Сабуртало%Дождь на поле%', 'ДС-13: текст: группа, день, новое и обычное время, место, комментарий');
reset role;
select is((select count(*)::int from schedule_day_changes), 0, 'ДС-20: предпросмотр ничего не сохраняет');
select is((select count(*)::int from notifications where kind = 'schedule_change'), 0, 'ДС-20: предпросмотр ничего не ставит в очередь');

-- ДС-11: schedule.notify не включён: изменение сохраняется, в очередь ничего не попадает
select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table r1 (j jsonb);
grant all on r1 to authenticated;
insert into r1 select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '18:30', '20:00', null, false, null, true);
reset role;
select is((select count(*)::int from schedule_day_changes where group_id = '00000000-0000-0000-0000-0000000000e1' and new_starts = '18:30'), 1, 'ДС-11: изменение сохранено при выключенной рассылке');
select is((select count(*)::int from notifications where kind = 'schedule_change'), 0, 'ДС-11: при schedule.notify не on сообщений нет');
select is((select (j->>'queued')::int from r1), 0, 'ДС-11: функция сообщает queued = 0');
insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-00000000c001', 'schedule.notify', 'on', '');

-- ДС-05: календарь родителя: новое время, одна строка на день; другая неделя без изменений
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select event_time::text from parent_calendar('00000000-0000-0000-0000-00000000d001', '2099-11-07', '2099-11-07') where event_type = 'training' and title not like 'Вратарская%'), '18:30:00', 'ДС-05: календарь родителя показывает новое время на дату');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', '2099-11-07', '2099-11-07') where event_type = 'training' and title not like 'Вратарская%'), 1, 'ДС-05: на дату одна тренировка (нет дубля слот + исключение)');
select ok((select title from parent_calendar('00000000-0000-0000-0000-00000000d001', '2099-11-07', '2099-11-07') where event_type = 'training' and title not like 'Вратарская%') like '%время изменено%', 'ДС-05: в названии видно, что время изменено');
select is((select event_time::text from parent_calendar('00000000-0000-0000-0000-00000000d001', '2099-11-14', '2099-11-14') where event_type = 'training' and title not like 'Вратарская%'), '17:00:00', 'ДС-05: на следующую неделю время прежнее');
reset role;

-- ДС-10, ДС-12: рассылка включена: одно сообщение родителю с двумя детьми, нужным получателям
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into r1 select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '19:00', '20:30', null, false, null, true);
reset role;
select is((select count(*)::int from notifications where kind = 'schedule_change'), 1, 'ДС-10: ушло одно сообщение (одному родителю)');
select is((select user_id from notifications where kind = 'schedule_change'), '00000000-0000-0000-0000-0000000000b1'::uuid, 'ДС-10: получатель родитель двоих детей группы');
select ok((select text from notifications where kind = 'schedule_change') like 'U9: время тренировки в сб 07.11 изменено: 19:00 вместо 17:00%Аня, Гриша%', 'ДС-13: в тексте группа, дата, время и имена детей');
select is((select cardinality(player_ids) from notifications where kind = 'schedule_change'), 2, 'ДС-10: в сообщении указаны игроки (проверка согласия при отправке)');
select is((select count(*)::int from notifications where kind = 'schedule_change' and user_id in ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000b5')), 0, 'ДС-10: другая группа, выключенные уведомления, отозванное согласие и пауза не получили');

-- ДС-12: повтор без изменений не шлёт дубль; новая правка шлёт с пометкой
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into r1 select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '19:00', '20:30', null, false, null, true);
reset role;
select is((select count(*)::int from notifications where kind = 'schedule_change'), 1, 'ДС-12: повтор без изменений дубль не ставит');
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into r1 select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '19:30', '21:00', null, false, null, true);
reset role;
select is((select count(*)::int from notifications where kind = 'schedule_change'), 2, 'ДС-12: новая правка даёт новое сообщение');
select ok(exists (select 1 from notifications where kind = 'schedule_change' and text like 'Еще раз изменено: U9%19:30 вместо 17:00%'), 'ДС-12: у повторной правки пометка «Еще раз изменено»');
-- ДС-14 (часть): notify = false сохраняет без сообщений
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into r1 select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', '19:45', '21:00', null, false, null, false);
reset role;
select is((select count(*)::int from notifications where kind = 'schedule_change'), 2, 'ДС-14: без галочки «оповестить» сообщение не ставится');

-- ДС-08: сброс возвращает расписание и сообщает «как обычно»
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into r1 select schedule_day_change_clear('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', true);
reset role;
select is((select count(*)::int from schedule_day_changes where group_id = '00000000-0000-0000-0000-0000000000e1'), 0, 'ДС-08: сброс удалил исключение');
select ok(exists (select 1 from notifications where kind = 'schedule_change' and text like 'U9: тренировка в сб 07.11 снова в 17:00%'), 'ДС-08: сообщение «снова в 17:00 как обычно»');
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select event_time::text from parent_calendar('00000000-0000-0000-0000-00000000d001', '2099-11-07', '2099-11-07') where event_type = 'training' and title not like 'Вратарская%'), '17:00:00', 'ДС-08: календарь вернулся к слоту');
reset role;

-- ДС-07: отмена: календарь показывает «cancelled», сообщение «отменена»
select as_user('00000000-0000-0000-0000-0000000000c1');
insert into r1 select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-07', '00000000-0000-0000-0000-0000000005a1', null, null, null, true, 'Нет поля', true);
reset role;
select ok(exists (select 1 from notifications where kind = 'schedule_change' and text like 'U9: тренировка в сб 07.11 в 17:00 отменена%Нет поля%'), 'ДС-07: сообщение об отмене с комментарием (без пометки «Еще раз»)');
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select event_status from parent_calendar('00000000-0000-0000-0000-00000000d001', '2099-11-07', '2099-11-07') where event_type = 'training' and title not like 'Вратарская%'), 'cancelled', 'ДС-07: календарь родителя: отменена');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d001', '2099-11-07', '2099-11-07') where event_type = 'training' and title not like 'Вратарская%'), 1, 'ДС-07: на отменённый день одна строка (нет «по расписанию»)');
reset role;

-- ДС-04: журнал
select ok((select count(*)::int from schedule_day_change_log where group_id = '00000000-0000-0000-0000-0000000000e1' and day = '2099-11-07') >= 6, 'ДС-04: журнал хранит каждое изменение и сброс');
select ok(exists (select 1 from schedule_day_change_log where group_id = '00000000-0000-0000-0000-0000000000e1' and day = '2099-11-07' and action = 'set' and new_value->>'cancelled' = 'true' and actor = '00000000-0000-0000-0000-0000000000c1'), 'ДС-04: в журнале автор отмены (тренер) и значения до/после');

-- права тренера: чужая группа своего клуба тоже доступна (тренеры видят все группы клуба, roster_access_ok), чужой клуб нет
select as_user('00000000-0000-0000-0000-0000000000c1');
select lives_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e2', '2099-11-07', '00000000-0000-0000-0000-0000000005a6', '16:30', null, null, false, null, false)$$, 'ДС-02: тренер меняет время любой группы своего клуба');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e9', '2099-11-07', '00000000-0000-0000-0000-0000000005a5', '18:00', null, null, false, null, false)$$, '42501', null, 'ДС-02: тренер не меняет группу другого клуба');
reset role;

-- ДС-06: open_session берёт время из исключения; уже открытая тренировка следует за изменением
select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;
insert into r1 select schedule_day_change_set('00000000-0000-0000-0000-0000000000e3', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a3', '18:45', null, null, false, null, false);
insert into ids select 'u13', open_session('00000000-0000-0000-0000-0000000000e3', (now() at time zone 'Asia/Tbilisi')::date);
reset role;
select is((select (starts_at at time zone 'Asia/Tbilisi')::time::text from sessions where id = (select id from ids where k = 'u13')), '18:45:00', 'ДС-06: open_session создала тренировку с временем из исключения');
select is((select class from sessions where id = (select id from ids where k = 'u13')), 'regular', 'ДС-06: класс занятия остался regular (серия баллов не меняется)');
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into r1 select schedule_day_change_set('00000000-0000-0000-0000-0000000000e3', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a3', '19:15', null, null, false, null, false);
reset role;
select is((select (starts_at at time zone 'Asia/Tbilisi')::time::text from sessions where id = (select id from ids where k = 'u13')), '19:15:00', 'ДС-06: уже открытая тренировка следует за новым временем');
select is((select count(*)::int from sessions where group_id = '00000000-0000-0000-0000-0000000000e3'), 1, 'ДС-06: одна тренировка дня, дубля нет');

-- ДС-07: отмена дня с отметками отклонена; отмена без отметок блокирует «Отметки»
insert into attendance (session_id, player_id, status) select id, '00000000-0000-0000-0000-00000000d001', 'present' from ids where k = 'u13';
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e3', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a3', null, null, null, true, null, false)$$, 'P0001', 'already_marked', 'ДС-07: нельзя отменить тренировку, по которой уже есть отметки');
-- ДС-07 (регрессия P1 PR #1073): тренировка уже открыта (сессия есть, отметок нет), затем день отменяют: календарь родителя показывает отмену
reset role;
insert into players (id, club_id, group_id, full_name, status) values ('00000000-0000-0000-0000-00000000d007', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e4', 'Жора', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('00000000-0000-0000-0000-00000000d007', '00000000-0000-0000-0000-0000000000b1', 'test', now());
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'u15', open_session('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date);
select schedule_day_change_set('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a4', null, null, null, true, null, false);
reset role;
select is((select count(*)::int from sessions where group_id = '00000000-0000-0000-0000-0000000000e4'), 1, 'ДС-07: открытая сессия не удалена отменой (связи сохранены)');
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%'), 1, 'ДС-07: открытая сессия и отмена дают одну строку дня');
select is((select event_status from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%'), 'cancelled', 'ДС-07: уже открытая тренировка в календаре родителя отменена, а не обычная');
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select open_session('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date)$$, 'P0001', 'training_cancelled', 'ДС-07: открытая сессия отменённого дня: отметки не открываются повторно');
select schedule_day_change_set('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a4', null, null, null, true, null, false);
select throws_ok($$select open_session('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date)$$, 'P0001', 'training_cancelled', 'ДС-07: на отменённый день отметки не открываются');
select schedule_day_change_clear('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a4', false);
select lives_ok($$select open_session('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date)$$, 'ДС-08: после сброса отметки открываются по слоту');
reset role;

-- P2 PR #1073: сессия уже открыта, меняется только место или время и место: календарь родителя отдаёт новое место
select as_user('00000000-0000-0000-0000-0000000000a1');
select schedule_day_change_clear('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a4', false);
reset role;
update weekly_schedule set location = 'Слот-арена' where id = '00000000-0000-0000-0000-0000000005a4';
select as_user('00000000-0000-0000-0000-0000000000a1');
select schedule_day_change_set('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a4', '17:00', null, 'Новый стадион', false, null, false);
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select location from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%'), 'Новый стадион', 'открытая сессия, время прежнее, меняется место: календарь родителя отдаёт новое место');
select ok((select title from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%') like '%, место изменено', 'открытая сессия, время прежнее: заголовок «место изменено», не «время изменено»');
select is((select title from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%') like '%время изменено%', false, 'открытая сессия, время прежнее: в заголовке нет «время изменено»');
select as_user('00000000-0000-0000-0000-0000000000a1');
select schedule_day_change_set('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a4', '16:45', null, 'Другой стадион', false, null, false);
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select location from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%'), 'Другой стадион', 'открытая сессия, время и место: календарь отдаёт новое место');
select ok((select title from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%') like '%, время изменено (обычно 17:00)%', 'открытая сессия, время и место: заголовок «время изменено (обычно 17:00)»');
select is((select title from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%') not like '%место изменено%', true, 'открытая сессия, время и место: заголовок про время, а не про место');
select is((select event_time::text from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%'), '16:45:00', 'открытая сессия, время и место: время тоже новое, строка одна');
select as_user('00000000-0000-0000-0000-0000000000a1');
select schedule_day_change_clear('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a4', false);
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select location from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%'), 'Слот-арена', 'после сброса место слота расписания (оно отличается от места группы)');
select as_user('00000000-0000-0000-0000-0000000000a1');
select schedule_day_change_set('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a4', '16:45', null, null, false, null, false);
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select location from parent_calendar('00000000-0000-0000-0000-00000000d007', (now() at time zone 'Asia/Tbilisi')::date, (now() at time zone 'Asia/Tbilisi')::date) where event_type = 'training' and title not like 'Вратарская%'), 'Слот-арена', 'изменено только время, места в исключении нет: место слота расписания');
select as_user('00000000-0000-0000-0000-0000000000a1');
select schedule_day_change_clear('00000000-0000-0000-0000-0000000000e4', (now() at time zone 'Asia/Tbilisi')::date, '00000000-0000-0000-0000-0000000005a4', false);
reset role;

-- P2 PR #1073: изменение только места: текст сообщения и заголовок календаря говорят про место, а не про время (ветка расписания)
select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table pv2 as select schedule_day_change_preview('00000000-0000-0000-0000-0000000000e1', '2099-11-14', '00000000-0000-0000-0000-0000000005a1', '17:00', null, 'Арена', false, null) as j;
grant all on pv2 to authenticated;
select is((select j->>'text' from pv2), 'U9: место тренировки в сб 14.11 в 17:00 изменено: Арена', 'место: текст предпросмотра про место, без «17:00 вместо 17:00»');
select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-14', '00000000-0000-0000-0000-0000000005a1', '17:00', null, 'Арена', false, null, false);
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select title from parent_calendar('00000000-0000-0000-0000-00000000d001', '2099-11-14', '2099-11-14') where event_type = 'training' and title not like 'Вратарская%'), 'Тренировка по расписанию, место изменено', 'место: заголовок календаря (расписание) про место');
select as_user('00000000-0000-0000-0000-0000000000a1');
select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-14', '00000000-0000-0000-0000-0000000005a1', '17:30', null, 'Арена', false, null, false);
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select title from parent_calendar('00000000-0000-0000-0000-00000000d001', '2099-11-14', '2099-11-14') where event_type = 'training' and title not like 'Вратарская%'), 'Тренировка по расписанию, время изменено (обычно 17:00)', 'время и место: заголовок календаря (расписание) про время');
reset role;
delete from schedule_day_changes where day = '2099-11-14';

-- P1 PR #1073: два групповых слота в один день: меняется только первый (его берёт open_session), второй отклонён, время первого не затрагивается
reset role;
insert into weekly_schedule (id, group_id, weekday, starts_at, ends_at, location, kind) values ('00000000-0000-0000-0000-0000000005a7', '00000000-0000-0000-0000-0000000000e1', 6, '19:00', '20:30', 'Исани', 'Групповая');
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-14', '00000000-0000-0000-0000-0000000005a7', '19:30', null, null, false, null, false)$$, '22023', 'only the first group training of the day can be changed', 'два групповых слота: второй слот менять нельзя');
select throws_ok($$select schedule_day_change_clear('00000000-0000-0000-0000-0000000000e1', '2099-11-14', '00000000-0000-0000-0000-0000000005a7', false)$$, '22023', 'only the first group training of the day can be changed', 'два групповых слота: сброс второго слота тоже отклонён');
select lives_ok($$select schedule_day_change_set('00000000-0000-0000-0000-0000000000e1', '2099-11-14', '00000000-0000-0000-0000-0000000005a1', '17:30', null, null, false, null, false)$$, 'два групповых слота: первый слот меняется');
reset role;
select is((select count(*)::int from schedule_day_changes where slot_id = '00000000-0000-0000-0000-0000000005a7'), 0, 'два групповых слота: у второго исключения нет');
delete from schedule_day_changes where day = '2099-11-14';
delete from weekly_schedule where id = '00000000-0000-0000-0000-0000000005a7';

-- список для экранов
select as_user('00000000-0000-0000-0000-0000000000c1');
select is((select count(*)::int from schedule_day_changes_list('00000000-0000-0000-0000-0000000000e1', '2099-11-01', '2099-11-30')), 1, 'экран: список изменений группы за период (отмена 07.11)');
reset role;

-- ДС-09: удаление слота убирает исключение (каскад), ничего не ломается
delete from weekly_schedule where id = '00000000-0000-0000-0000-0000000005a1';
select is((select count(*)::int from schedule_day_changes where slot_id = '00000000-0000-0000-0000-0000000005a1'), 0, 'ДС-09: исключение исчезает вместе со слотом');

-- ДС-20: страж на определения (последнее определение parent_calendar и open_session знает про исключения)
select ok(pg_get_functiondef('public.parent_calendar(uuid,date,date)'::regprocedure) like '%schedule_day_changes%', 'ДС-20: parent_calendar читает schedule_day_changes');
select ok(pg_get_functiondef('public.open_session(uuid,date)'::regprocedure) like '%schedule_day_changes%', 'ДС-20: open_session читает schedule_day_changes');
select ok(pg_get_functiondef('public.parent_calendar(uuid,date,date)'::regprocedure) like '%parent_access_ok%', 'ДС-20: parent_calendar сохранил проверку parent_access_ok (урок 2026-11-16)');
select ok(not has_function_privilege('anon', 'public.schedule_day_change_set(uuid,date,uuid,time,time,text,boolean,text,boolean)', 'execute'), 'ДС-02: anon не может вызывать функцию изменения (привилегии по умолчанию Supabase)');

select * from finish();
rollback;
