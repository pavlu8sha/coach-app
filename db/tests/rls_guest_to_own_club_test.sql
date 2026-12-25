-- pgTAP: гость Kickstart создает свой клуб по ссылке (#1236, миграция 0457, docs/CLUB_SELF_CREATE_ACCEPTANCE.md, раздел Г).
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04570000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create temp table tok (k text primary key, t text);
grant all on tok to authenticated, service_role;


insert into clubs(id,name) values (pg_temp.uid(1),'Kickstart 0457'),(pg_temp.uid(2),'Другой 0457');
update club_profile set bot_username = 'other_bot_457', invite_code = 'old-'||md5(club_id::text);
insert into club_profile(club_id,title,bot_username,invite_code)
  select id, name, 'other_bot_457', 'old-'||md5(id::text) from clubs c where id <> pg_temp.uid(1) and not exists (select 1 from club_profile p where p.club_id = c.id);
insert into club_profile(club_id,title,bot_username) values (pg_temp.uid(1),'FC KICKSTART','kicksapp');
update users set club_id = pg_temp.uid(1) where club_id is null;
insert into rules(club_id,code,version,points,explanation,active_from) values (pg_temp.uid(1),'attendance_present',1,1,'Тренировка',date '2026-01-01');
insert into points_rule_versions(club_id,effective_from,params) select pg_temp.uid(1), date '2026-12-01', '{"training":{"group":1}}'::jsonb;
insert into groups(id,club_id,name) values (pg_temp.uid(3),pg_temp.uid(1),'Г-0457');
insert into players(id,club_id,full_name,status,group_id) values (pg_temp.uid(4),pg_temp.uid(1),'Ребенок 0457','active',pg_temp.uid(3));
-- 11 владелец приложения, 12 админ, 13 родитель, 14 тренер, 15 запрос, 16 отклоненный запрос, 17 заявка в боте, 18 реестр тренеров, 19 ребенок, 20 гость другого клуба, 21-24 гости
insert into users(id,telegram_id,club_id,is_admin,display_name,chosen_role,booking_info_seen_at)
  select pg_temp.uid(n), 45700+n, pg_temp.uid(case when n = 20 then 2 else 1 end), n = 12, 'Ч'||n, case when n = 21 then 'guest' end, case when n = 21 then now() end from generate_series(11,24) n;
insert into owner_private.grants(user_id,role,club_id) values (pg_temp.uid(11),'super_admin',null);
insert into coach_groups(user_id,group_id) values (pg_temp.uid(14),pg_temp.uid(3));
insert into consent_versions(version,active) values ('t-0457',false) on conflict do nothing;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values (pg_temp.uid(4),pg_temp.uid(13),'t-0457',now());
insert into link_requests(user_id,player_id,consent_version,consent_given_at,status) values (pg_temp.uid(15),pg_temp.uid(4),'t-0457',now(),'pending'),(pg_temp.uid(16),pg_temp.uid(4),'t-0457',now(),'rejected');
insert into trials(club_id,full_name,telegram_id) values (pg_temp.uid(1),'Пробный 0457',45717);
insert into trainers(club_id,display_name,user_id) values (pg_temp.uid(1),'Тренер 0457',pg_temp.uid(18));
insert into child_links(user_id,player_id) values (pg_temp.uid(19),pg_temp.uid(4));
insert into notification_prefs(user_id,direction,enabled) values (pg_temp.uid(21),'extra',false);
insert into notifications(user_id,kind,text) values (pg_temp.uid(21),'test','x');
insert into audit_log(actor_id,action,entity,entity_id) values (pg_temp.uid(21),'change','users',pg_temp.uid(21));

-- права
select is(has_function_privilege(r, f, 'execute'), r = 'service_role', 'Г6: '||r||' '||f)
  from unnest(array['anon','authenticated','service_role']) r, unnest(array['public.club_guest_can_move(bigint)','public.club_self_create(text,text,uuid,bigint,text,jsonb)']) f;

-- Г2, Г3
set local role service_role;
select is(club_guest_can_move(45721), true, '[public.club_guest_can_move(bigint)] direct');
select is(club_guest_can_move(45700+n), n >= 21, 'Г2, Г3: человек '||n) from generate_series(11,24) n;
select is(club_guest_can_move(t), false, 'Г2: неизвестный '||coalesce(t::text,'null')) from unnest(array[null,1]::bigint[]) t;
select is(club_guest_can_move(45720), false, '[public.club_guest_can_move(bigint)] cross-club');
reset role;
-- Г2: новая таблица со ссылкой на человека сама считается ролью
create table public.t0457_new (who uuid references public.users(id));
insert into public.t0457_new values (pg_temp.uid(24));
select is(club_guest_can_move(45724), false, 'Г2: запись в новой таблице закрывает переход');
drop table public.t0457_new;

select pg_temp.login(11);
insert into tok select k, club_invite_create(k)->>'token' from unnest(array['ok','old']) k;
reset role;
create function pg_temp.make(who int, link text, extra jsonb, zone text default 'Europe/Moscow') returns uuid language sql as $$
  select public.club_self_create('shared_457', 'new_'||(select t from tok where k = link), pg_temp.uid(who), 45700+who, 'Новое имя',
    jsonb_build_object('title','Клуб гостя','currency','RUB','time_zone',zone) || extra) $$;
set local role service_role;

-- Г3, Г6: отказы ничего не меняют
select throws_ok(format($$select pg_temp.make(%s,'ok','{"move":true}')$$, n), '55000', 'user has club', 'Г3: отказ, человек '||n) from generate_series(11,19) n;
select throws_ok($$select pg_temp.make(20,'ok','{"move":true}')$$, '55000', 'user has club', '[public.club_self_create(text,text,uuid,bigint,text,jsonb)] cross-club');
select throws_ok(format($$select pg_temp.make(21,'ok',%L)$$, e), '55000', 'user has club', 'Г6: без подтверждения '||e) from unnest(array['{}','{"move":false}','{"move":"true"}','{"move":null}']) e;
select throws_ok($$select pg_temp.make(21,'ok','{"move":true}','Mars/Base')$$, '22023', null, 'Г4: ошибка на середине');
reset role;
select is((select count(*) from users u where u.telegram_id between 45711 and 45724 and u.club_id = pg_temp.uid(1)), 13::bigint, 'Г4: все остались в своих клубах');
select ok(not exists (select 1 from club_profile where bot_username = 'shared_457'), 'Г4: клуба нет');
select is(chosen_role, 'guest', 'Г4: роль на месте') from users where id = pg_temp.uid(21);
set local role service_role;
select is(club_invite_ok('new_'||t), true, 'Г4: ссылка рабочая') from tok where k = 'ok';

-- Г4: переход
select lives_ok($$select pg_temp.make(21,'ok','{"move":true}')$$, '[public.club_self_create(text,text,uuid,bigint,text,jsonb)] direct');
reset role;
create temp table made as select club_id c from users where id = pg_temp.uid(21);
grant select on made to authenticated;
select results_eq($$select p.title, p.bot_username, p.currency from club_profile p, made where p.club_id = c$$, $$values ('Клуб гостя','shared_457','RUB')$$, 'Г4: гость в своем клубе');
select results_eq($$select is_admin, chosen_role, booking_info_seen_at is null from users where telegram_id = 45721$$, $$values (true, null::text, true)$$, 'Г4: администратор, выбор гостя сброшен');
select ok(exists (select 1 from owner_private.grants g, made where g.club_id = c and g.user_id = pg_temp.uid(21) and g.role = 'owner' and g.revoked_at is null), 'Г4: владелец');
select is((select count(*) from audit_log a, made where a.entity = 'users' and a.entity_id = pg_temp.uid(21) and a.before->>'club_id' = pg_temp.uid(1)::text and a.after->>'club_id' = c::text), 1::bigint, 'Г4: переход в журнале');
select is(auth_login_club('kicksapp', null, c)->>'error', 'other_club', 'Г8: бот Kickstart больше не пускает') from made;
select is(auth_shared_login_club('shared_457', null, c)->>'club', c::text, 'Г8: общий бот пускает в свой клуб') from made;
select is(club_guest_can_move(45721), false, 'Г3: владелец нового клуба второй раз не переходит');
select pg_temp.login(21);
select is((owner_me()->>'is_owner')::boolean, true, 'Г4: раздел «Владелец» открыт');
select is((select count(*) from users where club_id = '04570000-0000-0000-0000-000000000001'), 0::bigint, 'Г4: людей Kickstart не видит');
select is((select count(*) from players where club_id = '04570000-0000-0000-0000-000000000001'), 0::bigint, 'Г4: игроков Kickstart не видит');
reset role;
-- совсем новый человек и прежний вызов без move создают клуб как раньше
set local role service_role;
select lives_ok($$select pg_temp.make(31,'old','{}')$$, '[public.club_self_create(text,text,uuid,bigint,text,jsonb)] legacy');
reset role;
select * from finish();
rollback;
