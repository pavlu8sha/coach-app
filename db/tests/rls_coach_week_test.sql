-- pgTAP 0448 (#911): неделя тренера. Условия: docs/acceptance/coach-week-911.md, Н2–Н6. Два вымышленных клуба.
begin;
create extension if not exists pgtap;
select no_plan();
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0448-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
end $$;
-- следующий понедельник по Тбилиси: у следующей недели всегда семь дней, тест не зависит от дня запуска
create or replace function pg_temp.mon() returns date language sql stable as $$ select date_trunc('week', now() at time zone 'Asia/Tbilisi')::date + 7 $$;
create or replace function pg_temp.wk(nxt boolean, who text default 'all') returns text language sql as $$
  select coalesce(string_agg(concat_ws(' ', (v ->> 'day')::date - pg_temp.mon(), v ->> 'time', v ->> 'name',
           case when (v ->> 'cancelled')::boolean then 'X' end, '>' || ((v ->> 'to_day')::date - pg_temp.mon()) || '@' || (v ->> 'to_time'),
           '<' || ((v ->> 'from_day')::date - pg_temp.mon()), case when (v ->> 'unscheduled')::boolean then 'U' end), ', ' order by o), '')
    from jsonb_array_elements(public.coach_week(pg_temp.u(1), nxt) -> 'items') with ordinality x(v, o)
   where who = 'all' or (v ->> 'mine')::boolean $$;

insert into clubs (id, name) values (pg_temp.u(1), 'Клуб А448'), (pg_temp.u(2), 'Клуб Б448');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (pg_temp.u(11), 944801, 'Тренер', false, pg_temp.u(1), 'coach'), (pg_temp.u(12), 944802, 'Родитель', false, pg_temp.u(1), 'parent'),
  (pg_temp.u(13), 944803, 'Без карточки', false, pg_temp.u(1), 'coach'), (pg_temp.u(14), 944804, 'Ребенок', false, pg_temp.u(1), 'child'),
  (pg_temp.u(15), 944805, 'Чужой', false, pg_temp.u(2), 'coach');
insert into groups (id, club_id, name, location) values (pg_temp.u(21), pg_temp.u(1), 'U10-A', 'Парк'), (pg_temp.u(22), pg_temp.u(1), 'U12', null),
  (pg_temp.u(23), pg_temp.u(2), 'U14', null), (pg_temp.u(24), pg_temp.u(1), 'Индивидуальные', null), (pg_temp.u(25), pg_temp.u(1), 'U15', null);
insert into coach_groups (user_id, group_id) values (pg_temp.u(11), pg_temp.u(21)), (pg_temp.u(11), pg_temp.u(25)), (pg_temp.u(13), pg_temp.u(22)), (pg_temp.u(14), pg_temp.u(21)), (pg_temp.u(15), pg_temp.u(23));
insert into trainers (id, club_id, user_id, display_name, log_name) values (pg_temp.u(31), pg_temp.u(1), pg_temp.u(11), 'Тренер', 'Паша');
insert into trainer_groups (club_id, trainer_id, group_id, valid_from, valid_to, ended_at) values
  (pg_temp.u(1), pg_temp.u(31), pg_temp.u(21), pg_temp.mon() - 30, null, null),
  (pg_temp.u(1), pg_temp.u(31), pg_temp.u(25), pg_temp.mon() - 30, pg_temp.mon() + 1, now()); -- U15: назначение до вторника
insert into weekly_schedule (id, group_id, weekday, starts_at, ends_at, location, coaches, kind) values
  (pg_temp.u(41), pg_temp.u(21), 1, '17:00', '18:30', null, 'Гио', 'Групповая'), (pg_temp.u(42), pg_temp.u(21), 2, '17:00', '18:30', 'Зал', 'Гио', 'Групповая'),
  (pg_temp.u(43), pg_temp.u(21), 3, '17:00', '18:30', 'Зал', 'Гио', 'Групповая'), (pg_temp.u(44), pg_temp.u(21), 4, '17:00', '18:30', 'Зал', 'Гио', 'Групповая'),
  (pg_temp.u(45), pg_temp.u(22), 1, '18:00', '19:00', 'Зал', 'Гио,  паша ', 'Групповая'), (pg_temp.u(46), pg_temp.u(22), 2, '18:00', '19:00', 'Зал', 'Гио, Пашанян', 'Групповая'),
  (pg_temp.u(47), pg_temp.u(23), 1, '10:00', '11:00', 'Зал', 'Паша', 'Групповая'), (pg_temp.u(48), pg_temp.u(24), 6, '11:00', '12:00', 'Парк', 'Паша', 'Индивидуальная'),
  (pg_temp.u(49), pg_temp.u(25), 1, '20:00', '21:00', null, null, 'Групповая'), (pg_temp.u(50), pg_temp.u(25), 3, '20:00', '21:00', null, null, 'Групповая');
insert into schedule_day_changes (group_id, day, slot_id, new_starts, new_ends, new_location, cancelled) values
  (pg_temp.u(21), pg_temp.mon() + 1, pg_temp.u(42), '19:15', '20:00', 'Стадион', false), (pg_temp.u(21), pg_temp.mon() + 2, pg_temp.u(43), null, null, null, true);
insert into sessions (group_id, starts_at, kind, class, moved_from) values
  (pg_temp.u(21), (pg_temp.mon() + 4 + time '16:00') at time zone 'Asia/Tbilisi', 'training', 'moved', pg_temp.mon() + 3),
  (pg_temp.u(22), (pg_temp.mon() + 6 + time '23:30') at time zone 'Asia/Tbilisi', 'training', 'unscheduled', null);
insert into individual_templates (club_id, isodow, start_time, end_time, goalkeepers) values (pg_temp.u(1), 6, '11:00', '12:00', false), (pg_temp.u(1), 6, '12:00', '13:00', true), (pg_temp.u(1), 7, '11:00', '12:00', false), (pg_temp.u(2), 6, '09:00', '10:00', false);
insert into individual_sessions (club_id, external_id, starts_at, ends_at, goalkeepers, auto) values (pg_temp.u(1), ind_ext_id(pg_temp.mon() + 5, '11:00', false), pg_temp.mon() + 5 + time '11:00', pg_temp.mon() + 5 + time '12:00', false, true);
insert into individual_skips (club_id, external_id) values (pg_temp.u(1), ind_ext_id(pg_temp.mon() + 6, '11:00', false)); -- каникулы: воскресной индивидуальной нет
insert into extra_sessions (club_id, starts_on, starts_time, place, cancelled_at) values (pg_temp.u(1), pg_temp.mon() + 4, '10:00', 'Парк', null), (pg_temp.u(1), pg_temp.mon() + 4, '11:00', 'Парк', now()), (pg_temp.u(2), pg_temp.mon() + 4, '09:00', 'Парк', null);
insert into matches (club_id, team, played_on, starts_at, lifecycle_status, opponent, technical, goals_for, goals_against, cancelled_at)
select pg_temp.u(c), team, pg_temp.mon(), (pg_temp.mon() + d + t) at time zone 'Asia/Tbilisi', st, opp, tech, gf, gf, can from (values
  (1, 'U10', 5, time '00:00', 'published', 'Свой', false, null::int, null::timestamptz), (1, 'U12', 6, time '23:59', 'published', 'Другой', false, null, null),
  (1, 'U10', 7, time '00:00', 'published', 'После недели', false, null, null), (1, 'U10', 5, time '09:00', 'draft', 'Черновик', false, null, null),
  (1, 'U10', 5, time '09:00', 'published', 'Отмененный', false, null, now()), (1, 'U10', 5, time '09:00', 'published', 'Сыгранный', false, 1, null),
  (1, 'U10', 5, time '09:00', 'published', 'Технический', true, null, null), (2, 'U10', 5, time '09:00', 'published', 'Чужой клуб', false, null, null)) v(c, team, d, t, st, opp, tech, gf, can);

select pg_temp.login(11);
set local time zone 'America/Los_Angeles';
-- Н2–Н4: порядок, изменение, отмена, перенос, шаблоны, каникулы, матчи, границы недели, без чужого клуба
select is(pg_temp.wk(true), '0 17:00 U10-A, 0 18:00 U12, 0 20:00 U15, 1 18:00 U12, 1 19:15 U10-A, 2 17:00 U10-A X, 2 20:00 U15, 3 17:00 U10-A >4@16:00, '
  || '4 10:00 Дополнительная, 4 16:00 U10-A <3, 5 00:00 U10, 5 11:00 Индивидуальная, 5 12:00 Вратарская, 6 23:30 U12 U, 6 23:59 U12',
  '[public.coach_week(uuid,boolean)] direct');
select is(pg_temp.wk(true, 'mine'), '0 17:00 U10-A, 0 18:00 U12, 0 20:00 U15, 1 19:15 U10-A, 2 17:00 U10-A X, 3 17:00 U10-A >4@16:00, 4 16:00 U10-A <3, 5 00:00 U10, 5 11:00 Индивидуальная',
  'Н5: своя группа, имя в расписании целиком и без учета регистра, назначение действует только до своего дня');
select is((select jsonb_build_array(v -> 'end', v -> 'original', v -> 'location') from jsonb_array_elements(coach_week(pg_temp.u(1), true) -> 'items') v where v ->> 'time' = '19:15'), '["20:00", "17:00", "Стадион"]'::jsonb, 'Н4: новое время, прежнее время и место');
select is((select v ->> 'location' from jsonb_array_elements(coach_week(pg_temp.u(1), true) -> 'items') with ordinality x(v, o) where o = 1), 'Парк', 'место группы, когда у слота его нет');
select is((select array[(r ->> 'from')::date - pg_temp.mon(), (r ->> 'to')::date - pg_temp.mon()] from coach_week(pg_temp.u(1), true) r), array[0, 6], 'Н2: следующая неделя целиком');
select is((select array[(r ->> 'from') = (r ->> 'day'), (r ->> 'day')::date = (now() at time zone 'Asia/Tbilisi')::date, (r ->> 'to')::date = pg_temp.mon() - 1] from coach_week(pg_temp.u(1)) r), array[true, true, true], 'Н2: эта неделя с сегодня до воскресенья по поясу клуба');
select ok(not exists (select 1 from jsonb_array_elements(coach_week(pg_temp.u(1)) -> 'items') v where (v ->> 'day')::date not between (now() at time zone 'Asia/Tbilisi')::date and pg_temp.mon() - 1), 'Н2: дней вне этой недели нет');
select is((select string_agg(distinct k, ',' order by k) from jsonb_array_elements(coach_week(pg_temp.u(1), true) -> 'items') v, jsonb_object_keys(v) k),
  'cancelled,coaches,day,end,from_day,kind,location,mine,name,opponent,original,time,to_day,to_time,type,unscheduled', 'Н6: полей о детях и оплате нет');
-- Н4 и Н5: перенос занятия, где тренер стоит по имени (замена): «мое» и в исходный день, и в новый; занятие с чужим именем остается чужим
reset role;
insert into sessions (group_id, starts_at, kind, class, moved_from) values
  (pg_temp.u(22), (pg_temp.mon() + 3 + time '12:00') at time zone 'Asia/Tbilisi', 'training', 'moved', pg_temp.mon()),
  (pg_temp.u(22), (pg_temp.mon() + 4 + time '12:00') at time zone 'Asia/Tbilisi', 'training', 'moved', pg_temp.mon() + 1);
select pg_temp.login(11);
select is(pg_temp.wk(true, 'mine'), '0 17:00 U10-A, 0 18:00 U12 >3@12:00, 0 20:00 U15, 1 19:15 U10-A, 2 17:00 U10-A X, 3 12:00 U12 <0, 3 17:00 U10-A >4@16:00, 4 16:00 U10-A <3, 5 00:00 U10, 5 11:00 Индивидуальная',
  'Н4 и Н5: перенос занятия с заменой виден тренеру в обоих днях');
select is((select jsonb_agg(v -> 'coaches' order by v ->> 'day') from jsonb_array_elements(coach_week(pg_temp.u(1), true) -> 'items') v where v ->> 'name' = 'U12' and v ->> 'from_day' is not null),
  '["Гио,  паша", "Гио, Пашанян"]'::jsonb, 'Н5: у перенесенного занятия те же тренеры, что в расписании');
select throws_ok($$select coach_week(pg_temp.u(2))$$, 'KS432', 'club changed', '[public.coach_week(uuid,boolean)] cross-club'); -- Н6
select throws_ok($$select coach_week(null)$$, '22023', 'club required', 'клуб обязателен');
select pg_temp.login(13);
select is(coach_week(pg_temp.u(1), true) ->> 'linked', 'false', 'Н7: карточка не привязана');
select is(pg_temp.wk(true, 'mine'), '', 'Н7: без карточки «моих» нет');
select isnt(pg_temp.wk(true), '', 'Н7: «Весь клуб» работает');
select pg_temp.login(12);
select throws_ok($$select coach_week(pg_temp.u(1))$$, '42501', 'forbidden', 'Н6: родитель');
select pg_temp.login(14);
select throws_ok($$select coach_week(pg_temp.u(1))$$, '42501', 'forbidden', 'Н6: ребенок с оставшимся назначением');
reset role;
select ok(not has_function_privilege('anon', 'public.coach_week(uuid,boolean)', 'execute') and not has_function_privilege('service_role', 'public.coach_week(uuid,boolean)', 'execute')
  and has_function_privilege('authenticated', 'public.coach_week(uuid,boolean)', 'execute'), 'права на вызов');
select ok((select prosecdef and provolatile = 's' and proconfig = array['search_path=""'] from pg_proc where oid = 'public.coach_week(uuid,boolean)'::regprocedure), 'только чтение, закрытый search_path');
-- Н2: пояс клуба, а не Тбилиси
insert into club_profile (club_id, title, time_zone) values (pg_temp.u(1), 'Клуб А448', 'Europe/Lisbon') on conflict (club_id) do update set time_zone = excluded.time_zone;
-- неделя клуба, а не Тбилиси: с 00:00 до 04:00 понедельника по Тбилиси в Лиссабоне еще воскресенье и прошлая неделя.
-- Матч в воскресенье следующей недели клуба, в Тбилиси это уже понедельник.
update matches set starts_at = (date_trunc('week', now() at time zone 'Europe/Lisbon') + interval '13 days 23:30') at time zone 'Europe/Lisbon' where club_id = pg_temp.u(1) and opponent = 'Другой';
select pg_temp.login(11);
select is((select array[r ->> 'time_zone', r ->> 'day'] from coach_week(pg_temp.u(1)) r), array['Europe/Lisbon', to_char(now() at time zone 'Europe/Lisbon', 'YYYY-MM-DD')], 'Н2: день по поясу клуба');
select is((select array[v ->> 'day', v ->> 'time'] from jsonb_array_elements(coach_week(pg_temp.u(1), true) -> 'items') v where v ->> 'opponent' = 'Другой'),
  array[to_char(date_trunc('week', now() at time zone 'Europe/Lisbon') + interval '13 days', 'YYYY-MM-DD'), '23:30'], 'Н2: день и время матча по поясу клуба');
select * from finish();
rollback;
