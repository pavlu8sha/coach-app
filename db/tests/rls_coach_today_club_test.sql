-- pgTAP 0432 (#1445, #1365): клуб экрана и матчи недели. Условия: docs/acceptance/coach-cabinet-finish-911.md, К5, К7, К10–К12. Два вымышленных клуба.
begin;
create extension if not exists pgtap;
select no_plan();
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
  (pg_temp.u(11), 943201, 'Тренер', false, pg_temp.u(1), 'coach'), (pg_temp.u(12), 943202, 'Родитель', false, pg_temp.u(1), 'parent'),
  (pg_temp.u(13), 943203, 'Без клуба', false, null, 'coach'), (pg_temp.u(14), 943204, 'Ребенок', false, pg_temp.u(1), 'child');
insert into groups (id, club_id, name) values (pg_temp.u(21), pg_temp.u(1), 'U10-A'), (pg_temp.u(22), pg_temp.u(1), 'U12'), (pg_temp.u(23), pg_temp.u(2), 'U14'), (pg_temp.u(24), pg_temp.u(1), 'U13'), (pg_temp.u(25), pg_temp.u(1), 'U15'), (pg_temp.u(26), pg_temp.u(1), 'U16');
insert into coach_groups (user_id, group_id) values (pg_temp.u(11), pg_temp.u(21)), (pg_temp.u(11), pg_temp.u(23)), (pg_temp.u(11), pg_temp.u(24)), (pg_temp.u(11), pg_temp.u(25)), (pg_temp.u(13), pg_temp.u(21)), (pg_temp.u(14), pg_temp.u(21));
insert into trainers (id, club_id, user_id, display_name) values (pg_temp.u(31), pg_temp.u(1), pg_temp.u(11), 'Тренер'), (pg_temp.u(32), pg_temp.u(2), pg_temp.u(11), 'Тренер Б');
insert into trainer_groups (club_id, trainer_id, group_id, valid_from, valid_to, ended_at) values
  (pg_temp.u(1), pg_temp.u(31), pg_temp.u(21), (now() at time zone 'Asia/Tbilisi')::date - 1, null, null),
  (pg_temp.u(2), pg_temp.u(32), pg_temp.u(23), (now() at time zone 'Asia/Tbilisi')::date - 1, null, null),
  -- назначение U13 закончилось вчера: матчи недели не «мои»
  (pg_temp.u(1), pg_temp.u(31), pg_temp.u(24), (now() at time zone 'Asia/Tbilisi')::date - 9, (now() at time zone 'Asia/Tbilisi')::date - 1, now()),
  (pg_temp.u(1), pg_temp.u(31), pg_temp.u(25), (now() at time zone 'Asia/Tbilisi')::date + 1, null, null),
  (pg_temp.u(1), pg_temp.u(31), pg_temp.u(26), (now() at time zone 'Asia/Tbilisi')::date - 1, null, null);
create temp table w as select (date_trunc('week', now() at time zone 'Asia/Tbilisi') + interval '7 days') at time zone 'Asia/Tbilisi' as monday;
insert into matches (id, club_id, team, played_on, starts_at, lifecycle_status, opponent, technical, goals_for, goals_against, cancelled_at)
select pg_temp.u(n), pg_temp.u(c), team, current_date, at, st, opp, tech, gf, gf, can from w, lateral (values
  (49, 1, 'U10', now(), 'published', 'Сейчас', false, null::int, null::timestamptz),
  (42, 1, 'U10', monday - interval '1 microsecond', 'published', 'Воскресенье-2', false, null, null),
  (41, 1, 'U12', monday - interval '1 microsecond', 'published', 'Воскресенье-1', false, null, null),
  (43, 1, 'U10', monday, 'published', 'Понедельник', false, null, null),
  (44, 1, 'U10', now() - interval '1 second', 'published', 'Прошедший', false, null, null),
  (45, 1, 'U10', monday - interval '1 microsecond', 'draft', 'Черновик', false, null, null),
  (46, 1, 'U10', monday - interval '1 microsecond', 'published', 'Отмененный', false, null, now()),
  (47, 1, 'U10', monday - interval '1 microsecond', 'published', 'Сыгранный', false, 0, null),
  (50, 1, 'U10', monday - interval '1 microsecond', 'published', 'Технический', true, null, null),
  (51, 1, 'U13', monday - interval '1 microsecond', 'published', 'Бывшая группа', false, null, null),
  (52, 1, 'U15', monday - interval '1 microsecond', 'published', 'Будущее назначение', false, null, null),
  (53, 1, 'U16', monday - interval '1 microsecond', 'published', 'Нет права группы', false, null, null),
  (48, 2, 'U14', monday - interval '1 microsecond', 'published', 'Клуб Б', false, null, null)) v(n, c, team, at, st, opp, tech, gf, can);

create function pg_temp.read_digest() returns text language sql set timezone='UTC' as $$
  select md5(jsonb_build_array(
    (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.matches x),
    (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.sessions x),
    (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.attendance x),
    (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.notifications x),
    (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.service_payments x),
    (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public.points_ledger x)
  )::text) $$;
create temp table read_before as select pg_temp.read_digest() h;
select pg_temp.login(11);
set local time zone 'America/Los_Angeles';
select is(pg_temp.opponents(1, 'matches'), 'Сейчас,Воскресенье-2', '[public.coach_today_club(uuid,text)] direct');
select is(pg_temp.opponents(1, 'club-matches'), 'Сейчас,Воскресенье-1,Воскресенье-2,Бывшая группа,Будущее назначение,Нет права группы', 'К11, К12: весь клуб, равное время по id, без чужого клуба');
select is((select string_agg(coalesce(x.value ->> 'id', '-'), ',' order by x.ordinality) from jsonb_array_elements(coach_today_club(pg_temp.u(1), 'club-matches') -> 'items') with ordinality x),
  pg_temp.u(49) || ',-,' || pg_temp.u(42) || ',-,-,-', 'К12: id только у своих групп');
select is((select string_agg(k, ',' order by k) from jsonb_object_keys(coach_today_club(pg_temp.u(1), 'club-matches') -> 'items' -> 1) k), 'day,opponent,team,time,venue', 'К12: чужая группа без лишних полей');
select is(coach_today_club(pg_temp.u(1), 'matches') -> 'items' -> 1 ->> 'time', '23:59', 'время по Тбилиси при другом поясе сеанса');
select is(coach_today_club(pg_temp.u(1), 'day') - array['club_id','time_zone','week_start','week_end'], coach_today_schedule('day'), '[public.coach_today_club(uuid,text)] legacy');
select is(coach_today_club(pg_temp.u(1), 'pending') - array['club_id','time_zone','week_start','week_end'], coach_today_schedule('pending'), 'К5: незакрытые те же, что в 0422');
select is(coach_today_club(pg_temp.u(1), 'context') -> 'items', '[]'::jsonb, 'К7: сверка без данных');
select is(coach_today_club(pg_temp.u(1),b)->>'club_id',pg_temp.u(1)::text,'same-snapshot club A: '||b)
  from unnest(array['context','day','pending','matches','club-matches']) b;
select is(coach_today_club(pg_temp.u(1),b)->>'time_zone','Asia/Tbilisi','same-snapshot time zone: '||b)
  from unnest(array['context','day','pending','matches','club-matches']) b;
select is(coach_today_club(pg_temp.u(1),b)->>'week_start',date_trunc('week',now() at time zone 'Asia/Tbilisi')::date::text,'ISO week start: '||b)
  from unnest(array['context','day','pending','matches','club-matches']) b;
select is(coach_today_club(pg_temp.u(1),b)->>'week_end',(date_trunc('week',now() at time zone 'Asia/Tbilisi')::date+6)::text,'ISO week end: '||b)
  from unnest(array['context','day','pending','matches','club-matches']) b;
select is((select array_agg(k order by k) from jsonb_object_keys(coach_today_club(pg_temp.u(1),'context')) k),
  array['assigned','club_id','day','items','time_zone','week_end','week_start'],'exact attested envelope');
select is((select array_agg(k order by k) from jsonb_object_keys(coach_today_club(pg_temp.u(1),'matches')->'items'->0) k),
  array['day','id','opponent','team','time','venue'],'exact own row fields');
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1), 'other'), '22023', 'invalid block', 'неизвестный блок');
select throws_ok(format('select coach_today_club(%L, null)', pg_temp.u(1)), '22023', 'invalid block', 'пустой блок');
select throws_ok($$select coach_today_club(null, 'day')$$, '22023', 'club required', 'К5: клуб обязателен');
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(2), 'matches'), 'KS432', 'club changed', '[public.coach_today_club(uuid,text)] cross-club');
select pg_temp.login(12);
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1), 'day'), '42501', 'forbidden', 'родителю закрыто: день');
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1), 'club-matches'), '42501', 'forbidden', 'родителю закрыто: матчи');
select pg_temp.login(13);
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1),'context'),'KS432','club changed','unconfirmed club denied even with coach ACL');
select pg_temp.login(14);
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1),'club-matches'),'42501','forbidden','child role denied despite coach ACL');
select pg_temp.login(99);
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1),'context'),'42501','forbidden','nonexistent authenticated profile denied');
reset role;
select is(pg_temp.read_digest(),(select h from read_before),'scoped reads do not modify match/session/attendance/notification/payment/points tables');
update trainers set status='inactive' where id=pg_temp.u(31);
select pg_temp.login(11);
select is(coach_today_club(pg_temp.u(1),'matches')->'items','[]'::jsonb,'inactive trainer gains no own match');
select is(coach_today_club(pg_temp.u(1),'club-matches')->'assigned','false'::jsonb,'no confirmed assignment');
select ok(not exists(select 1 from jsonb_array_elements(coach_today_club(pg_temp.u(1),'club-matches')->'items') x where x ? 'id'),'club-only summaries do not give own IDs');
reset role;
update trainers set status='active' where id=pg_temp.u(31);

-- смена клуба того же аккаунта
reset role;
insert into sessions (id, group_id, starts_at, kind, source_key, class) values (pg_temp.u(61), pg_temp.u(21), now() - interval '1 hour', 'training', 'ATT|' || to_char(now() at time zone 'Asia/Tbilisi', 'YYYY-MM-DD'), 'regular');
update users set club_id = pg_temp.u(2) where id = pg_temp.u(11);
select pg_temp.login(11);
select throws_ok(format('select coach_today_club(%L, %L)', pg_temp.u(1), b), 'KS432', 'club changed', 'К5: прежний клуб, блок ' || b) from unnest(array['day', 'pending', 'matches', 'club-matches', 'context']) b;
select is(pg_temp.opponents(2, 'matches'), 'Клуб Б', 'К6: с новым клубом данные нового клуба');
select is(coach_today_club(pg_temp.u(2),b)->>'club_id',pg_temp.u(2)::text,'same UID B attestation: '||b) from unnest(array['context','day','pending','matches','club-matches']) b;
-- К7: запись в группу прежнего клуба отклоняет сама база
select throws_ok(format('select open_session(%L, (now() at time zone %L)::date)', pg_temp.u(21), 'Asia/Tbilisi'), '42501', null, 'К7: открыть занятие прежнего клуба нельзя');
select throws_ok(format('select mark_attendance(%L, %L::jsonb)', pg_temp.u(61), '[]'), '42501', null, 'К7: отметки прежнего клуба нельзя');
select throws_ok(format('select session_special_open(%L, (now() at time zone %L)::date, %L, %L, null)', pg_temp.u(21), 'Asia/Tbilisi', '00:01', 'unscheduled'), '42501', null, 'К7: внеплановое занятие прежнего клуба нельзя');
reset role;
update users set club_id=pg_temp.u(1) where id=pg_temp.u(11);
select pg_temp.login(11);
select is(coach_today_club(pg_temp.u(1),b)->>'club_id',pg_temp.u(1)::text,'same UID returns A: '||b) from unnest(array['context','day','pending','matches','club-matches']) b;
select throws_ok(format('select coach_today_club(%L, %L)',pg_temp.u(2),'context'),'KS432','club changed','stale B denied after return to A');
reset role;
-- If the separately reviewed 0424 is in the candidate, prove a different
-- actual club zone through the same endpoint. Before 0424 this branch is skipped.
do $tz$
begin
  if to_regprocedure('public.club_tz_of(uuid)') is not null then
    execute format('insert into public.club_profile(club_id,title,bot_username,invite_code,time_zone) values (%L,%L,%L,%L,%L)',
      pg_temp.u(2),'0432 B','bot_b_0432','b-0432','America/New_York');
  end if;
end $tz$;
update users set club_id=pg_temp.u(2) where id=pg_temp.u(11);
select pg_temp.login(11);
select skip('0424 not present: configured zone proof runs with timezone release',4)
  where to_regprocedure('public.club_tz_of(uuid)') is null;
select is(coach_today_club(pg_temp.u(2),'context')->>'time_zone','America/New_York','configured club zone attested')
  where to_regprocedure('public.club_tz_of(uuid)') is not null;
select is(coach_today_club(pg_temp.u(2),'context')->>'day',(now() at time zone 'America/New_York')::date::text,'configured zone day')
  where to_regprocedure('public.club_tz_of(uuid)') is not null;
select is(coach_today_club(pg_temp.u(2),'day')->>'day',(now() at time zone 'America/New_York')::date::text,'0422 schedule agrees with configured zone')
  where to_regprocedure('public.club_tz_of(uuid)') is not null;
select set_config('app.club_tz','Asia/Tbilisi',true) where to_regprocedure('public.club_tz_of(uuid)') is not null;
select throws_ok(format('select coach_today_club(%L,%L)',pg_temp.u(2),'day'),'55000','club time zone unavailable','inconsistent 0422 zone refuses rows')
  where to_regprocedure('public.club_tz_of(uuid)') is not null;
select set_config('app.club_tz','',true) where to_regprocedure('public.club_tz_of(uuid)') is not null;
reset role;
select ok(not has_function_privilege('anon', 'public.coach_today_club(uuid,text)', 'execute'), 'гостю закрыто');
select ok(not has_function_privilege('service_role', 'public.coach_today_club(uuid,text)', 'execute'), 'service_role закрыто');
select ok(has_function_privilege('authenticated', 'public.coach_today_club(uuid,text)', 'execute'), 'вошедшему открыто');
select ok((select prosecdef and provolatile = 's' and proconfig = array['search_path=""'] from pg_proc where oid = 'public.coach_today_club(uuid,text)'::regprocedure), 'definer, stable, закрытый search_path');
select * from finish();
rollback;
