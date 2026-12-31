-- pgTAP: клуб пользователя, код приглашения и выбор клуба при входе (#1236 этап 2, миграция 0362,
-- docs/SECOND_CLUB_BOTS_ACCEPTANCE.md, С1–С2, Л2–Л4). Права на базе с привилегиями по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13620000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.reapply() returns void language plpgsql as $$
begin
  drop function if exists public.club_profile();
  drop function if exists public.club_profile_by_bot(text);
  drop function if exists public.club_profile_save(uuid, jsonb);
  drop function if exists public.auth_login_club(text, text, uuid);
  drop table if exists public.club_profile;
end $$;

select not exists (select 1 from clubs) as empty \gset

-- С1: один клуб — пользователи без клуба получают его.
insert into clubs(id,name) values (pg_temp.uid(1),'Kickstart');
insert into users(id,telegram_id,display_name) values (pg_temp.uid(21),136221,'Без клуба');
select pg_temp.reapply();
\i db/migrations/0359_club_profile.sql
\i db/migrations/0360_club_profile_short_logo.sql
\i db/migrations/0361_club_profile_bot.sql
\i db/migrations/0362_club_invite_login.sql
select case when :'empty'::boolean then is((select club_id from users where id = pg_temp.uid(21)), pg_temp.uid(1), 'С1: один клуб: пользователь без клуба получил его') else skip('в базе уже есть клубы', 1) end;

-- С1: два клуба — ничего не заполняется.
insert into clubs(id,name) values (pg_temp.uid(2),'Второй'), (pg_temp.uid(3),'Третий');
insert into users(id,telegram_id,display_name) values (pg_temp.uid(22),136222,'Без клуба 2');
\i db/migrations/0362_club_invite_login.sql
select is((select club_id from users where id = pg_temp.uid(22)), null, 'С1: несколько клубов: клуб не подставляется');

-- Паспорта: Kickstart в своём боте, клубы 2 и 3 в общем боте.
delete from club_profile;
insert into club_profile(club_id, title, bot_username, invite_code) values
  (pg_temp.uid(1), 'Kickstart', 'kicksapp', null),
  (pg_temp.uid(2), 'Клуб Б', 'shared_bot', 'club-b'),
  (pg_temp.uid(3), 'Клуб В', 'shared_bot', 'club-v');

-- Л2: бот одного клуба
select is(auth_login_club('kicksapp', null, null), '{"club": "13620000-0000-0000-0000-000000000001"}'::jsonb, 'Л2: новый человек в боте Kickstart — Kickstart');
select is(auth_login_club('@KicksApp', 'club_club-b', null) ->> 'club', pg_temp.uid(1)::text, 'Л2: бот Kickstart не уводит в чужой клуб по коду');
-- Л3: общий бот
select is(auth_login_club('shared_bot', 'club_club-b', null) ->> 'club', pg_temp.uid(2)::text, 'Л3: общий бот + код Б — клуб Б');
select is(auth_login_club('shared_bot', 'club_club-v', null) ->> 'club', pg_temp.uid(3)::text, 'Л3: общий бот + код В — клуб В');
select is(auth_login_club('shared_bot', null, null) ->> 'error', 'no_club_invite', 'Л3: общий бот без кода — отказ');
select is(auth_login_club('shared_bot', 'camp_zima', null) ->> 'error', 'no_club_invite', 'Л3: другой параметр запуска — отказ');
select is(auth_login_club('shared_bot', 'club_nope', null) ->> 'error', 'no_club_invite', 'Л3: неизвестный код — отказ');
update club_profile set invite_code = 'ks' || 'code' where club_id = pg_temp.uid(1);
select is(auth_login_club('shared_bot', 'club_kscode', null) ->> 'error', 'no_club_invite', 'Л3: код клуба другого бота в общем боте не работает');
select is(auth_login_club('unknown_bot', null, null) ->> 'error', 'unknown_bot', 'Л1: неизвестный бот');
select is(auth_login_club('', null, null) ->> 'error', 'unknown_bot', 'Л1: пустое имя бота');
-- Л4: существующий человек
select is(auth_login_club('kicksapp', null, pg_temp.uid(1)) ->> 'club', pg_temp.uid(1)::text, 'Л4: человек Kickstart входит через Kickstart');
select is(auth_login_club('shared_bot', 'club_club-b', pg_temp.uid(1)) ->> 'error', 'other_club', 'Л4/Р1: человек Kickstart в общем боте — other_club');
select is(auth_login_club('kicksapp', null, pg_temp.uid(2)) ->> 'error', 'other_club', 'Л4/Р1: человек клуба Б в боте Kickstart — other_club');
select is(auth_login_club('shared_bot', 'club_club-v', pg_temp.uid(2)) ->> 'club', pg_temp.uid(2)::text, 'Л4: человек клуба Б по чужому коду остаётся в Б');

-- С2: код приглашения в паспорте
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),136211,pg_temp.uid(2),true,'Админ Б'),
  (pg_temp.uid(14),136214,pg_temp.uid(2),false,'Родитель Б');
select pg_temp.login(11);
select is((select invite_code from club_profile()), 'club-b', 'С2: админ видит код приглашения');
select lives_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Клуб Б","bot_username":"shared_bot","invite_code":" Club-B2 "}')$$, 'С2: смена кода');
select is((select invite_code from club_profile()), 'club-b2', 'С2: код в нижнем регистре без пробелов');
select lives_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Клуб Б2"}')$$, 'С2: сохранение без ключа invite_code');
select is((select invite_code from club_profile()), 'club-b2', 'С2: без ключа код прежний');
select is((select bot_username from club_profile()), 'shared_bot', 'С2: без ключа бот прежний');
select ok((select after->>'invite_code'='club-b2' from audit_log where entity='club_profile' order by id desc limit 1), 'С2: журнал содержит код');
select throws_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Б","invite_code":"club-v"}')$$, '23505', null, 'С2: код другого клуба занят');
select throws_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Б","invite_code":"a"}')$$, '22023', null, 'С2: код короче 3');
select throws_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Б","invite_code":"-ab"}')$$, '22023', null, 'С2: код с дефиса');
select throws_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Б","invite_code":"club_b"}')$$, '22023', null, 'С2: подчёркивание нельзя');
select throws_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Б","invite_code":5}')$$, '22023', null, 'С2: не строка');
select lives_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Б","invite_code":null}')$$, 'С2: null очищает');
select is((select invite_code from club_profile()), null, 'С2: код очищен');
select pg_temp.login(14);
select throws_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"x","invite_code":"evil"}')$$, '42501', null, 'С2: родитель не меняет код');
reset role;

-- Н1: бот клуба получателя
insert into users(id,telegram_id,club_id,display_name) values (pg_temp.uid(15),136215,pg_temp.uid(1),'Родитель K'), (pg_temp.uid(16),136216,pg_temp.uid(3),'Родитель В');
update club_profile set bot_username = null where club_id = pg_temp.uid(3);
set local role service_role;
select is((select bot_username from notify_bots(array[136215]::bigint[])), 'kicksapp', 'Н1: человек Kickstart — бот Kickstart');
select is((select bot_username from notify_bots(array[136214]::bigint[])), 'shared_bot', 'Н1: человек клуба Б — общий бот');
select is((select bot_username from notify_bots(array[136216]::bigint[])), null, 'Н1: у клуба нет бота — null (не чужой бот)');
select is((select count(*)::int from notify_bots(array[136215, 136214, 999]::bigint[])), 2, 'Н1: только известные получатели');
-- Н3: паспорт для текстов бота
update club_profile set invite_code = 'club-b' where club_id = pg_temp.uid(2);
update club_profile set bot_username = 'shared_bot' where club_id = pg_temp.uid(3);
select is((select title from bot_club_profile('kicksapp', 999, null)), 'Kickstart', 'Н3: бот Kickstart — паспорт Kickstart');
select is((select title from bot_club_profile('shared_bot', 136214, null)), 'Б', 'Н3: общий бот, человек клуба Б — паспорт Б');
select is((select title from bot_club_profile('shared_bot', 136215, null)), null, 'Н3: общий бот, человек Kickstart — пусто');
select is((select title from bot_club_profile('shared_bot', 999, 'club_club-b')), 'Б', 'Н3: общий бот, новый человек с кодом Б — паспорт Б');
select is((select title from bot_club_profile('shared_bot', 999, 'club_kscode')), null, 'Н3: код клуба другого бота — пусто');
select is((select title from bot_club_profile('shared_bot', 999, null)), null, 'Н3: общий бот без кода — пусто (нейтральные тексты)');
select is((select title from bot_club_profile('nobody_bot', 136214, 'club_club-b')), null, 'Н3: неизвестный бот — пусто');
reset role;
select ok(not has_function_privilege('authenticated','public.bot_club_profile(text,bigint,text)','execute'), 'Н3: вошедшие не вызывают bot_club_profile');
select ok(not has_function_privilege('authenticated','public.notify_bots(bigint[])','execute'), 'Н1: вошедшие не вызывают notify_bots');
select ok(not has_function_privilege('anon','public.notify_bots(bigint[])','execute'), 'Н1: anon не вызывает notify_bots');

-- Права
select ok(not has_function_privilege('authenticated','public.auth_login_club(text,text,uuid)','execute'), 'Л: вошедшие не вызывают auth_login_club');
select ok(not has_function_privilege('anon','public.auth_login_club(text,text,uuid)','execute'), 'Л: anon не вызывает auth_login_club');
select ok(has_function_privilege('service_role','public.auth_login_club(text,text,uuid)','execute'), 'Л: служебная роль вызывает');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid=to_regprocedure('public.auth_login_club(text,text,uuid)')), 'Л: definer, search_path пуст');
select ok(not has_function_privilege('anon','public.club_profile()','execute'), 'С2: anon не читает паспорт');
select ok(not has_table_privilege('authenticated','public.club_profile','update'), 'С2: прямой UPDATE паспорта закрыт');

select * from finish();
rollback;
