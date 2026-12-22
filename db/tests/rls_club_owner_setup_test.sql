-- pgTAP: группы и доступ, которые ведёт владелец клуба (0421, docs/CLUB_OWNER_SETUP_ACCEPTANCE.md).
-- Права на базе с привилегиями по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04210000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create temp table ids (k text primary key, v uuid); grant all on ids to authenticated;

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'),(pg_temp.uid(2),'Клуб Б');
insert into club_profile(club_id,title,bot_username,invite_code,branches) values
  (pg_temp.uid(1),'Клуб А','bot_a_421','a-421','[{"name":"Стадион А"},{"name":"Зал А"}]'),
  (pg_temp.uid(2),'Клуб Б','bot_b_421','b-421','[{"name":"Стадион Б"}]');
insert into users(id,telegram_id,club_id,is_admin,display_name,telegram_username) values
  (pg_temp.uid(11),421011,pg_temp.uid(1),true,'Владелец А','owner_a421'),
  (pg_temp.uid(12),421012,pg_temp.uid(1),true,'Админ А',null),
  (pg_temp.uid(13),421013,pg_temp.uid(1),false,'Тренер А',null),
  (pg_temp.uid(14),421014,pg_temp.uid(1),false,'Родитель А','parent_a421'),
  (pg_temp.uid(15),421015,pg_temp.uid(1),false,'Ребенок А',null),
  (pg_temp.uid(16),421016,pg_temp.uid(1),true,'Второй владелец А',null),
  (pg_temp.uid(21),421021,pg_temp.uid(2),true,'Владелец Б',null),
  (pg_temp.uid(24),421024,pg_temp.uid(2),false,'Родитель Б','parent_b421');
insert into owner_private.grants(user_id,role,club_id) values (pg_temp.uid(11),'owner',pg_temp.uid(1)),(pg_temp.uid(16),'owner',pg_temp.uid(1)),(pg_temp.uid(21),'owner',pg_temp.uid(2));
insert into groups(id,club_id,name,location) values
  (pg_temp.uid(31),pg_temp.uid(1),'U10-A','Стадион А'),(pg_temp.uid(32),pg_temp.uid(1),'U7','Стадион А'),
  (pg_temp.uid(33),pg_temp.uid(1),'U8',null),(pg_temp.uid(39),pg_temp.uid(2),'U7','Стадион Б');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(13),pg_temp.uid(31));
insert into players(id,club_id,group_id,full_name) values (pg_temp.uid(41),pg_temp.uid(1),pg_temp.uid(32),'Игрок А');
insert into child_links(user_id,player_id) values (pg_temp.uid(15),pg_temp.uid(41));
insert into matches(club_id,team,played_on) values (pg_temp.uid(1),'U10',date '2026-12-20'),(pg_temp.uid(2),'U8',date '2026-12-20');

-- Права
select is(has_function_privilege(r, f, 'execute'), r = 'authenticated', r||' '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.group_admin_list()','public.group_save(uuid,text,text,boolean)','public.group_delete(uuid)','public.club_access_list(text)','public.club_access_set(uuid,boolean,text[])']) f;
select ok(not has_function_privilege(r, f, 'execute'), r||' закрыта '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.group_name_used(uuid)','public.group_is_empty(uuid)','public.club_access_locations(uuid)']) f;
select ok(has_function_privilege('service_role','public.club_admin_grant(text,bigint)','execute') and not has_function_privilege('authenticated','public.club_admin_grant(text,bigint)','execute'), 'Д8: club_admin_grant только ключу службы');

-- Г6: отказы
select pg_temp.login(13);
select throws_ok(q, '42501', 'forbidden', 'Г6: 13 '||q)
  from unnest(array['select * from group_admin_list()','select group_save(null,''X'',null,true)',
    'select group_delete(pg_temp.uid(33))','select club_access_list()','select club_access_set(pg_temp.uid(14),true,''{}'')']) q;
select pg_temp.login(14);
select throws_ok(q, '42501', 'forbidden', 'Г6: 14 '||q)
  from unnest(array['select * from group_admin_list()','select group_save(null,''X'',null,true)',
    'select group_delete(pg_temp.uid(33))','select club_access_list()','select club_access_set(pg_temp.uid(14),true,''{}'')']) q;
select pg_temp.login(15);
select throws_ok(q, '42501', 'forbidden', 'Г6: 15 '||q)
  from unnest(array['select * from group_admin_list()','select group_save(null,''X'',null,true)',
    'select group_delete(pg_temp.uid(33))','select club_access_list()','select club_access_set(pg_temp.uid(14),true,''{}'')']) q;
select pg_temp.login(21);
select throws_ok($$select group_save(pg_temp.uid(33),'Чужая',null,true)$$,'42501','forbidden','[public.group_save(uuid,text,text,boolean)] cross-club');
select throws_ok($$select group_delete(pg_temp.uid(33))$$,'42501','forbidden','[public.group_delete(uuid)] cross-club');
select throws_ok($$select club_access_set(pg_temp.uid(14),true,'{}')$$,'42501','forbidden','[public.club_access_set(uuid,boolean,text[])] cross-club');
select results_eq('select name from group_admin_list()',$$values ('U7')$$,'[public.group_admin_list()] cross-club');
select is(club_access_list('421') -> 'people' @> '[{"username":"parent_a421"}]', false, '[public.club_access_list(text)] cross-club');
select is(jsonb_path_query_array(club_access_list('parent'),'$.people[*].username'), '["parent_b421"]'::jsonb, 'Д2: поиск только в своем клубе');

-- Г1
select pg_temp.login(12);
select results_eq('select name, location, players, name_locked, can_delete from group_admin_list()',
  $$values ('U10-A','Стадион А',0,true,false),('U7','Стадион А',1,false,false),('U8',null,0,false,true)$$, '[public.group_admin_list()] direct');
-- Г2
insert into ids values ('n', group_save(null,'  U12   девочки ',' Зал  А ',null));
select results_eq($$select name, location, has_subscription, club_id from groups where id = (select v from ids where k='n')$$,
  $$values ('U12 девочки'::text,'Зал А'::text,true,pg_temp.uid(1))$$, '[public.group_save(uuid,text,text,boolean)] direct');
select throws_ok($$select group_save(null,'u12 ДЕВОЧКИ',null,true)$$,'23505','group name taken','Г2: повтор без учета регистра');
select throws_ok($$select group_save(null,'  ',null,true)$$,'22023','bad group name','Г2: пустое');
select throws_ok($$select group_save(null,repeat('я',61),null,true)$$,'22023','bad group name','Г2: длинное');
select throws_ok($$select group_save(null,'U99',repeat('я',61),true)$$,'22023','bad location','Г2: длинная площадка');
select lives_ok($$select group_save(null,'U6','Стадион Б',false)$$,'Г2: своя площадка и без абонемента');
-- Г3, Г4
select throws_ok($$select group_save(pg_temp.uid(31),'U11-A','Стадион А',null)$$,'55000','group name in use','Г4: есть матчи команды U10');
select lives_ok($$select group_save(pg_temp.uid(31),'U10-A','Зал А',false)$$,'Г3: площадка и абонемент');
select results_eq($$select location, has_subscription from groups where id = pg_temp.uid(31)$$,$$values ('Зал А'::text,false)$$,'Г3: сохранено');
select lives_ok($$select group_save(pg_temp.uid(33),'U8-B',null,null)$$,'Г4: матч чужого клуба не мешает');
select is((select has_subscription from groups where id = pg_temp.uid(33)), null, 'Г3: null не меняет признак');
select lives_ok($$select group_save(pg_temp.uid(33),'U8-B',null,null)$$,'повтор без изменений');
select throws_ok($$select group_save(pg_temp.uid(33),'u7',null,null)$$,'23505','group name taken','Г4: занятое название');
reset role;
insert into training_log(club_id,external_id,held_on,weekday,coach,group_label,kind) select pg_temp.uid(1),'t-421',date '2026-12-20','Вс','Тренер','U7, U9','Групповая';
select ok(group_name_used(pg_temp.uid(32)), 'Г4: журнал тренировок с двумя группами');
select is((select count(*) from audit_log where entity='groups' and entity_id = pg_temp.uid(33)), 1::bigint, 'Г6: повтор не пишет в журнал');
-- Г5
insert into prices(club_id,group_id,kind,amount,valid_from) values (pg_temp.uid(1),pg_temp.uid(33),'subscription',100,date '2026-12-01');
insert into weekly_schedule(group_id,weekday,starts_at) values (pg_temp.uid(33),1,'18:00');
select pg_temp.login(12);
select throws_ok($$select group_delete(pg_temp.uid(32))$$,'55000','group in use','Г5: есть игрок');
select throws_ok($$select group_delete(pg_temp.uid(31))$$,'55000','group in use','Г5: есть матчи');
select lives_ok($$select group_delete(pg_temp.uid(33))$$,'[public.group_delete(uuid)] direct');
reset role;
select is((select count(*) from groups where id = pg_temp.uid(33)) + (select count(*) from prices where group_id = pg_temp.uid(33)) + (select count(*) from weekly_schedule where group_id = pg_temp.uid(33)), 0::bigint, 'Г5: группа, цены и расписание удалены');
select is((select array_agg(action order by at, action) from audit_log where entity='groups' and actor_id = pg_temp.uid(12) and entity_id = pg_temp.uid(33) and action='delete'), array['delete'], 'Г6: удаление в журнале');

-- Д1
select pg_temp.login(12);
select throws_ok('select club_access_list()','42501','forbidden','Д1: администратор без роли владельца');
select throws_ok($$select club_access_set(pg_temp.uid(14),true,'{}')$$,'42501','forbidden','Д1: администратор не выдает права');
-- Д2
select pg_temp.login(11);
select is(jsonb_path_query_array(club_access_list(),'$.people[*].name'),'["Владелец А","Второй владелец А","Админ А"]'::jsonb,'[public.club_access_list(text)] direct');
select ok((club_access_list() -> 'locations') @> '["Стадион А","Зал А"]' and not (club_access_list() -> 'locations') @> '["нет"]', 'Д5: площадки групп и паспорта');
select throws_ok($$select club_access_list('а')$$,'22023','query too short','Д2: один знак');
select is(jsonb_array_length(club_access_list('@PARENT_a') -> 'people'),1,'Д2: по нику');
select is(jsonb_array_length(club_access_list('Ребенок') -> 'people'),0,'Д4: аккаунт ребенка не предлагается');
-- Д3
select lives_ok($$select club_access_set(pg_temp.uid(14),false,array['Зал А','Зал А',' '])$$,'[public.club_access_set(uuid,boolean,text[])] direct');
select lives_ok($$select club_access_set(pg_temp.uid(14),false,array['Зал А'])$$,'Д6: повтор');
select lives_ok($$select club_access_set(pg_temp.uid(13),true,'{}')$$,'Д3: администратор');
select lives_ok($$select club_access_set(pg_temp.uid(12),false,'{}')$$,'Д3: права сняты');
select throws_ok($$select club_access_set(pg_temp.uid(11),false,'{}')$$,'55000','own access','Д4: свои права');
select throws_ok($$select club_access_set(pg_temp.uid(16),false,'{}')$$,'55000','owner access','Д4: другой владелец');
select throws_ok($$select club_access_set(pg_temp.uid(15),true,'{}')$$,'55000','child account','Д4: ребенок');
select throws_ok($$select club_access_set(pg_temp.uid(14),false,array['Чужой'])$$,'22023','unknown location','Д5: неизвестная площадка');
select throws_ok($$select club_access_set(pg_temp.uid(14),null,'{}')$$,'22023','bad access','неполные данные');
select throws_ok($$select club_access_set(pg_temp.uid(24),true,'{}')$$,'42501','forbidden','Д2: человек другого клуба');
reset role;
select results_eq($$select id, is_admin from users where id in (pg_temp.uid(12),pg_temp.uid(13),pg_temp.uid(14),pg_temp.uid(24)) order by id$$,
  $$values (pg_temp.uid(12),false),(pg_temp.uid(13),true),(pg_temp.uid(14),false),(pg_temp.uid(24),false)$$,'Д3: итог');
select is((select array_agg(location) from location_admins where user_id = pg_temp.uid(14)),array['Зал А'],'Д3: филиал кассы один');
select is((select count(*) from audit_log where entity='users' and entity_id = pg_temp.uid(14)),1::bigint,'Д6: одна запись');
-- Д5: выданная площадка остаётся, даже если её больше нет в списке
insert into location_admins values (pg_temp.uid(14),'Старая');
select pg_temp.login(11);
select lives_ok($$select club_access_set(pg_temp.uid(14),false,array['Старая'])$$,'Д5: уже выданная сохраняется');
select pg_temp.login(12);
select throws_ok('select * from group_admin_list()','42501','forbidden','Д3: снятый администратор теряет доступ');
reset role;
select is((select count(*) from location_admins where user_id = pg_temp.uid(14)),1::bigint,'Д3: другая площадка снята');

-- Д8
insert into clubs(id,name) values (pg_temp.uid(3),'Клуб В');
insert into club_profile(club_id,title,bot_username,invite_code) values (pg_temp.uid(3),'Клуб В','bot_a_421','v-421');
insert into users(id,telegram_id,club_id,display_name) values (pg_temp.uid(51),421051,pg_temp.uid(3),'Первый'),(pg_temp.uid(52),421052,pg_temp.uid(3),'Второй');
set local role service_role;
select throws_ok($$select * from club_admin_grant('v-421',421014)$$,'P0002','user not found in this club: open the invite link first','[public.club_admin_grant(text,bigint)] cross-club');
select results_eq($$select user_id, club_title from club_admin_grant('v-421',421051)$$,$$values (pg_temp.uid(51),'Клуб В')$$,'[public.club_admin_grant(text,bigint)] direct');
reset role;
select is((select is_admin from users where id = pg_temp.uid(14)),false,'Д8: человек другого клуба прав не получил');
select is((select display_name from club_admin_grant('v-421',421051)),'Первый','[public.club_admin_grant(text,bigint)] legacy');
select lives_ok($$select * from club_admin_grant('v-421',421051)$$,'Д8: повтор');
select lives_ok($$select * from club_admin_grant('v-421',421052)$$,'Д8: второй администратор');
select is((select array_agg(user_id) from owner_private.grants where club_id = pg_temp.uid(3)),array[pg_temp.uid(51)],'Д8: владелец один, первый');
select is((select array_agg(user_id) from owner_private.cash_receivers where club_id = pg_temp.uid(3)),array[pg_temp.uid(51)],'Д9: получатель наличных новый владелец');
select pg_temp.login(51);
select is(owner_me() ->> 'is_owner','true','Д8: разделы владельца открыты');
select is(cash_handover_role()::text,'owner','Д9: прием наличных открыт');
select lives_ok($$select group_save(null,'U7','Поле',true)$$,'владелец нового клуба создает группу');
reset role;
select * from finish();
rollback;
