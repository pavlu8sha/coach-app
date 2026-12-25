-- pgTAP 0452 (#911): сообщения бота тренерам. Условия: docs/acceptance/coach-notify-911.md, У1–У9. Два вымышленных клуба.
begin;
create extension if not exists pgtap;
select no_plan();
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0452-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
end $$;
create or replace function pg_temp.mon() returns date language sql stable as $$ select date_trunc('week', now() at time zone 'Asia/Tbilisi')::date + 7 $$;
-- конец операции: отложенные триггеры срабатывают, как при commit; возвращает «кому: текст» и очищает очередь
create or replace function pg_temp.sent(k text default 'coach_changes') returns text language plpgsql as $$
declare t text;
begin
  perform set_config('role', 'none', true);
  set constraints all immediate; set constraints all deferred;
  select string_agg(right(user_id::text, 2) || ': ' || split_part(text, E'\nВсе занятия', 1), ' | ' order by user_id) into t from public.notifications where kind = k and user_id::text like '%-0452-%';
  delete from public.notifications where user_id::text like '%-0452-%';
  return coalesce(t, '');
end $$;
create or replace function pg_temp.d(n int) returns text language sql stable security definer as $$ select public.sdc_when(pg_temp.mon() + n) $$;

insert into clubs (id, name) values (pg_temp.u(1), 'Клуб А449'), (pg_temp.u(2), 'Клуб Б449');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role, notifications_enabled) values
  (pg_temp.u(10), 945100, 'Админ', true, pg_temp.u(1), null, true), (pg_temp.u(11), 945101, 'Тренер', false, pg_temp.u(1), 'coach', true),
  (pg_temp.u(12), 945102, 'Второй', false, pg_temp.u(1), 'coach', true), (pg_temp.u(13), 945103, 'Отключил', false, pg_temp.u(1), 'coach', false),
  (pg_temp.u(14), 945104, 'Без карточки', false, pg_temp.u(1), 'coach', true), (pg_temp.u(15), 945105, 'Чужой', false, pg_temp.u(2), 'coach', true);
insert into groups (id, club_id, name, location) values (pg_temp.u(21), pg_temp.u(1), 'U10-A', 'Парк'), (pg_temp.u(22), pg_temp.u(1), 'U12', 'Парк'), (pg_temp.u(23), pg_temp.u(2), 'U10-A', null);
insert into coach_groups (user_id, group_id) select pg_temp.u(c), pg_temp.u(g) from (values (11, 21), (11, 22), (12, 21), (12, 22), (13, 21), (14, 21), (15, 23)) v(c, g);
insert into trainers (id, club_id, user_id, display_name, log_name) values (pg_temp.u(31), pg_temp.u(1), pg_temp.u(11), 'Тренер', 'Паша'), (pg_temp.u(32), pg_temp.u(1), pg_temp.u(12), 'Второй', 'Гио'),
  (pg_temp.u(33), pg_temp.u(1), pg_temp.u(13), 'Отключил', 'Дима'), (pg_temp.u(35), pg_temp.u(2), pg_temp.u(15), 'Чужой', 'Паша');
insert into trainer_groups (club_id, trainer_id, group_id, valid_from) values (pg_temp.u(1), pg_temp.u(31), pg_temp.u(21), pg_temp.mon() - 30), (pg_temp.u(1), pg_temp.u(33), pg_temp.u(21), pg_temp.mon() - 30),
  (pg_temp.u(2), pg_temp.u(35), pg_temp.u(23), pg_temp.mon() - 30);
insert into weekly_schedule (id, group_id, weekday, starts_at, ends_at, location, coaches, kind) values
  (pg_temp.u(41), pg_temp.u(21), 1, '17:00', '18:30', 'Парк', null, 'Групповая'), (pg_temp.u(42), pg_temp.u(21), 3, '17:00', '18:30', 'Парк', null, 'Групповая'),
  (pg_temp.u(43), pg_temp.u(22), 2, '18:00', '19:30', 'Парк', 'Женя, гио', 'Групповая'), (pg_temp.u(44), pg_temp.u(23), 1, '17:00', '18:00', null, 'Паша', 'Групповая');
delete from notifications where user_id::text like '%-0452-%';

create or replace function pg_temp.change(slot int, n int, t time, off boolean default false) returns void language plpgsql as $$
begin
  perform pg_temp.login(10);
  perform schedule_day_change_set((select group_id from weekly_schedule where id = pg_temp.u(slot)), pg_temp.mon() + n, pg_temp.u(slot), t, null, null, off, null, false);
end $$;

-- У1: по умолчанию выключено
select pg_temp.change(41, 0, '18:15');
select is(pg_temp.sent(), '', 'У1: без переключателя сообщений нет');
select pg_temp.login(11);
select throws_ok(format('select club_setting_write(%L, ''coach.notify_changes'', '''', ''on'')', pg_temp.u(1)), '42501', null, 'У1: тренер не включает');
select pg_temp.login(10);
select throws_ok(format('select club_setting_write(%L, ''coach.notify_changes'', '''', ''on'')', pg_temp.u(2)), '42501', null, 'У1: чужой клуб');
select lives_ok(format('select club_setting_write(%L, ''coach.notify_changes'', '''', ''on''), club_setting_write(%1$L, ''coach.notify_marks'', '''', ''on'')', pg_temp.u(1)), 'У1: администратор включает оба');

-- У2, У3: изменение на день
select pg_temp.change(41, 0, '19:00');
select is(pg_temp.sent(), '11: U10-A: время тренировки в ' || pg_temp.d(0) || ' изменено: 19:00 вместо 17:00', 'У2, У3: только тренер группы; отключивший бота, без карточки и чужой клуб не получают');
select pg_temp.change(41, 0, '19:00');
select is(pg_temp.sent(), '', 'У5: повтор без изменений ничего не шлет');
select pg_temp.change(43, 1, null, true);
select is(pg_temp.sent(), '12: U12: тренировка в ' || pg_temp.d(1) || ' в 18:00 отменена', 'У2: имя в расписании занятия');
select pg_temp.login(10);
select lives_ok($$select schedule_day_change_clear(pg_temp.u(21), pg_temp.mon(), pg_temp.u(41), false)$$, 'возврат к расписанию');
select is(pg_temp.sent(), '11: U10-A: тренировка в ' || pg_temp.d(0) || ' снова в 17:00, как обычно', 'У3: возврат к обычному времени');
insert into schedule_day_changes (group_id, day, slot_id, new_starts, cancelled) values (pg_temp.u(21), pg_temp.mon() - 28, pg_temp.u(41), '12:00', false);
select is(pg_temp.sent(), '', 'У3: прошедший день не сообщаем');
select pg_temp.login(11);
select schedule_day_change_set(pg_temp.u(21), pg_temp.mon(), pg_temp.u(41), '20:00', null, null, false, null, false);
select is(pg_temp.sent(), '', 'У2: автору изменения сообщение не приходит');
select pg_temp.login(10);
select schedule_day_change_clear(pg_temp.u(21), pg_temp.mon(), pg_temp.u(41), false); select pg_temp.sent();

-- У3: перенос на другой день
select pg_temp.login(10);
select session_move_plan(pg_temp.u(21), pg_temp.mon() + 4, '16:00', pg_temp.mon(), false);
select is(pg_temp.sent(), '11: U10-A: тренировка ' || pg_temp.d(0) || ' в 17:00 перенесена на ' || pg_temp.d(4) || ' в 16:00', 'У3: перенос');
select pg_temp.login(10);
select session_special_delete((select id from sessions where group_id = pg_temp.u(21) and class = 'moved'), false);
select matches(pg_temp.sent(), '^11: U10-A: перенос отменен\. Тренировки .* не будет, тренировка .* в 17:00 ', 'У3: перенос отменен');

-- У5: каникулы на две группы и два дня одним сообщением
select pg_temp.login(10);
select schedule_day_change_clear(pg_temp.u(22), pg_temp.mon() + 1, pg_temp.u(43), false); select pg_temp.sent();
update weekly_schedule set coaches = 'Паша' where id = pg_temp.u(43);
select pg_temp.login(10);
select schedule_holiday_set(array[pg_temp.u(21), pg_temp.u(22)], pg_temp.mon(), pg_temp.mon() + 6, 'Каникулы', false);
select is(pg_temp.sent(), E'11: Изменения у ваших групп:\nU10-A: тренировки отменены: ' || pg_temp.d(0) || ', ' || pg_temp.d(2) || E'\nU12: тренировка в ' || pg_temp.d(1) || ' в 18:00 отменена. Каникулы', 'У5: каникулы одним сообщением');
select pg_temp.login(10);
select schedule_holiday_clear(array[pg_temp.u(21), pg_temp.u(22)], pg_temp.mon(), pg_temp.mon() + 6, false);
select matches(pg_temp.sent(), 'U10-A: тренировки снова по расписанию: .*U12: тренировка в .* снова в 18:00', 'У5: возврат каникул одним сообщением');

-- У4: матчи
insert into matches (id, club_id, team, played_on, starts_at, lifecycle_status, opponent, venue, kind) values (pg_temp.u(51), pg_temp.u(1), 'U10', pg_temp.mon() + 5, (pg_temp.mon() + 5 + time '14:00') at time zone 'Asia/Tbilisi', 'draft', 'Соперник', 'Стадион', 'friendly');
select is(pg_temp.sent(), '', 'У4: черновик не сообщаем');
update matches set lifecycle_status = 'published' where id = pg_temp.u(51);
select is(pg_temp.sent(), '11: Новый матч: U10 — Соперник, ' || pg_temp.d(5) || ' в 14:00. Место: Стадион', 'У4: новый матч команде группы');
update matches set starts_at = starts_at + interval '1 hour' where id = pg_temp.u(51);
select is(pg_temp.sent(), '11: Время матча изменено: U10 — Соперник, ' || pg_temp.d(5) || ' в 15:00 вместо ' || pg_temp.d(5) || ' в 14:00. Место: Стадион', 'У4: время матча');
update matches set venue = 'Парк' where id = pg_temp.u(51);
select is(pg_temp.sent(), '11: Место матча изменено: U10 — Соперник, ' || pg_temp.d(5) || ' в 15:00. Место: Парк', 'У4: место матча');
update matches set notes = 'x' where id = pg_temp.u(51);
select is(pg_temp.sent(), '', 'У4: прочие правки не сообщаем');
update matches set lifecycle_status = 'cancelled', cancelled_at = now() where id = pg_temp.u(51);
select is(pg_temp.sent(), '11: Матч отменен: U10 — Соперник, ' || pg_temp.d(5) || ' в 15:00', 'У4: отмена матча');
insert into matches (club_id, team, played_on, starts_at, lifecycle_status, opponent, technical) values
  (pg_temp.u(1), 'U10', current_date - 3, now() - interval '3 days', 'published', 'Прошлый', false), (pg_temp.u(1), 'U10', current_date + 9, now() + interval '9 days', 'published', 'Тех', true),
  (pg_temp.u(2), 'U10', current_date + 9, now() + interval '9 days', 'published', 'Чужой', false);
select is(pg_temp.sent(), '', 'У4: прошедший, технический и матч клуба без переключателя');
insert into matches (club_id, team, played_on, starts_at, lifecycle_status, opponent)
  select pg_temp.u(1), 'U10', pg_temp.mon() + n, (pg_temp.mon() + n + time '10:00') at time zone 'Asia/Tbilisi', 'published', repeat('Соперник ', 12) || n from generate_series(1, 40) n;
select matches(pg_temp.sent(), '^11: Изменения у ваших групп:.*И еще изменений: \d+$', 'У5: серия матчей одним сообщением, длинное сокращено');

-- У6: сбой очереди не отменяет изменение
alter table notifications add constraint t451 check (kind <> 'coach_changes') not valid;
select pg_temp.change(41, 0, '18:15');
select is(pg_temp.sent(), '', 'У6: сообщение не поставлено');
select is((select new_starts from schedule_day_changes where group_id = pg_temp.u(21) and day = pg_temp.mon()), '18:15'::time, 'У6: изменение сохранено');
select is((select count(*)::int from public.coach_notice_events), 0, 'служебная таблица очищена');
alter table notifications drop constraint t451;

-- У7: напоминание; день проверки: следующий понедельник, U10-A в 18:15
create or replace function pg_temp.at(t time, n int default 0) returns timestamptz language sql stable as $$ select (pg_temp.mon() + n + t) at time zone 'Asia/Tbilisi' $$;
insert into players (id, club_id, full_name, status, group_id) values (pg_temp.u(61), pg_temp.u(1), 'Игрок', 'active', pg_temp.u(21));
select pg_temp.sent();
select is(public.coach_marks_remind(pg_temp.at('20:30')), 0, 'У7: раньше 21:00 не напоминаем');
select is(public.coach_marks_remind(pg_temp.at('21:00')), 1, 'У7: в 21:00 одно сообщение');
select is(pg_temp.sent('coach_marks'), E'11: Сегодня не отмечены тренировки:\n18:15 U10-A\nОткройте «Отметки» в приложении.', 'У7: текст без имен детей');
select is(public.coach_marks_remind(pg_temp.at('21:00', 1)), 0, 'У7: группа без активных игроков не напоминаем');
insert into sessions (id, group_id, starts_at, kind, class, source_key) values (pg_temp.u(71), pg_temp.u(21), pg_temp.at('18:15'), 'training', 'regular', 'ATT|' || pg_temp.mon());
select is(public.coach_marks_remind(pg_temp.at('21:00')), 1, 'У7: открытый пустой журнал не считается отмеченным');
select pg_temp.sent();
insert into attendance (session_id, player_id, status) values (pg_temp.u(71), pg_temp.u(61), 'present');
select is(public.coach_marks_remind(pg_temp.at('21:00')), 0, 'У7: отмечено хотя бы у одного игрока');
select pg_temp.sent();
insert into sessions (group_id, starts_at, kind, class, moved_from, source_key) values (pg_temp.u(21), pg_temp.at('16:00', 4), 'training', 'moved', pg_temp.mon() + 2, 'ATT|' || (pg_temp.mon() + 4) || '|moved|1600|' || (pg_temp.mon() + 2));
select pg_temp.sent();
select is(public.coach_marks_remind(pg_temp.at('21:00', 2)), 0, 'У7: занятие перенесено на другой день');
select is(public.coach_marks_remind(pg_temp.at('21:00', 4)), 1, 'У7: перенесенное на сегодня напоминаем');
select pg_temp.sent();
-- U12 во вторник ведет Гио по имени в расписании: перенос на пятницу напоминает и ему
insert into players (id, club_id, full_name, status, group_id) values (pg_temp.u(62), pg_temp.u(1), 'Игрок Б', 'active', pg_temp.u(22));
update weekly_schedule set coaches = 'Женя, гио' where id = pg_temp.u(43);
insert into sessions (group_id, starts_at, kind, class, moved_from, source_key) values (pg_temp.u(22), pg_temp.at('17:00', 5), 'training', 'moved', pg_temp.mon() + 1, 'ATT|' || (pg_temp.mon() + 5) || '|moved|1700|' || (pg_temp.mon() + 1));
select pg_temp.sent();
select is(public.coach_marks_remind(pg_temp.at('21:00', 5)), 1, 'У7: перенесенное занятие с заменой напоминаем тренеру из расписания');
select is(pg_temp.sent('coach_marks'), E'12: Сегодня не отмечены тренировки:\n17:00 U12\nОткройте «Отметки» в приложении.', 'У7: сообщение получает замена');
insert into notifications (user_id, kind, text, created_at) values (pg_temp.u(11), 'coach_marks', 'уже было', pg_temp.at('21:00', 4));
select is(public.coach_marks_remind(pg_temp.at('21:30', 4)), 0, 'У7: второй раз за день не шлем');

-- новые триггеры не меняют доступ и ограничения таблиц
insert into sessions (group_id, starts_at, kind) values (pg_temp.u(23), pg_temp.at('17:00'), 'training');
select pg_temp.login(15);
select is((select array[count(*) filter (where group_id = pg_temp.u(23)), count(*) filter (where group_id <> pg_temp.u(23))]::int[] from sessions), array[1, 0], '[public.sessions] rls');
select is((select array[count(*) filter (where club_id = pg_temp.u(2)), count(*) filter (where club_id <> pg_temp.u(2))]::int[] from matches), array[1, 0], '[public.matches] rls');
select throws_ok($$select count(*) from schedule_day_changes$$, '42501', null, '[public.schedule_day_changes] rls');
select throws_ok($$select count(*) from public.coach_notice_events$$, '42501', null, '[public.coach_notice_events] rls');
reset role;
select throws_ok($$insert into sessions (group_id, starts_at, kind, class, moved_from) values (pg_temp.u(21), now(), 'training', 'regular', current_date)$$, '23514', null, '[public.sessions] constraint');
select throws_ok($$insert into matches (club_id, team, played_on, lifecycle_status) values (pg_temp.u(1), 'U10', current_date, 'published')$$, '23514', null, '[public.matches] constraint');
select throws_ok($$insert into schedule_day_changes (group_id, day, slot_id, cancelled) values (pg_temp.u(21), pg_temp.mon() + 14, pg_temp.u(41), false)$$, '23514', null, '[public.schedule_day_changes] constraint');

select throws_ok($$insert into public.coach_notice_events (club_id, key, kind, title, day, line, gids, days) values (pg_temp.u(1), 'k', 'other', 't', current_date, 'l', '{}', '{}')$$, '23514', null, '[public.coach_notice_events] constraint');
-- У9
select is((select count(*)::int from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.pronamespace = 'public'::regnamespace
            and (p.proname like 'coach\_notify\_%' or p.proname = 'coach_marks_remind') and has_function_privilege(r, p.oid, 'execute')), 0, 'У9: функции закрыты');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role']) r where has_table_privilege(r, 'public.coach_notice_events', 'select,insert,update,delete')), 0, 'У9: таблица закрыта');
select * from finish();
rollback;
