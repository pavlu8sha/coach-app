-- pgTAP: админка владельца приложения (#1236, миграция 0450, docs/APP_OWNER_ADMIN_ACCEPTANCE.md).
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04500000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.club(n int) returns jsonb language sql as $$ select x from jsonb_array_elements(public.app_clubs()) x where x->>'id' = pg_temp.uid(n)::text $$;

-- 1 — Kickstart, 2 — клуб с данными в другом поясе, 3 — пустой клуб. 11 владелец К, 12 админ К и владелец приложения, 13 родитель, 14 владелец клуба 2
insert into clubs(id,name,created_at) values (pg_temp.uid(1),'Kickstart 0450','2026-01-01 10:00+00'),(pg_temp.uid(2),'Второй 0450','2026-12-20 23:30+00'),(pg_temp.uid(3),'Пустой 0450','2026-12-21 10:00+00');
update club_profile set bot_username = 'other_bot_450', invite_code = 'old-'||md5(club_id::text);
insert into club_profile(club_id,title,bot_username,invite_code) values (pg_temp.uid(1),'FC KICKSTART','kicksapp','k-450');
insert into club_profile(club_id,title,bot_username,invite_code,time_zone) values (pg_temp.uid(2),'Второй','shared_450','b-450','Asia/Almaty'),(pg_temp.uid(3),'Пустой','shared_450','c-450','Europe/Moscow');
insert into users(id,telegram_id,club_id,is_admin,display_name,telegram_username) values
  (pg_temp.uid(11),45011,pg_temp.uid(1),true,'Владелец К',null),(pg_temp.uid(12),45012,pg_temp.uid(1),true,'Павел П','app_owner_450'),
  (pg_temp.uid(13),45013,pg_temp.uid(1),false,'СекретРодитель',null),(pg_temp.uid(14),45014,pg_temp.uid(2),true,'Владелец Б','owner_b_450');
insert into owner_private.grants(user_id,role,club_id) values (pg_temp.uid(11),'owner',pg_temp.uid(1)),(pg_temp.uid(14),'owner',pg_temp.uid(2)),(pg_temp.uid(12),'super_admin',null);
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(2),'СекретГруппа');
insert into players(id,club_id,group_id,full_name,status) values (pg_temp.uid(31),pg_temp.uid(2),pg_temp.uid(21),'СекретИгрок Один','active'),
  (pg_temp.uid(32),pg_temp.uid(2),pg_temp.uid(21),'СекретИгрок Два','active'),(pg_temp.uid(33),pg_temp.uid(2),pg_temp.uid(21),'СекретИгрок Три','inactive');
-- 20:30 UTC 10 декабря в Алматы уже 11 декабря; более поздняя тренировка без отметок и будущая не считаются
insert into sessions(id,group_id,starts_at) values (pg_temp.uid(41),pg_temp.uid(21),'2026-12-10 20:30+00'),(pg_temp.uid(42),pg_temp.uid(21),'2026-12-12 10:00+00'),(pg_temp.uid(43),pg_temp.uid(21),now()+interval '30 days');
insert into attendance(session_id,player_id,status) values (pg_temp.uid(41),pg_temp.uid(31),'present'),(pg_temp.uid(43),pg_temp.uid(31),'present');

-- права на функции
select is(has_function_privilege(r, f, 'execute'), r = 'authenticated', 'П1: '||r||' '||f)
  from unnest(array['anon','authenticated','service_role']) r, unnest(array['public.app_owner_me()','public.app_clubs()']) f;
select is(has_function_privilege(r, 'public.app_owner_ok(bigint)', 'execute'), r = 'service_role', 'В1: '||r||' app_owner_ok') from unnest(array['anon','authenticated','service_role']) r;
select ok(not has_function_privilege(r, 'owner_private.is_app_owner()', 'execute'), 'П1: is_app_owner закрыта для '||r) from unnest(array['anon','authenticated','service_role']) r;
select ok(not has_table_privilege(r, 'owner_private.grants', 'insert'), 'П1: право нельзя выдать самому, '||r) from unnest(array['anon','authenticated','service_role']) r;

-- владелец приложения
select pg_temp.login(12);
select is(app_owner_me(), true, '[public.app_owner_me()] direct');
select ok(jsonb_array_length(app_clubs()) >= 3, '[public.app_clubs()] direct');
select is(pg_temp.club(2), jsonb_build_object('id',pg_temp.uid(2),'title','Второй','created_on','2026-12-21','owners',jsonb_build_array(jsonb_build_object('name','Владелец Б','username','owner_b_450')),
  'players',2,'groups',1,'last_training','2026-12-11'), 'К1: клуб, числа и даты по времени клуба');
select is(pg_temp.club(3), jsonb_build_object('id',pg_temp.uid(3),'title','Пустой','created_on','2026-12-21','owners','[]'::jsonb,'players',0,'groups',0,'last_training',null), 'К3: пустой клуб');
select ok(app_clubs()::text not like '%Секрет%', 'К2: имен детей, родителей и групп нет');
select ok(club_invite_create('450') ? 'token', 'П3: ссылку создает владелец приложения');
select ok(club_invite_list() @> '[{"note":"450"}]', 'П3: и видит ее');
select is((select count(*) from players where club_id = pg_temp.uid(2)), 0::bigint, 'П2: игроки чужого клуба закрыты');
select is((owner_me()->>'is_owner')::boolean, false, 'П2: владельцем клуба он не стал');

-- остальные
select pg_temp.login(14);
select is(app_owner_me(), false, '[public.app_owner_me()] cross-club');
select throws_ok('select app_clubs()', '42501', 'forbidden', '[public.app_clubs()] cross-club');
select pg_temp.login(11);
select is(app_owner_me(), false, 'П3: владелец Kickstart не владелец приложения');
select throws_ok('select app_clubs()', '42501', 'forbidden', 'К1: владельцу Kickstart отказ');
select throws_ok($$select club_invite_create('x')$$, '42501', 'forbidden', 'П3: владелец Kickstart ссылку не создает');
select throws_ok('select club_invite_list()', '42501', 'forbidden', 'П3: и список не видит');
select pg_temp.login(13);
select throws_ok('select app_clubs()', '42501', 'forbidden', 'К1: родителю отказ');

-- сервер входа
reset role;
set local role service_role;
select is(app_owner_ok(45012), true, '[public.app_owner_ok(bigint)] direct');
select is(app_owner_ok(45014), false, '[public.app_owner_ok(bigint)] cross-club');
select is(app_owner_ok(45011), false, 'В2: владелец Kickstart');
select is(app_owner_ok(null), false, 'В2: пустой аккаунт');

-- П4
reset role;
update owner_private.grants set revoked_at = now(), revoked_by = 'test' where user_id = pg_temp.uid(12) and role = 'super_admin';
select is(app_owner_ok(45012), false, 'П4: вход после отзыва');
select pg_temp.login(12);
select is(app_owner_me(), false, 'П4: приложение после отзыва');
select throws_ok('select app_clubs()', '42501', 'forbidden', 'П4: список после отзыва');
reset role;
select * from finish();
rollback;
