-- pgTAP: паспорт клуба (#1236 этап 1а, миграция 0359, docs/CLUB_PASSPORT_ACCEPTANCE.md, П1-П7).
-- Права проверяются на базе с привилегиями по умолчанию Supabase: миграция применяется заново после alter default privileges.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13590000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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

-- П2 и последняя проверка (один клуб) требуют базы без клубов. Тест запускается и на полной базе после прогона
-- других тестов (откат 0359 в run-db-tests.sh), где клубы уже есть: там эти проверки пропускаются, остальные идут.
select not exists (select 1 from clubs) as empty \gset

-- П2: пустая база (новая установка) — паспорт не создаётся.
select pg_temp.reapply();
\i db/migrations/0359_club_profile.sql
select case when :'empty'::boolean then is((select count(*)::int from club_profile), 0, 'П2: пустая установка: паспорт не создаётся') else skip('в базе уже есть клубы', 1) end;

-- П2 (ревью #1344): единственный клуб, который не Kickstart, паспорт Kickstart не получает.
insert into clubs(id,name) values (pg_temp.uid(1),'Академия Б');
select pg_temp.reapply();
\i db/migrations/0359_club_profile.sql
select case when :'empty'::boolean then is((select count(*)::int from club_profile), 0, 'П2: единственный клуб не Kickstart: паспорт не заполняется') else skip('в базе уже есть клубы', 1) end;
select case when :'empty'::boolean then is((select count(*)::int from club_profile where title ilike '%kickstart%' or channel_url like '%kickstart%' or branches::text like '%Red Garden%'), 0, 'П2: контакты и филиалы Kickstart не скопированы') else skip('в базе уже есть клубы', 1) end;
delete from clubs where id = pg_temp.uid(1);

-- П2: один клуб (Kickstart) — паспорт заполнен ровно текущими значениями из кода.
insert into clubs(id,name) values (pg_temp.uid(1),'FC Kick-Start Tbilisi');
select pg_temp.reapply();
\i db/migrations/0359_club_profile.sql
select case when :'empty'::boolean then is((select count(*)::int from club_profile), 1, 'П2: один клуб: паспорт создан') else skip('в базе уже есть клубы', 1) end;
select case when :'empty'::boolean then is((select title from club_profile where club_id=pg_temp.uid(1)), 'FC KickStart Tbilisi', 'П2: название как на экранах') else skip('в базе уже есть клубы', 1) end;
select case when :'empty'::boolean then is((select channel_url from club_profile), 'https://t.me/fc_kickstart_tbs', 'П2: канал') else skip('в базе уже есть клубы', 1) end;
select case when :'empty'::boolean then is((select admin_chat_url from club_profile), 'https://t.me/fc_kickstart_tbs_admin', 'П2: чат администратора') else skip('в базе уже есть клубы', 1) end;
select case when :'empty'::boolean then is((select installment_chat_url from club_profile), 'https://t.me/coach_siordia', 'П2: контакт рассрочки') else skip('в базе уже есть клубы', 1) end;
select case when :'empty'::boolean then is((select branches from club_profile), '[
  {"name":"Red Garden","map":"https://www.google.com/maps?q=41.724328,44.755409"},
  {"name":"Ortachala","map":"https://maps.app.goo.gl/o1VdhsCw8cdAWUq4A"},
  {"name":"Isani","map":"https://maps.app.goo.gl/cSQRGNk3Ug1UBedx8"}]'::jsonb, 'П2: три филиала с картами в прежнем порядке') else skip('в базе уже есть клубы', 1) end;

-- Повторное применение миграции не меняет существующий паспорт.
update club_profile set title='Изменено владельцем';
\i db/migrations/0359_club_profile.sql
select case when :'empty'::boolean then is((select title from club_profile), 'Изменено владельцем', 'повторный запуск миграции не перезаписывает паспорт') else skip('в базе уже есть клубы', 1) end;

-- П2: два клуба — значения Kickstart никому не подставляются.
insert into clubs(id,name) values (pg_temp.uid(2),'Второй клуб');
select pg_temp.reapply();
\i db/migrations/0359_club_profile.sql
select case when :'empty'::boolean then is((select count(*)::int from club_profile), 0, 'П2: два клуба: паспорт не заполняется') else skip('в базе уже есть клубы', 1) end;

-- П4: права на базе с привилегиями по умолчанию Supabase.
select ok(not has_function_privilege('anon','public.club_profile()','execute'), 'П4: anon не читает паспорт');
select ok(not has_function_privilege('anon','public.club_profile_save(uuid,jsonb)','execute'), 'П4: anon не сохраняет паспорт');
select ok(not has_function_privilege('public','public.club_profile_save(uuid,jsonb)','execute'), 'П4: public не сохраняет паспорт');
select ok(has_function_privilege('authenticated','public.club_profile()','execute'), 'П4: вошедшие читают паспорт');
select ok(not has_table_privilege('anon','public.club_profile','select'), 'П4: anon не читает таблицу');
select ok(not has_table_privilege('authenticated','public.club_profile','select'), 'П4: прямое чтение таблицы закрыто');
select ok(not has_table_privilege('authenticated','public.club_profile','insert')
  and not has_table_privilege('authenticated','public.club_profile','update')
  and not has_table_privilege('authenticated','public.club_profile','delete'), 'П4: прямая запись таблицы закрыта');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid='public.club_profile()'::regprocedure), 'club_profile: security definer, search_path пуст');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid='public.club_profile_save(uuid,jsonb)'::regprocedure), 'club_profile_save: security definer, search_path пуст');

insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),135911,pg_temp.uid(1),true,'Админ A'),
  (pg_temp.uid(12),135912,pg_temp.uid(2),true,'Админ B'),
  (pg_temp.uid(13),135913,pg_temp.uid(1),false,'Тренер A'),
  (pg_temp.uid(14),135914,pg_temp.uid(1),false,'Родитель A'),
  (pg_temp.uid(15),135915,null,false,'Гость без клуба');
insert into groups(id,club_id,name) values (pg_temp.uid(20),pg_temp.uid(1),'U7');
insert into coach_groups values (pg_temp.uid(13),pg_temp.uid(20));

-- П5: сохранение администратором.
select pg_temp.login(11);
select is((select count(*)::int from club_profile()), 0, 'П3: строки паспорта нет: пустой ответ');
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":" Клуб A ","channel_url":"https://t.me/a_channel","admin_chat_url":"https://t.me/a_admin","installment_chat_url":"","branches":[{"name":"Север","map":"https://maps.example/a"},{"name":"Юг"}]}')$$, 'П5: администратор сохраняет паспорт своего клуба');
select is((select title from club_profile()), 'Клуб A', 'П5: название без пробелов по краям');
select is((select installment_chat_url from club_profile()), null, 'П1: пустая ссылка хранится как null');
select is((select branches from club_profile()), '[{"name":"Север","map":"https://maps.example/a"},{"name":"Юг","map":null}]'::jsonb, 'П1: филиалы, карта необязательна');
reset role;
select is((select updated_by from public.club_profile where club_id=pg_temp.uid(1)), pg_temp.uid(11), 'П1: кто обновил');
select pg_temp.login(11);

-- П6: журнал изменений.
select is((select count(*)::int from audit_log where entity='club_profile' and entity_id=pg_temp.uid(1)), 1, 'П6: изменение записано в журнал');
select ok((select before is null and after->>'title'='Клуб A' and actor_id=pg_temp.uid(11) and action='create'
  from audit_log where entity='club_profile' and entity_id=pg_temp.uid(1)), 'П6: журнал: до, после, автор, действие');
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","channel_url":"https://t.me/a_channel","admin_chat_url":"https://t.me/a_admin","branches":[{"name":"Север","map":"https://maps.example/a"},{"name":"Юг","map":""}]}')$$, 'П6: повторное сохранение тех же значений');
select is((select count(*)::int from audit_log where entity='club_profile'), 1, 'П6: те же значения: новой записи журнала нет');
select lives_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Клуб A","admin_chat_url":"https://t.me/a_admin2"}')$$, 'П5: изменение одного поля, остальные очищены');
select is((select count(*)::int from audit_log where entity='club_profile'), 2, 'П6: изменение: вторая запись журнала');
select ok((select before->>'admin_chat_url'='https://t.me/a_admin' and after->>'admin_chat_url'='https://t.me/a_admin2' and action='change'
  from audit_log where entity='club_profile' order by id desc limit 1), 'П6: изменение: старое и новое значение');
select is((select branches from club_profile()), '[]'::jsonb, 'П1: филиалы не переданы: пустой список');

-- П5: проверка формы данных.
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"  "}')$$, '22023', null, 'П5: пустое название отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), jsonb_build_object('title', repeat('x', 81)))$$, '22023', null, 'П5: название длиннее 80 отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","channel_url":"http://t.me/a"}')$$, '22023', null, 'П5: ссылка не https отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","admin_chat_url":"javascript:alert(1)"}')$$, '22023', null, 'П5: javascript: отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), jsonb_build_object('title','A','channel_url','https://t.me/'||repeat('x',300)))$$, '22023', null, 'П5: ссылка длиннее 300 отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","branches":[{"name":""}]}')$$, '22023', null, 'П5: филиал без названия отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","branches":{"name":"x"}}')$$, '22023', null, 'П5: филиалы не списком отвергаются');
select throws_ok($$select club_profile_save(pg_temp.uid(1), jsonb_build_object('title','A','branches',(select jsonb_agg(jsonb_build_object('name','F'||g)) from generate_series(1,21) g)))$$, '22023', null, 'П5: больше 20 филиалов отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"A","channel":"https://t.me/a"}')$$, '22023', null, 'П5: неизвестное поле отвергается');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '"A"')$$, '22023', null, 'П5: не объект отвергается');
select is((select admin_chat_url from club_profile()), 'https://t.me/a_admin2', 'П5: после отказов паспорт не изменился');

-- П5/П7: чужой клуб и устаревший экран.
select throws_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Захват"}')$$, '42501', null, 'П7: администратор A не сохраняет паспорт клуба B');
reset role;
select is((select count(*)::int from public.club_profile where club_id=pg_temp.uid(2)), 0, 'П7: паспорт клуба B не создан');

-- П6: ошибка журнала откатывает сохранение.
reset role;
create function pg_temp.audit_fail() returns trigger language plpgsql as $$ begin raise exception 'audit down' using errcode='XX001'; end $$;
create trigger audit_fail before insert on public.audit_log for each row when (new.entity='club_profile') execute function pg_temp.audit_fail();
select pg_temp.login(11);
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Не сохранится"}')$$, 'XX001', null, 'П6: ошибка журнала: сохранение отклонено');
select is((select title from club_profile()), 'Клуб A', 'П6: ошибка журнала: паспорт прежний');
reset role;
drop trigger audit_fail on public.audit_log;

-- П7: администратор B видит и меняет только свой клуб.
select pg_temp.login(12);
select is((select count(*)::int from club_profile()), 0, 'П7: администратор B не видит паспорт A');
select lives_ok($$select club_profile_save(pg_temp.uid(2), '{"title":"Клуб B"}')$$, 'П7: администратор B сохраняет свой паспорт');
select is((select title from club_profile()), 'Клуб B', 'П7: администратор B читает свой паспорт');

-- П3: родитель и тренер клуба A читают паспорт A; гость без клуба при двух клубах ничего не получает.
select pg_temp.login(14);
select is((select title from club_profile()), 'Клуб A', 'П3: родитель клуба A читает паспорт A');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Родитель"}')$$, '42501', null, 'П5: родитель не сохраняет');
select throws_ok($$update public.club_profile set title='x'$$, '42501', null, 'П4: прямая запись родителем закрыта');
select pg_temp.login(13);
select is((select title from club_profile()), 'Клуб A', 'П3: тренер клуба A читает паспорт A');
select throws_ok($$select club_profile_save(pg_temp.uid(1), '{"title":"Тренер"}')$$, '42501', null, 'П5: тренер не сохраняет');
select pg_temp.login(15);
select is((select count(*)::int from club_profile()), 0, 'П3: гость без клуба при двух клубах: пустой ответ, не первый клуб (#713)');
select pg_temp.login(11);
select throws_ok($$update public.club_profile set title='x'$$, '42501', null, 'П4: прямая запись администратором закрыта');

-- Подмена через pg_temp не действует.
reset role;
create table pg_temp.club_profile(club_id uuid, title text, channel_url text, admin_chat_url text, installment_chat_url text, branches jsonb, updated_at timestamptz);
insert into pg_temp.club_profile values (pg_temp.uid(1),'Подмена',null,null,null,'[]',now());
select pg_temp.login(14);
select is((select title from public.club_profile()), 'Клуб A', 'pg_temp.club_profile не подменяет паспорт');

-- anon.
reset role;
set local role anon;
select throws_ok($$select public.club_profile()$$, '42501', null, 'П4: anon получает отказ');
reset role;

-- Один клуб и гость без клуба: паспорт единственного клуба (как у Kickstart сегодня).
delete from audit_log where entity='club_profile';
delete from public.club_profile where club_id=pg_temp.uid(2);
delete from users where club_id=pg_temp.uid(2);
delete from clubs where id=pg_temp.uid(2);
select pg_temp.login(15);
select case when :'empty'::boolean then is((select title from public.club_profile()), 'Клуб A', 'П3: один клуб: гость без клуба видит его паспорт') else skip('в базе уже есть клубы', 1) end;
reset role;

select * from finish();
rollback;
