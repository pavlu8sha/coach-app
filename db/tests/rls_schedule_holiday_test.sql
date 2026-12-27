-- pgTAP: каникулы, массовая отмена тренировок групп за период (0396). Условия: docs/SCHEDULE_HOLIDAY_ACCEPTANCE.md (К-01...К-09).
-- Права проверяются на базе с привилегиями по умолчанию Supabase. Даты 2099: 2099-11-07 суббота (isodow 6), 2099-11-09 понедельник (1).
begin;
create extension if not exists pgtap;
select plan(60);

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

insert into clubs (id, name) values ('00000000-0000-0000-0000-0000000fc001', 'Клуб К'), ('00000000-0000-0000-0000-0000000fc002', 'Другой клуб К');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000fa001', 8801, 'Админ К', true),
  ('00000000-0000-0000-0000-0000000fc101', 8802, 'Тренер К', false),
  ('00000000-0000-0000-0000-0000000fb001', 8811, 'Родитель К1 (двое детей в двух группах)', false),
  ('00000000-0000-0000-0000-0000000fb002', 8812, 'Родитель К2', false),
  ('00000000-0000-0000-0000-0000000fb003', 8813, 'Родитель К3 (уведомления выключены)', false);
update users set notifications_enabled = false where id = '00000000-0000-0000-0000-0000000fb003';
insert into users (id, telegram_id, display_name, is_admin) values ('00000000-0000-0000-0000-0000000fa002', 8803, 'Админ другого клуба', true);
update users set club_id = '00000000-0000-0000-0000-0000000fc001' where id = '00000000-0000-0000-0000-0000000fa001';
update users set club_id = '00000000-0000-0000-0000-0000000fc002' where id = '00000000-0000-0000-0000-0000000fa002';
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000000fe001', '00000000-0000-0000-0000-0000000fc001', 'U9К', 'Исани'),
  ('00000000-0000-0000-0000-0000000fe002', '00000000-0000-0000-0000-0000000fc001', 'U11К', 'Исани'),
  ('00000000-0000-0000-0000-0000000fe003', '00000000-0000-0000-0000-0000000fc001', 'U13К', 'Красный парк'),
  ('00000000-0000-0000-0000-0000000fe009', '00000000-0000-0000-0000-0000000fc002', 'X1К', null);
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000fc101', '00000000-0000-0000-0000-0000000fe001');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-0000000fd001', '00000000-0000-0000-0000-0000000fc001', '00000000-0000-0000-0000-0000000fe001', 'Аня К', 'active'),
  ('00000000-0000-0000-0000-0000000fd002', '00000000-0000-0000-0000-0000000fc001', '00000000-0000-0000-0000-0000000fe002', 'Боря К', 'active'),
  ('00000000-0000-0000-0000-0000000fd003', '00000000-0000-0000-0000-0000000fc001', '00000000-0000-0000-0000-0000000fe001', 'Вера К', 'active'),
  ('00000000-0000-0000-0000-0000000fd004', '00000000-0000-0000-0000-0000000fc001', '00000000-0000-0000-0000-0000000fe003', 'Гриша К', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-0000000fd001', '00000000-0000-0000-0000-0000000fb001', 'test', now()),
  ('00000000-0000-0000-0000-0000000fd002', '00000000-0000-0000-0000-0000000fb001', 'test', now()),
  ('00000000-0000-0000-0000-0000000fd003', '00000000-0000-0000-0000-0000000fb003', 'test', now()),
  ('00000000-0000-0000-0000-0000000fd004', '00000000-0000-0000-0000-0000000fb002', 'test', now());
-- U9К: суббота 17:00 и 19:00 (две групповые), вратарская 20:00; U11К: суббота 16:00 и понедельник 18:00; U13К: понедельник 17:00
insert into weekly_schedule (id, group_id, weekday, starts_at, ends_at, location, kind) values
  ('00000000-0000-0000-0000-00000000f5a1', '00000000-0000-0000-0000-0000000fe001', 6, '17:00', '18:30', 'Исани', 'Групповая'),
  ('00000000-0000-0000-0000-00000000f5a2', '00000000-0000-0000-0000-0000000fe001', 6, '19:00', '20:00', 'Исани', 'Групповая'),
  ('00000000-0000-0000-0000-00000000f5a3', '00000000-0000-0000-0000-0000000fe001', 6, '20:00', '21:00', 'Исани', 'Вратарская'),
  ('00000000-0000-0000-0000-00000000f5a4', '00000000-0000-0000-0000-0000000fe002', 6, '16:00', '17:30', 'Исани', 'Групповая'),
  ('00000000-0000-0000-0000-00000000f5a5', '00000000-0000-0000-0000-0000000fe002', 1, '18:00', '19:30', 'Исани', 'Групповая'),
  ('00000000-0000-0000-0000-00000000f5a6', '00000000-0000-0000-0000-0000000fe003', 1, '17:00', '18:30', 'Красный парк', 'Групповая');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

-- К-08: права
select ok(has_function_privilege('authenticated', 'schedule_holiday_set(uuid[], date, date, text, boolean)', 'execute'), 'К-08: authenticated может вызвать schedule_holiday_set');
select ok(not has_function_privilege('anon', 'schedule_holiday_set(uuid[], date, date, text, boolean)', 'execute'), 'К-08: anon не может вызвать schedule_holiday_set');
select ok(not has_function_privilege('anon', 'schedule_holiday_preview(uuid[], date, date, text)', 'execute'), 'К-08: anon не может вызвать предпросмотр');
select ok(not has_function_privilege('authenticated', 'sdc_holiday_slots(uuid[], date, date)', 'execute'), 'К-08: служебная sdc_holiday_slots закрыта');
select ok(not has_table_privilege('authenticated', 'schedule_day_changes', 'insert'), 'К-08: прямой INSERT в таблицу исключений по-прежнему закрыт');

-- К-02: доступ только у администратора клуба
select as_user('00000000-0000-0000-0000-0000000fb001');
select throws_ok($$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-14', null, false)$$, '42501', null, 'К-02: родитель не может ставить каникулы');
reset role;
select as_user('00000000-0000-0000-0000-0000000fc101');
select throws_ok($$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-14', null, false)$$, '42501', null, 'К-02: тренер не может ставить каникулы');
select throws_ok($$select schedule_holiday_preview(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-14', null)$$, '42501', null, 'К-02: тренеру предпросмотр закрыт');
reset role;
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-14', null, false)$$, '42501', null, 'К-02: без входа отказ');
select as_user('00000000-0000-0000-0000-0000000fa002');
select throws_ok($$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-14', null, false)$$, '42501', null, 'К-02: администратор другого клуба не меняет чужие группы');
reset role;
select as_user('00000000-0000-0000-0000-0000000fa001');
select throws_ok($$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2000-01-01', '2000-01-10', null, false)$$, '22023', null, 'К-02: прошедший период отклонён');
select throws_ok($$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-06-01', null, false)$$, '22023', null, 'К-02: конец раньше начала отклонён');
select throws_ok($$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2100-06-01', null, false)$$, '22023', null, 'К-02: период длиннее 90 дней отклонён');
select throws_ok($$select schedule_holiday_set(array[]::uuid[], '2099-11-07', '2099-11-14', null, false)$$, '22023', null, 'К-02: без групп отклонено');
select throws_ok($$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe009'::uuid], '2099-11-07', '2099-11-14', null, false)$$, '42501', null, 'К-02: группа чужого клуба отклонена');

-- К-03: предпросмотр ничего не сохраняет. Период сб 07.11 ... вс 15.11: субботы 07 и 14, понедельники 09
create temp table pv (j jsonb);
grant all on pv to authenticated;
insert into pv select schedule_holiday_preview(array['00000000-0000-0000-0000-0000000fe001'::uuid, '00000000-0000-0000-0000-0000000fe002'::uuid, '00000000-0000-0000-0000-0000000fe003'::uuid], '2099-11-07', '2099-11-15', 'Новый год');
reset role;
select is((select (x->>'cancel')::int from pv, jsonb_array_elements(j->'groups') x where x->>'name' = 'U9К'), 2, 'К-03: U9К: две субботы (07 и 14), вторая групповая 19:00 не считается отдельной');
select is((select (x->>'cancel')::int from pv, jsonb_array_elements(j->'groups') x where x->>'name' = 'U11К'), 3, 'К-03: U11К: две субботы и один понедельник');
select is((select (x->>'multi')::int from pv, jsonb_array_elements(j->'groups') x where x->>'name' = 'U9К'), 2, 'К-03: предпросмотр помечает дни с двумя групповыми слотами (U9К)');
select is((select x->>'resume' from pv, jsonb_array_elements(j->'groups') x where x->>'name' = 'U13К'), '2099-11-16', 'К-03: возобновление U13К в понедельник 16.11');
select is((select (j->>'families')::int from pv), 2, 'К-03: получат 2 семьи (родитель с детьми из двух групп считается один раз, выключенные уведомления нет)');
select is((select j->>'text' from pv), E'Каникулы. Новый год.\nU11К: каникулы, тренировок нет с сб 07.11 по вс 15.11. Тренировки возобновятся пн 16.11\nU13К: каникулы, тренировок нет с пн 09.11 по вс 15.11. Тренировки возобновятся пн 16.11\nU9К: каникулы, тренировок нет с сб 07.11 по вс 15.11. Тренировки возобновятся сб 21.11', 'К-03: предпросмотр отдает текст сообщения для родителей');
select is((select count(*)::int from schedule_day_changes), 0, 'К-03: предпросмотр ничего не сохраняет');
select is((select count(*)::int from notifications where kind = 'schedule_change'), 0, 'К-03: предпросмотр ничего не ставит в очередь');

-- К-05 (рассылка выключена): отмена сохраняется, сообщений нет
select as_user('00000000-0000-0000-0000-0000000fa001');
create temp table r1 (n serial, j jsonb);
grant all on sequence r1_n_seq to authenticated;
grant all on r1 to authenticated;
insert into r1 (j) select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid, '00000000-0000-0000-0000-0000000fe002'::uuid, '00000000-0000-0000-0000-0000000fe003'::uuid], '2099-11-07', '2099-11-15', 'Новый год', true);
reset role;
select is((select (j->>'cancelled')::int from r1 where n = 1), 6, 'К-01: отменено 6 тренировок (U9К 2, U11К 3, U13К 1)');
select is((select count(*)::int from schedule_day_changes where holiday and cancelled), 6, 'К-01: шесть строк с holiday = true');
select is((select count(*)::int from schedule_day_changes where slot_id = '00000000-0000-0000-0000-00000000f5a2' or slot_id = '00000000-0000-0000-0000-00000000f5a3'), 0, 'К-01: вторая групповая и вратарская тренировки не затронуты');
select is((select count(*)::int from notifications where kind = 'schedule_change'), 0, 'К-05: при выключенном schedule.notify сообщений нет');
select is((select count(*)::int from schedule_day_change_log where action = 'set'), 6, 'К-09: журнал получил 6 записей');

-- К-06: календарь родителя показывает отмену
select as_user('00000000-0000-0000-0000-0000000fb001');
select is((select event_status from parent_calendar('00000000-0000-0000-0000-0000000fd001', '2099-11-07', '2099-11-07') where event_type = 'training' and title not like 'Вратарская%' limit 1), 'cancelled', 'К-06: календарь родителя: тренировка отменена');
reset role;

-- К-04: повтор не дублирует, день с отметкой не отменяется
select as_user('00000000-0000-0000-0000-0000000fa001');
insert into r1 (j) select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-15', 'Новый год', true);
reset role;
select is((select (j->>'cancelled')::int from r1 where n = 2), 0, 'К-04: повторный запуск ничего не меняет');
-- К-03: все уже отменено: получателей и текста нет (отправлять нечего)
select as_user('00000000-0000-0000-0000-0000000fa001');
create temp table pv2 (j jsonb);
insert into pv2 select schedule_holiday_preview(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-15', null);
select is((select (j->>'families')::int from pv2), 0, 'К-03: отменять нечего: получателей 0');
select ok((select j->>'text' from pv2) is null, 'К-03: отменять нечего: текста нет');
reset role;
-- Контракты БД (docs/DB_CONTRACTS.md): вызов в обход экрана, чужой клуб, таблица
select as_user('00000000-0000-0000-0000-0000000fc101');
select throws_ok($$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-14', null, false)$$, '42501', null, '[public.schedule_holiday_set(uuid[],date,date,text,boolean)] direct');
select throws_ok($$select schedule_holiday_preview(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-14', null)$$, '42501', null, '[public.schedule_holiday_preview(uuid[],date,date,text)] direct');
select throws_ok($$select schedule_holiday_clear(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-15', false)$$, '42501', null, '[public.schedule_holiday_clear(uuid[],date,date,boolean)] direct');
select throws_ok($$select 1 from public.schedule_day_changes$$, '42501', null, '[public.schedule_day_changes] rls');
reset role;
select throws_ok($$insert into public.schedule_day_changes (group_id, day, slot_id, cancelled, holiday) values ('00000000-0000-0000-0000-0000000fe001', '2099-11-07', '00000000-0000-0000-0000-0000000fffff', true, true)$$, '23503', null, '[public.schedule_day_changes] constraint');
create temp table foreign_try (k text, state text);
grant all on foreign_try to authenticated;
create temp table before_foreign as select to_jsonb(c) j from public.schedule_day_changes c;
create function pg_temp.try(k text, q text) returns void language plpgsql as $$ begin execute q; insert into foreign_try values (k, 'ok'); exception when others then insert into foreign_try values (k, sqlstate); end $$;
select as_user('00000000-0000-0000-0000-0000000fa002');
select pg_temp.try('set', $$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-15', null, true)$$);
select pg_temp.try('preview', $$select schedule_holiday_preview(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-15', null)$$);
select pg_temp.try('clear', $$select schedule_holiday_clear(array['00000000-0000-0000-0000-0000000fe001'::uuid], '2099-11-07', '2099-11-15', true)$$);
reset role;
create temp view foreign_same as select not exists ((select j from before_foreign except select to_jsonb(c) from public.schedule_day_changes c) union all (select to_jsonb(c) from public.schedule_day_changes c except select j from before_foreign))
  and (select count(*) from before_foreign) > 0 as ok;
select ok((select state from foreign_try where k = 'set') = '42501' and (select ok from foreign_same), '[public.schedule_holiday_set(uuid[],date,date,text,boolean)] cross-club');
select ok((select state from foreign_try where k = 'preview') = '42501' and (select ok from foreign_same), '[public.schedule_holiday_preview(uuid[],date,date,text)] cross-club');
select ok((select state from foreign_try where k = 'clear') = '42501' and (select ok from foreign_same), '[public.schedule_holiday_clear(uuid[],date,date,boolean)] cross-club');
-- администратор без клуба не может смешать группы двух клубов в одном запуске
update users set club_id = null where id = '00000000-0000-0000-0000-0000000fa002';
select as_user('00000000-0000-0000-0000-0000000fa002');
select ok((select count(*) from pg_temp.foreign_try) = 3, 'контракты: три попытки чужого клуба записаны');
select pg_temp.try('mixed', $$select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid, '00000000-0000-0000-0000-0000000fe009'::uuid], '2099-11-07', '2099-11-15', null, true)$$);
reset role;
select ok((select state from foreign_try where k = 'mixed') in ('22023', '42501') and (select ok from foreign_same), 'К-02: группы двух клубов в одном запуске отклонены');

-- К-05 (рассылка включена): одно сообщение на семью на весь период
insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-0000000fc001', 'schedule.notify', 'on', '');
select as_user('00000000-0000-0000-0000-0000000fa001');
select schedule_holiday_clear(array['00000000-0000-0000-0000-0000000fe001'::uuid, '00000000-0000-0000-0000-0000000fe002'::uuid, '00000000-0000-0000-0000-0000000fe003'::uuid], '2099-11-07', '2099-11-15', false);
reset role;
select is((select count(*)::int from schedule_day_changes), 0, 'К-07: снятие каникул удалило отмены');
select as_user('00000000-0000-0000-0000-0000000fa001');
insert into r1 (j) select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid, '00000000-0000-0000-0000-0000000fe002'::uuid, '00000000-0000-0000-0000-0000000fe003'::uuid], '2099-11-07', '2099-11-15', 'Новый год', true);
reset role;
select is((select count(*)::int from notifications where kind = 'schedule_change'), 2, 'К-05: два сообщения: родитель К1 (две группы) и родитель К2; выключенные уведомления не получают');
select is((select count(*)::int from notifications where kind = 'schedule_change' and user_id = '00000000-0000-0000-0000-0000000fb001'), 1, 'К-05: у семьи с детьми из двух групп одно сообщение');
select ok((select text from notifications where kind = 'schedule_change' and user_id = '00000000-0000-0000-0000-0000000fb001') like 'Каникулы. Новый год.%U11К: каникулы, тренировок нет с сб 07.11 по вс 15.11%Дети: Боря К%U9К: каникулы%Дети: Аня К', 'К-05: текст: строка по каждой группе, даты, дети');
select is((select cardinality(player_ids) from notifications where kind = 'schedule_change' and user_id = '00000000-0000-0000-0000-0000000fb001'), 2, 'К-05: в сообщении оба ребёнка (проверка согласия при отправке)');
select as_user('00000000-0000-0000-0000-0000000fa001');
insert into r1 (j) select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid, '00000000-0000-0000-0000-0000000fe002'::uuid, '00000000-0000-0000-0000-0000000fe003'::uuid], '2099-11-07', '2099-11-15', 'Новый год', true);
reset role;
select is((select count(*)::int from notifications where kind = 'schedule_change'), 2, 'К-05: повтор без новых отмен сообщений не ставит');

-- К-07: снятие с оповещением тем, кому писали
select as_user('00000000-0000-0000-0000-0000000fa001');
insert into r1 (j) select schedule_holiday_clear(array['00000000-0000-0000-0000-0000000fe001'::uuid, '00000000-0000-0000-0000-0000000fe002'::uuid, '00000000-0000-0000-0000-0000000fe003'::uuid], '2099-11-07', '2099-11-15', true);
reset role;
select is((select count(*)::int from notifications where kind = 'schedule_change'), 4, 'К-07: снятие каникул оповестило тех же двух родителей');
select ok(exists (select 1 from notifications where kind = 'schedule_change' and text like '%каникулы отменены, тренировки проходят как обычно%'), 'К-07: текст «тренировки проходят как обычно»');
select is((select count(*)::int from schedule_day_change_log where action = 'clear'), 12, 'К-09: журнал хранит снятия (6 + 6)');

-- К-04: отметки: день с посещаемостью не отменяется
insert into sessions (id, group_id, starts_at, source_key, class) values
  ('00000000-0000-0000-0000-00000000f5e1', '00000000-0000-0000-0000-0000000fe003', ('2099-11-09 17:00'::timestamp at time zone 'Asia/Tbilisi'), 'ATT|2099-11-09', 'regular');
insert into attendance (session_id, player_id, status) values ('00000000-0000-0000-0000-00000000f5e1', '00000000-0000-0000-0000-0000000fd004', 'present');
select as_user('00000000-0000-0000-0000-0000000fa001');
insert into r1 (j) select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe003'::uuid], '2099-11-07', '2099-11-15', null, false);
reset role;
select is((select (j->>'skipped_marked')::int from r1 where n = 6), 1, 'К-04: день с отмеченной посещаемостью пропущен');
select is((select count(*)::int from schedule_day_changes where group_id = '00000000-0000-0000-0000-0000000fe003'), 0, 'К-04: отмена на день с отметками не поставлена');

-- К-11: число расчетов получателей не зависит от числа семей (0427; иначе большой филиал не укладывается в лимит 8 секунд)
delete from schedule_day_changes where group_id in ('00000000-0000-0000-0000-0000000fe001', '00000000-0000-0000-0000-0000000fe002');
delete from notifications where kind = 'schedule_change';
insert into users (id, telegram_id, display_name, is_admin) select ('00000000-0000-0000-0000-0000001b' || lpad(i::text, 4, '0'))::uuid, 880100 + i, 'Родитель К-11 ' || i, false from generate_series(1, 30) i;
insert into players (id, club_id, group_id, full_name, status)
  select ('00000000-0000-0000-0000-0000001d' || lpad(i::text, 4, '0'))::uuid, '00000000-0000-0000-0000-0000000fc001', case when i % 2 = 0 then '00000000-0000-0000-0000-0000000fe001'::uuid else '00000000-0000-0000-0000-0000000fe002'::uuid end, 'Ребенок К-11 ' || i, 'active' from generate_series(1, 30) i;
insert into player_guardians (player_id, user_id, consent_version, consent_given_at)
  select ('00000000-0000-0000-0000-0000001d' || lpad(i::text, 4, '0'))::uuid, ('00000000-0000-0000-0000-0000001b' || lpad(i::text, 4, '0'))::uuid, 'test', now() from generate_series(1, 30) i;
-- прежний клиент: группа, которой нет в запросе, не меняется, состав ответа прежний
insert into schedule_day_changes (group_id, day, slot_id, cancelled, note, holiday, created_by)
  select group_id, '2099-11-09', id, true, 'Не из запроса', true, '00000000-0000-0000-0000-0000000fa001' from weekly_schedule where group_id = '00000000-0000-0000-0000-0000000fe003' and weekday = 1 and kind = 'Групповая' limit 1;
create temp table other_group as select to_jsonb(c) j from schedule_day_changes c where group_id = '00000000-0000-0000-0000-0000000fe003';
create temp view other_same as select (select count(*) from other_group) = 1 and (select array_agg(j) from other_group) = (select array_agg(to_jsonb(c)) from schedule_day_changes c where group_id = '00000000-0000-0000-0000-0000000fe003') as ok;
set local track_functions = 'all';
create temp table calls as select coalesce(pg_stat_get_xact_function_calls('public.sdc_recipients(uuid,date)'::regprocedure), 0) n;
select as_user('00000000-0000-0000-0000-0000000fa001');
insert into r1 (j) select schedule_holiday_set(array['00000000-0000-0000-0000-0000000fe001'::uuid, '00000000-0000-0000-0000-0000000fe002'::uuid], '2099-11-07', '2099-11-15', null, true);
reset role;
select is((select (j->>'queued')::int from r1 order by n desc limit 1), 31, 'К-11: 31 семья получила сообщение');
select is((select pg_stat_get_xact_function_calls('public.sdc_recipients(uuid,date)'::regprocedure) - n from calls), 2::bigint, 'К-11: отмена: получатели посчитаны по одному разу на группу (2 группы, 31 семья)');
select is((select array_agg(distinct cardinality(player_ids)) from notifications where kind = 'schedule_change' and user_id::text like '00000000-0000-0000-0000-0000001b%'), array[1], 'К-11: в сообщении каждой семьи только ее ребенок');
select ok((select ok from other_same) and (select array_agg(k order by k) from r1, jsonb_object_keys(j) k where n = (select max(n) from r1)) = array['cancelled', 'notify_enabled', 'queued', 'skipped_already', 'skipped_marked'],
  '[public.schedule_holiday_set(uuid[],date,date,text,boolean)] legacy');
truncate calls;
insert into calls select pg_stat_get_xact_function_calls('public.sdc_recipients(uuid,date)'::regprocedure);
select as_user('00000000-0000-0000-0000-0000000fa001');
insert into r1 (j) select schedule_holiday_clear(array['00000000-0000-0000-0000-0000000fe001'::uuid, '00000000-0000-0000-0000-0000000fe002'::uuid], '2099-11-07', '2099-11-15', true);
reset role;
select is((select (j->>'queued')::int from r1 order by n desc limit 1), 31, 'К-11: снятие оповестило ту же 31 семью');
select is((select pg_stat_get_xact_function_calls('public.sdc_recipients(uuid,date)'::regprocedure) - n from calls), 2::bigint, 'К-11: снятие: получатели посчитаны по одному разу на группу');
select ok((select ok from other_same) and (select array_agg(k order by k) from r1, jsonb_object_keys(j) k where n = (select max(n) from r1)) = array['cleared', 'notify_enabled', 'queued'],
  '[public.schedule_holiday_clear(uuid[],date,date,boolean)] legacy');

select * from finish();
rollback;
