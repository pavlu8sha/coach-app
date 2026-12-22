-- pgTAP: имя бота Telegram в паспорте клуба (#1236 этап 1д, миграция 0361, docs/CLUB_PASSPORT_ACCEPTANCE.md, Д1–Д3).
-- Права проверяются на базе с привилегиями по умолчанию Supabase: 0359–0361 применяются заново после alter default privileges.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13610000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.reapply() returns void language plpgsql as $$
begin
  drop function if exists public.club_profile();
  drop function if exists public.club_profile_save(uuid, jsonb);
  drop table if exists public.club_profile;
end $$;

-- Д2 требует базы без клубов (новая установка); на полной базе после других тестов (откат 0361) эти проверки пропускаются.
select not exists (select 1 from clubs) as empty \gset

-- Д2: один клуб — Kickstart получает прежнее имя бота.
insert into clubs(id,name) values (pg_temp.uid(1),'Kickstart');
select pg_temp.reapply();
\i db/migrations/0359_club_profile.sql
\i db/migrations/0360_club_profile_short_logo.sql
\i db/migrations/0361_club_profile_bot.sql
select case when :'empty'::boolean then is((select bot_username from club_profile), 'kicksapp', 'Д2: имя бота Kickstart') else skip('в базе уже есть клубы', 1) end;
update club_profile set bot_username = null;
\i db/migrations/0361_club_profile_bot.sql
select case when :'empty'::boolean then is((select bot_username from club_profile), 'kicksapp', 'Д2: повторный запуск заполняет пустое поле, пока правок владельца нет') else skip('в базе уже есть клубы', 1) end;

-- Д2: два клуба — значений Kickstart нет.
insert into clubs(id,name) values (pg_temp.uid(2),'Второй');
select pg_temp.reapply();
\i db/migrations/0359_club_profile.sql
\i db/migrations/0360_club_profile_short_logo.sql
\i db/migrations/0361_club_profile_bot.sql
select case when :'empty'::boolean then is((select count(*)::int from club_profile), 0, 'Д2: два клуба: паспорт не заполняется') else skip('в базе уже есть клубы', 1) end;

-- Д3: права после пересоздания функций.
select ok(not has_function_privilege('anon','public.club_profile()','execute'), 'Д3: anon не читает');
select ok(not has_function_privilege('anon','public.club_profile_save(uuid,jsonb)','execute'), 'Д3: anon не сохраняет');
select ok(has_function_privilege('authenticated','public.club_profile()','execute'), 'Д3: вошедшие читают');
select ok(has_function_privilege('service_role','public.club_profile()','execute'), 'Д3: служебная роль (бот) читает');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid=to_regprocedure('public.club_profile()')), 'Д3: club_profile: definer, search_path пуст');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid=to_regprocedure('public.club_profile_save(uuid,jsonb)')), 'Д3: club_profile_save: definer, search_path пуст');
select ok(not has_table_privilege('authenticated','public.club_profile','select'), 'Д3: прямое чтение таблицы закрыто');

insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),136111,pg_temp.uid(1),true,'Админ A'),
  (pg_temp.uid(12),136112,pg_temp.uid(2),true,'Админ B'),
  (pg_temp.uid(14),136114,pg_temp.uid(1),false,'Родитель A');

select pg_temp.login(11);
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","short_title":"A","bot_username":"@club_a_bot"}')$$, 'Д1: сохранение имени бота (с @)');
select is((select bot_username from club_profile()), 'club_a_bot', 'Д1: имя бота без @');
select ok((select after->>'bot_username'='club_a_bot' from audit_log where entity='club_profile' order by id desc limit 1), 'Д1: журнал содержит имя бота');
select is((select short_title from club_profile()), 'A', 'Д1: прочие поля сохранены');
-- приложение без поля бота (до 0361) не стирает его
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","short_title":"A2"}')$$, 'Д1: сохранение без ключа bot_username');
select is((select bot_username from club_profile()), 'club_a_bot', 'Д1: без ключа имя бота прежнее');
select is((select short_title from club_profile()), 'A2', 'Д1: без ключа остальное сохранено');
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","short_title":"A2","bot_username":null}')$$, 'Д1: null очищает');
select is((select bot_username from club_profile()), null, 'Д1: имя бота очищено');
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","short_title":"A2","bot_username":""}')$$, 'Д1: пустая строка как null');
select is((select count(*)::int from audit_log where entity='club_profile'), 3, 'Д1: пустая строка при пустом поле: журнал не растёт');

select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","bot_username":"1bot"}')$$, '22023', null, 'Д1: имя с цифры');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","bot_username":"a-b-c-d"}')$$, '22023', null, 'Д1: недопустимые знаки');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","bot_username":"abc"}')$$, '22023', null, 'Д1: короче 4 знаков');
select throws_ok($$select club_profile_save(pg_temp.uid(1), jsonb_build_object('title','A','bot_username',repeat('a',33)))$$, '22023', null, 'Д1: длиннее 32 знаков');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","bot_username":"https://t.me/x"}')$$, '22023', null, 'Д1: ссылка вместо имени');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","bot_username":5}')$$, '22023', null, 'Д1: не строка');
select throws_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Захват","bot_username":"evil_bot"}')$$, '42501', null, 'П7: чужой клуб');

select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","bot_username":"club_a_bot"}')$$, 'Д1: снова задано');
-- Д5: часовой пояс только Тбилиси, через сохранение паспорта не меняется
select is((select time_zone from club_profile()), 'Asia/Tbilisi', 'Д5: часовой пояс клуба Asia/Tbilisi');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","time_zone":"Europe/Berlin"}')$$, '22023', null, 'Д5: часовой пояс через сохранение не меняется');
reset role;
select throws_ok($$update public.club_profile set time_zone = 'Europe/Berlin'$$, '23514', null, 'Д5: база не принимает другой часовой пояс');
select pg_temp.login(14);
select is((select bot_username from club_profile()), 'club_a_bot', 'Д3: родитель читает имя бота своего клуба');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"x"}')$$, '42501', null, 'Д3: родитель не сохраняет');
select pg_temp.login(12);
select is((select count(*)::int from club_profile()), 0, 'П7: администратор B не видит паспорт A');
reset role;
set local role anon;
select throws_ok($$select public.club_profile()$$, '42501', null, 'Д3: anon получает отказ');
reset role;
-- Д4: публичные данные сбора содержат бота клуба сбора, аноним их получает
insert into camps(id, club_id, name, starts_on, ends_on, active, slug) values
  (pg_temp.uid(31), pg_temp.uid(1), 'Сбор A', current_date + 30, current_date + 40, true, 'sbor-a-0361'),
  (pg_temp.uid(32), pg_temp.uid(2), 'Сбор B', current_date + 30, current_date + 40, true, 'sbor-b-0361');
set local role anon;
select is(public.camp_public('sbor-a-0361') -> 'camp' ->> 'bot', 'club_a_bot', 'Д4: сбор клуба A ведёт в бота клуба A');
select is(public.camp_public('sbor-b-0361') -> 'camp' ->> 'bot', null, 'Д4: у клуба без паспорта бота нет (не чужой бот)');
select is((select array_agg(k order by k) from jsonb_object_keys(public.camp_public('sbor-a-0361')) k), array['camp', 'seats_available', 'tariffs', 'terms'], 'Д4: состав публичных данных прежний');
reset role;
-- Д11: бот (служебная роль без пользователя) читает паспорт своего клуба по имени бота
set local role service_role;
select is((select count(*)::int from public.club_profile()), 0, 'Д11: без пользователя club_profile() пуст (поэтому нужен club_profile_by_bot)');
select is((select title from public.club_profile_by_bot('club_a_bot')), 'Клуб A', 'Д11: паспорт по имени бота');
select is((select title from public.club_profile_by_bot('@CLUB_A_BOT')), 'Клуб A', 'Д11: имя с @ и в другом регистре');
select is((select count(*)::int from public.club_profile_by_bot('other_bot')), 0, 'Д11: чужой бот — пусто');
select is((select count(*)::int from public.club_profile_by_bot(null)), 0, 'Д11: null — пусто');
reset role;
insert into club_profile(club_id, title, bot_username) values (pg_temp.uid(2), 'Клуб B', 'club_a_bot');
set local role service_role;
select is((select count(*)::int from public.club_profile_by_bot('club_a_bot')), 0, 'Д11: общий бот нескольких клубов — паспорт не выбирается наугад');
reset role;
delete from club_profile where club_id = pg_temp.uid(2);
select ok(not has_function_privilege('authenticated','public.club_profile_by_bot(text)','execute'), 'Д11: вошедшие не вызывают');
select ok(not has_function_privilege('anon','public.club_profile_by_bot(text)','execute'), 'Д11: anon не вызывает');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid=to_regprocedure('public.club_profile_by_bot(text)')), 'Д11: definer, search_path пуст');
-- прямая запись в таблицу в обход функции закрыта
select pg_temp.login(11);
select throws_ok($$update public.club_profile set bot_username = 'evil_bot'$$, '42501', null, 'Д3: прямой UPDATE от authenticated запрещён');
reset role;

select * from finish();
rollback;
