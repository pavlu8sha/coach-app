-- pgTAP: часовой пояс клуба (0428, docs/CLUB_TIME_ZONE_ACCEPTANCE.md). Права на базе с привилегиями по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04280000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'),(pg_temp.uid(2),'Клуб Б'),(pg_temp.uid(3),'Без паспорта');
insert into club_profile(club_id,title,bot_username,invite_code) values (pg_temp.uid(1),'Клуб А','bot_a_424','a-424'),(pg_temp.uid(2),'Клуб Б','bot_b_424','b-424');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),424011,pg_temp.uid(1),true,'Админ А'),(pg_temp.uid(14),424014,pg_temp.uid(1),false,'Родитель А'),
  (pg_temp.uid(21),424021,pg_temp.uid(2),true,'Админ Б'),(pg_temp.uid(24),424024,pg_temp.uid(2),false,'Родитель Б'),(pg_temp.uid(31),424031,pg_temp.uid(3),true,'Админ без паспорта');
insert into groups(id,club_id,name) values (pg_temp.uid(41),pg_temp.uid(1),'U10'),(pg_temp.uid(42),pg_temp.uid(2),'U10');

-- Права
select is(has_function_privilege(r, 'public.club_time_zone_set(uuid,text)', 'execute'), r = 'authenticated', r||' club_time_zone_set') from unnest(array['anon','authenticated','service_role']) r;
select is(has_function_privilege(r, 'public.club_tz()', 'execute'), r <> 'anon', r||' club_tz') from unnest(array['anon','authenticated','service_role']) r;
select ok(not has_function_privilege(r, f, 'execute'), r||' закрыта '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.club_tz_of(uuid)','public.club_schedule_started(uuid)']) f;

-- П1, П2
select is((select count(*)::int from club_profile where club_id in (pg_temp.uid(1),pg_temp.uid(2)) and time_zone = 'Asia/Tbilisi'), 2, 'П1: по умолчанию Тбилиси');
select throws_ok($$update club_profile set time_zone = 'Mars/Base' where club_id = pg_temp.uid(1)$$, '23514', null, '[public.club_profile] constraint');
select is((select count(*)::int from regexp_matches((select pg_get_constraintdef(oid) from pg_constraint where conname='club_profile_time_zone_known'), '''([A-Za-z]+/[A-Za-z_]+)''', 'g') m
  where not exists (select 1 from pg_timezone_names z where z.name = m[1])), 0, 'П1: все пояса списка известны базе');
select pg_temp.login(14);
select is(club_currency(), '{"currency":"GEL","time_zone":"Asia/Tbilisi"}'::jsonb, '[public.club_currency()] direct');
select is(club_tz(), 'Asia/Tbilisi', '[public.club_tz()] direct');
select throws_ok($$select club_time_zone_set(pg_temp.uid(1),'Europe/Moscow')$$, '42501', 'forbidden', 'П3: родитель не меняет');
reset role; select pg_temp.login(31);
select is(club_currency(), '{"currency":"GEL","can_change":false,"time_zone":"Asia/Tbilisi","can_change_zone":false}'::jsonb, 'П2: клуб без паспорта');
reset role; select pg_temp.login(11);
select is(club_currency()->'can_change_zone', 'true'::jsonb, 'П2: администратору видно, что менять можно');
select is(club_currency() - array['time_zone','can_change_zone'], '{"currency":"GEL","can_change":true}'::jsonb, '[public.club_currency()] legacy');

-- П3, П5
select throws_ok($$select club_time_zone_set(pg_temp.uid(2),'Europe/Moscow')$$, '42501', 'forbidden', '[public.club_time_zone_set(uuid,text)] cross-club');
select throws_ok($$select club_time_zone_set(null,'Europe/Moscow')$$, '42501', 'forbidden', 'клуб не указан');
select throws_ok($$select club_time_zone_set(pg_temp.uid(1),'Mars/Base')$$, '22023', 'bad time zone', 'пояс вне списка');
select throws_ok($$select club_time_zone_set(pg_temp.uid(1),null)$$, '22023', 'bad time zone', 'пустой пояс');
select lives_ok($$select club_time_zone_set(pg_temp.uid(1),'Asia/Tbilisi')$$, 'тот же пояс разрешен');
reset role;
select is((select count(*)::int from audit_log where entity='club_profile' and entity_id=pg_temp.uid(1)), 0, 'П5: повтор ничего не пишет');
select pg_temp.login(11);
select lives_ok($$select club_time_zone_set(pg_temp.uid(1),'America/New_York')$$, '[public.club_time_zone_set(uuid,text)] direct');
select is(club_currency()->>'time_zone', 'America/New_York', 'новый пояс виден');
reset role; select pg_temp.login(21);
select throws_ok($$update club_profile set time_zone = 'Europe/Moscow' where club_id = pg_temp.uid(1)$$, '42501', null, '[public.club_profile] rls');
select is(club_currency()->>'time_zone', 'Asia/Tbilisi', '[public.club_currency()] cross-club');
select is(club_tz(), 'Asia/Tbilisi', '[public.club_tz()] cross-club');
reset role;
select is((select before||after from audit_log where entity='club_profile' and entity_id=pg_temp.uid(1) and actor_id=pg_temp.uid(11)), '{"time_zone":"America/New_York"}'::jsonb, 'П5: запись в журнале');

-- П6, П7, П10: один момент, разные дни; летнее время
select pg_temp.login(11);
select is(tbilisi_day('2026-07-02 02:00+00'), date '2026-07-01', 'П6: в Нью-Йорке еще 1 июля');
reset role; -- claims остаются: rsvp_when вызывают только функции сервера
select is(rsvp_when('2026-07-01 22:00+00')||' / '||rsvp_when('2026-12-01 23:00+00'), '01.07.2026 18:00 / 01.12.2026 18:00', 'П7: 18:00 летом и зимой') ;
reset role; select pg_temp.login(21);
select is(tbilisi_day('2026-07-01 21:00+00'), date '2026-07-02', 'П10: в Тбилиси уже 2 июля');
reset role;
select is(rsvp_when('2026-07-01 14:00+00'), '01.07.2026 18:00', 'П10: Тбилиси как раньше');
reset role;

insert into weekly_schedule(group_id,weekday,starts_at,ends_at,kind) select pg_temp.uid(g), wd, '23:30', '23:59', 'Групповая' from unnest(array[41,42]) g, generate_series(1,7) wd;
insert into coach_groups(user_id,group_id) values (pg_temp.uid(11),pg_temp.uid(41)),(pg_temp.uid(21),pg_temp.uid(42));
create temp table s(k text, id uuid); grant all on s to authenticated;
select pg_temp.login(11);
insert into s values ('лето', open_session(pg_temp.uid(41), date '2026-07-01')), ('зима', open_session(pg_temp.uid(41), date '2026-12-01'));
reset role; select pg_temp.login(21);
insert into s values ('тбилиси', open_session(pg_temp.uid(42), date '2026-07-01'));
reset role;
select is((select string_agg(s.k||' '||to_char(x.starts_at at time zone 'UTC','MM-DD HH24:MI'), ', ' order by s.k) from s join sessions x on x.id = s.id),
  'зима 12-02 04:30, лето 07-02 03:30, тбилиси 07-01 19:30', 'П7, П10: 23:30 по часам своего клуба');
select pg_temp.login(11);
select is((select string_agg(tbilisi_day(x.starts_at)::text, ',' order by x.starts_at) from sessions x where x.group_id = pg_temp.uid(41)), '2026-07-01,2026-12-01', 'П7: день занятия не съехал');
-- «Сегодня»: дата будущего занятия считается по часам клуба
select throws_ok($$select open_session(pg_temp.uid(41), ((now() at time zone 'America/New_York')::date + 1))$$, 'P0001', 'date in the future', 'П6: завтра по Нью-Йорку еще закрыто');
select lives_ok($$select open_session(pg_temp.uid(41), (now() at time zone 'America/New_York')::date)$$, 'П6: сегодня по Нью-Йорку открыто');

-- П4
select throws_ok($$select club_time_zone_set(pg_temp.uid(1),'Europe/Moscow')$$, '55000', 'time zone locked', 'П4: после занятий закрыто');
select lives_ok($$select club_time_zone_set(pg_temp.uid(1),'America/New_York')$$, 'П4: тот же пояс можно');
select is(club_currency()->'can_change_zone', 'false'::jsonb, 'П4: признак для экрана');
reset role;

-- П8: cron без пользователя. Клубы почти в сутках друг от друга, занятие в 12:00 каждый день недели.
select set_config('request.jwt.claims','{}',true), set_config('request.jwt.claim.sub','',true);
update individual_templates set active = false;
update club_profile set time_zone = case club_id when pg_temp.uid(1) then 'America/Los_Angeles' else 'Asia/Kamchatka' end where club_id in (pg_temp.uid(1),pg_temp.uid(2));
insert into individual_templates(club_id,isodow,start_time) select pg_temp.uid(c), d, '12:00' from unnest(array[1,2]) c, generate_series(1,7) d;
select ok(ind_autocreate(null) > 0, 'П8: занятия созданы');
select is(min(x.starts_at), (select case when l::time <= '12:00' then l::date else l::date + 1 end + time '12:00' from (select now() at time zone p.time_zone l) q),
  'П8: первое занятие ближайшее по часам клуба '||p.title) from individual_sessions x join club_profile p on p.club_id = x.club_id where x.club_id in (pg_temp.uid(1),pg_temp.uid(2)) group by p.club_id, p.title, p.time_zone;
select is(club_tz(), 'Asia/Tbilisi', 'П8: пояс последнего клуба не остался');

insert into players(id,club_id,group_id,full_name,status) values (pg_temp.uid(51),pg_temp.uid(1),pg_temp.uid(41),'Игрок А','active'),(pg_temp.uid(52),pg_temp.uid(2),pg_temp.uid(42),'Игрок Б','active');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values (pg_temp.uid(51),pg_temp.uid(14),'t',now()),(pg_temp.uid(52),pg_temp.uid(24),'t',now());
insert into matches(id,club_id,played_on,team,opponent,lifecycle_status,starts_at,published_at) values
  (pg_temp.uid(61),pg_temp.uid(1),current_date+1,'U10','Гости','published',date_trunc('hour',now())+interval '40 hours',now()-interval '1 day'),
  (pg_temp.uid(62),pg_temp.uid(2),current_date+1,'U10','Гости','published',date_trunc('hour',now())+interval '40 hours',now()-interval '1 day');
insert into match_invitations(match_id,club_id,player_id,status,answer_until) values (pg_temp.uid(61),pg_temp.uid(1),pg_temp.uid(51),'invited',now()+interval '16 hours'),(pg_temp.uid(62),pg_temp.uid(2),pg_temp.uid(52),'invited',now()+interval '16 hours');
delete from notifications where user_id in (pg_temp.uid(14),pg_temp.uid(24));
select ok(rsvp_auto_reminders() >= 2, 'П8: напоминания ушли');
select ok(exists (select 1 from notifications n where n.user_id = u.id and n.kind = 'rsvp_reminder'
    and position(to_char((select starts_at from matches where id = pg_temp.uid(61)) at time zone p.time_zone, 'DD.MM.YYYY HH24:MI') in n.text) > 0), 'П8: время матча по часам клуба '||p.title)
  from users u join club_profile p on p.club_id = u.club_id where u.id in (pg_temp.uid(14),pg_temp.uid(24));
select is(club_tz(), 'Asia/Tbilisi', 'П8: после напоминаний пояс сброшен');

-- П8: публичная страница сбора закрывается по дню клуба
insert into camps(id,club_id,name,slug,starts_on,ends_on,active) select pg_temp.uid(70+c), pg_temp.uid(c), 'Сбор', 'camp-424-'||c, d - 1, d, true
  from unnest(array[1,2]) c, lateral (select (now() at time zone 'America/Los_Angeles')::date d) q;
select ok(camp_public('camp-424-1') is not null and coalesce(camp_public('camp-424-1')->'camp','null'::jsonb) <> 'null'::jsonb, '[public.camp_public(text)] direct: последний день сбора по часам клуба');
select is(coalesce(camp_public('camp-424-2')->'camp','null'::jsonb) <> 'null'::jsonb,
  (now() at time zone 'Asia/Kamchatka')::date = (now() at time zone 'America/Los_Angeles')::date, '[public.camp_public(text)] cross-club: на Камчатке этот день уже прошел');

-- П6: стражи
select is((select coalesce(string_agg(proname, ','), '') from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname not like 'pg\_%'
  and (p.prosrc like '%time zone ''Asia/Tbilisi''%' or p.prosrc ~ '\+04') and p.proname <> 'match_rsvp_deadline'), '', 'П6: постоянного пояса в функциях нет');
select is((select coalesce(string_agg(proname, ','), '') from pg_proc where provolatile = 'i' and prosrc like '%club_tz%'), '', 'функции с поясом клуба не IMMUTABLE');
select is((select provolatile::text from pg_proc where oid = 'public.match_rsvp_deadline(timestamptz)'::regprocedure), 'i', 'вычисляемая колонка matches.rsvp_deadline_at остается восстановимой из копии');
select * from finish();
rollback;
