-- pgTAP 0432 (#1445, #1365): клуб экрана и матчи недели. Условия: docs/acceptance/coach-cabinet-finish-911.md, К5, К7, К10–К12. Два вымышленных клуба.
begin;
create extension if not exists pgtap;
select plan(27);
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0432-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
end $$;
create or replace function pg_temp.opponents(club int, block text) returns text language sql as $$
  select coalesce(string_agg(x.value ->> 'opponent', ',' order by x.ordinality), '') from jsonb_array_elements(public.coach_today_club(pg_temp.u(club), block) -> 'items') with ordinality x $$;
insert into clubs (id, name) values (pg_temp.u(1), 'Клуб А432'), (pg_temp.u(2), 'Клуб Б432');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (pg_temp.u(11), 943201, 'Тренер', false, pg_temp.u(1), 'coach'), (pg_temp.u(12), 943202, 'Родитель', false, pg_temp.u(1), 'parent');
insert into groups (id, club_id, name) values (pg_temp.u(21), pg_temp.u(1), 'U10-A'), (pg_temp.u(22), pg_temp.u(1), 'U12'), (pg_temp.u(23), pg_temp.u(2), 'U14'), (pg_temp.u(24), pg_temp.u(1), 'U13');
insert into coach_groups (user_id, group_id) values (pg_temp.u(11), pg_temp.u(21)), (pg_temp.u(11), pg_temp.u(23)), (pg_temp.u(11), pg_temp.u(24));
insert into trainers (id, club_id, user_id, display_name) values (pg_temp.u(31), pg_temp.u(1), pg_temp.u(11), 'Тренер'), (pg_temp.u(32), pg_temp.u(2), pg_temp.u(11), 'Тренер Б');
insert into trainer_groups (club_id, trainer_id, group_id, valid_from, valid_to, ended_at) values
  (pg_temp.u(1), pg_temp.u(31), pg_temp.u(21), (now() at time zone 'Asia/Tbilisi')::date - 1, null, null),
  (pg_temp.u(2), pg_temp.u(32), pg_temp.u(23), (now() at time zone 'Asia/Tbilisi')::date - 1, null, null),
  -- назначение U13 закончилось вчера: матчи недели не «мои»
  (pg_temp.u(1), pg_temp.u(31), pg_temp.u(24), (now() at time zone 'Asia/Tbilisi')::date - 9, (now() at time zone 'Asia/Tbilisi')::date - 1, now());
create temp table w as select (date_trunc('week', now() at time zone 'Asia/Tbilisi') + interval '7 days') at time zone 'Asia/Tbilisi' as monday;
insert into matches (id, club_id, team, played_on, starts_at, lifecycle_status, opponent, technical, goals_for, goals_against, cancelled_at)
select pg_temp.u(n), pg_temp.u(c), team, current_date, at, st, opp, tech, gf, gf, can from w, lateral (values
  (49, 1, 'U10', now(), 'published', 'Сейчас', false, null::int, null::timestamptz),
  (42, 1, 'U10', monday - interval '1 minute', 'published', 'Воскресенье-2', false, null, null),
  (41, 1, 'U12', monday - interval '1 minute', 'published', 'Воскресенье-1', false, null, null),
  (43, 1, 'U10', monday, 'published', 'Понедельник', false, null, null),
  (44, 1, 'U10', now() - interval '1 second', 'published', 'Прошедший', false, null, null),
  (45, 1, 'U10', monday - interval '1 minute', 'draft', 'Черновик', false, null, null),
  (46, 1, 'U10', monday - interval '1 minute', 'published', 'Отмененный', false, null, now()),
  (47, 1, 'U10', monday - interval '1 minute', 'published', 'Сыгранный', false, 0, null),
  (50, 1, 'U10', monday - interval '1 minute', 'published', 'Технический', true, null, null),
  (51, 1, 'U13', monday - interval '1 minute', 'published', 'Бывшая группа', false, null, null),
  (48, 2, 'U14', monday - interval '1 minute', 'published', 'Клуб Б', false, null, null)) v(n, c, team, at, st, opp, tech, gf, can);

select pg_temp.login(11);
set local time zone 'America/Los_Angeles';
select is(pg_temp.opponents(1, 'matches'), 'Сейчас,Воскресенье-2', 'К10, К12: мои матчи до воскресенья, без понедельника и бывшей группы');
select is(pg_temp.opponents(1, 'club-matches'), 'Сейчас,Воскресенье-1,Воскресенье-2,Бывшая группа', 'К11, К12: весь клуб, равное время по id, без чужого клуба');
select is((select string_agg(coalesce(x.value ->> 'id', '-'), ',' order by x.ordinality) from jsonb_array_elements(coach_today_club(pg_temp.u(1), 'club-matches') -> 'items') with ordinality x),
  pg_temp.u(49) || ',-,' || pg_temp.u(42) || ',-', 'К12: id только у своих групп');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(coach_today_club(pg_temp.u(1), 'club-matches') -> 'items' -> 1) k), 'day,opponent,team,time,venue', 'К12: чужая группа без лишних полей');
select is(coach_today_club(pg_temp.u(1), 'matches') -> 'items' -> 1 ->> 'time', '23:59', 'время по Тбилиси при другом поясе сеанса');
select is(coach_today_club(pg_temp.u(1), 'day'), coach_today_schedule('day'), 'К5: день тот же, что в 0422');
select is(coach_today_club(pg_temp.u(1), 'pending'), coach_today_schedule('pending'), 'К5: незакрытые те же, что в 0422');
select is(coach_today_club(pg_temp.u(1), 'context') -> 'items', '[]'::jsonb, 'К7: сверка без данных');
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1), 'other'), '22023', 'invalid block', 'неизвестный блок');
select throws_ok(format('select coach_today_club(%L, null)', pg_temp.u(1)), '22023', 'invalid block', 'пустой блок');
select throws_ok($$select coach_today_club(null, 'day')$$, '22023', 'club required', 'К5: клуб обязателен');
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(2), 'matches'), 'KS432', 'club changed', 'К5: чужой клуб, хотя тренер назначен и там');
select pg_temp.login(12);
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1), 'day'), '42501', 'forbidden', 'родителю закрыто: день');
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1), 'club-matches'), '42501', 'forbidden', 'родителю закрыто: матчи');

-- смена клуба того же аккаунта
reset role;
insert into sessions (id, group_id, starts_at, kind, source_key, class) values (pg_temp.u(61), pg_temp.u(21), now() - interval '1 hour', 'training', 'ATT|' || to_char(now() at time zone 'Asia/Tbilisi', 'YYYY-MM-DD'), 'regular');
update users set club_id = pg_temp.u(2) where id = pg_temp.u(11);
select pg_temp.login(11);
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1), b), 'KS432', 'club changed', 'К5: прежний клуб, блок ' || b) from unnest(array['day', 'pending', 'matches', 'club-matches', 'context']) b;
select is(pg_temp.opponents(2, 'matches'), 'Клуб Б', 'К6: с новым клубом данные нового клуба');
-- К7: запись в группу прежнего клуба отклоняет сама база
select throws_ok(format('select open_session(%L, (now() at time zone %L)::date)', pg_temp.u(21), 'Asia/Tbilisi'), '42501', null, 'К7: открыть занятие прежнего клуба нельзя');
select throws_ok(format('select mark_attendance(%L, %L::jsonb)', pg_temp.u(61), '[]'), '42501', null, 'К7: отметки прежнего клуба нельзя');
select throws_ok(format('select session_special_open(%L, (now() at time zone %L)::date, %L, %L, null)', pg_temp.u(21), 'Asia/Tbilisi', '00:01', 'unscheduled'), '42501', null, 'К7: внеплановое занятие прежнего клуба нельзя');
reset role;
select ok(not has_function_privilege('anon', 'public.coach_today_club(uuid,text)', 'execute'), 'гостю закрыто');
select ok(not has_function_privilege('service_role', 'public.coach_today_club(uuid,text)', 'execute'), 'service_role закрыто');
select ok(has_function_privilege('authenticated', 'public.coach_today_club(uuid,text)', 'execute'), 'вошедшему открыто');
select ok((select prosecdef and provolatile = 's' and proconfig = array['search_path=""'] from pg_proc where oid = 'public.coach_today_club(uuid,text)'::regprocedure), 'definer, stable, закрытый search_path');
select * from finish();
rollback;
