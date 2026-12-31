-- pgTAP: паспорт клуба, короткое название и эмблема (#1236 этап 1б, миграция 0360, docs/CLUB_PASSPORT_ACCEPTANCE.md, Б1–Б3).
-- Права проверяются на базе с привилегиями по умолчанию Supabase: 0359 и 0360 применяются заново после alter default privileges.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13600000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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

-- Б2 требует базы без клубов (новая установка); на полной базе после других тестов (откат 0360) эти проверки пропускаются.
select not exists (select 1 from clubs) as empty \gset

-- Б2: один клуб — Kickstart получает короткое название и эмблему.
insert into clubs(id,name) values (pg_temp.uid(1),'Kickstart');
select pg_temp.reapply();
\i db/migrations/0359_club_profile.sql
\i db/migrations/0360_club_profile_short_logo.sql
select case when :'empty'::boolean then is((select short_title from club_profile), 'FC KickStart', 'Б2: короткое название Kickstart') else skip('в базе уже есть клубы', 1) end;
select case when :'empty'::boolean then is((select logo_url from club_profile), '/img/club-logo.jpg', 'Б2: эмблема Kickstart') else skip('в базе уже есть клубы', 1) end;
-- повторный запуск не перезаписывает правки владельца
update club_profile set short_title='Своё', logo_url=null;
\i db/migrations/0360_club_profile_short_logo.sql
select case when :'empty'::boolean then is((select short_title from club_profile), 'Своё', 'Б2: повторный запуск не трогает короткое название') else skip('в базе уже есть клубы', 1) end;
select case when :'empty'::boolean then is((select logo_url from club_profile), null, 'Б2: повторный запуск не возвращает эмблему') else skip('в базе уже есть клубы', 1) end;

-- Б2: два клуба — значений Kickstart нет.
insert into clubs(id,name) values (pg_temp.uid(2),'Второй');
select pg_temp.reapply();
\i db/migrations/0359_club_profile.sql
\i db/migrations/0360_club_profile_short_logo.sql
select case when :'empty'::boolean then is((select count(*)::int from club_profile), 0, 'Б2: два клуба: паспорт не заполняется') else skip('в базе уже есть клубы', 1) end;

-- Б3: права после пересоздания функций.
select ok(not has_function_privilege('anon','public.club_profile()','execute'), 'Б3: anon не читает');
select ok(not has_function_privilege('anon','public.club_profile_save(uuid,jsonb)','execute'), 'Б3: anon не сохраняет');
select ok(has_function_privilege('authenticated','public.club_profile()','execute'), 'Б3: вошедшие читают');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid='public.club_profile()'::regprocedure), 'Б3: club_profile: definer, search_path пуст');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid='public.club_profile_save(uuid,jsonb)'::regprocedure), 'Б3: club_profile_save: definer, search_path пуст');
select ok(not has_table_privilege('authenticated','public.club_profile','select'), 'Б3: прямое чтение таблицы закрыто');

insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),136011,pg_temp.uid(1),true,'Админ A'),
  (pg_temp.uid(12),136012,pg_temp.uid(2),true,'Админ B'),
  (pg_temp.uid(14),136014,pg_temp.uid(1),false,'Родитель A');

select pg_temp.login(11);
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","short_title":" A ","logo_url":"https://cdn.example/logo.png"}')$$, 'Б3: сохранение с коротким названием и эмблемой');
select is((select short_title from club_profile()), 'A', 'Б3: короткое название без пробелов');
select is((select logo_url from club_profile()), 'https://cdn.example/logo.png', 'Б3: эмблема https');
select ok((select after->>'short_title'='A' and after->>'logo_url'='https://cdn.example/logo.png' from audit_log where entity='club_profile' order by id desc limit 1), 'Б3: журнал содержит новые поля');
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","logo_url":"/img/club-logo.jpg"}')$$, 'Б1: файл приложения /img/…');
select is((select short_title from club_profile()), null, 'Б3: без поля короткое название очищено');
select is((select count(*)::int from audit_log where entity='club_profile'), 2, 'Б3: изменение записано в журнал');
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","logo_url":"/img/club-logo.jpg"}')$$, 'Б3: те же значения');
select is((select count(*)::int from audit_log where entity='club_profile'), 2, 'Б3: те же значения: журнал не растёт');

select throws_ok($$select club_profile_save(pg_temp.uid(1), jsonb_build_object('title','A','short_title',repeat('x',41)))$$, '22023', null, 'Б1: короткое название длиннее 40');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","short_title":5}')$$, '22023', null, 'Б1: короткое название не строка');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","logo_url":"http://x/logo.png"}')$$, '22023', null, 'Б1: эмблема не https');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","logo_url":"/img/../secret.jpg"}')$$, '22023', null, 'Б1: путь с .. отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","logo_url":"javascript:alert(1)"}')$$, '22023', null, 'Б1: javascript: отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","logo_url":"/img/logo.gif"}')$$, '22023', null, 'Б1: только jpg, png, svg');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","channel":"https://t.me/a"}')$$, '22023', null, 'П5: неизвестное поле по-прежнему отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Захват"}')$$, '42501', null, 'П7: чужой клуб');

select pg_temp.login(14);
select is((select logo_url from club_profile()), '/img/club-logo.jpg', 'Б3: родитель читает эмблему своего клуба');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"x"}')$$, '42501', null, 'Б3: родитель не сохраняет');
select pg_temp.login(12);
select is((select count(*)::int from club_profile()), 0, 'П7: администратор B не видит паспорт A');
reset role;
set local role anon;
select throws_ok($$select public.club_profile()$$, '42501', null, 'Б3: anon получает отказ');
reset role;

select * from finish();
rollback;
