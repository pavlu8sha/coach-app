-- pgTAP: 0425 (#1435), условия Г4а, Г9, Д10 из docs/CLUB_OWNER_SETUP_ACCEPTANCE.md.
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04250000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'),(pg_temp.uid(2),'Клуб Б');
insert into club_profile(club_id,title,bot_username,invite_code) values (pg_temp.uid(1),'Клуб А','bot_a_425','a-425'),(pg_temp.uid(2),'Клуб Б','bot_b_425','b-425');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),425011,pg_temp.uid(1),true,'Владелец А'),(pg_temp.uid(12),425012,pg_temp.uid(1),true,'Админ А'),
  (pg_temp.uid(14),425014,pg_temp.uid(1),false,'Родитель А'),(pg_temp.uid(21),425021,pg_temp.uid(2),true,'Владелец Б');
insert into owner_private.grants(user_id,role,club_id) values (pg_temp.uid(11),'owner',pg_temp.uid(1)),(pg_temp.uid(21),'owner',pg_temp.uid(2));
insert into groups(id,club_id,name,location) values
  (pg_temp.uid(31),pg_temp.uid(1),'U10-A','Зал'),(pg_temp.uid(32),pg_temp.uid(1),'U12-A','Зал'),(pg_temp.uid(33),pg_temp.uid(1),'U14-B','Зал');
insert into players(id,club_id,group_id,full_name) values (pg_temp.uid(41),pg_temp.uid(1),pg_temp.uid(31),'Игрок А');
insert into matches(club_id,team,played_on) values (pg_temp.uid(1),'U10',date '2026-12-20'),(pg_temp.uid(1),'U12',date '2026-12-20'),(pg_temp.uid(1),'U14-B',date '2026-12-20');

-- Права
select is(has_function_privilege(r,'public.club_access_cash(uuid)','execute'), r='authenticated', r||' club_access_cash')
  from unnest(array['anon','authenticated','service_role']) r;
select ok(not has_table_privilege(r,t,p), format('Г9: %s не пишет в %s (%s)',r,t,p))
  from unnest(array['anon','authenticated']) r, unnest(array['public.groups','public.location_admins']) t, unnest(array['insert','delete','truncate']) p;
select ok(not has_table_privilege('authenticated','public.location_admins','update'),'Г9: касса филиала не меняется напрямую');
select ok(has_table_privilege('authenticated','public.groups','update'),'Г9: for share при переводе игрока требует права UPDATE, изменение закрывает триггер');
select ok(has_table_privilege('authenticated','public.groups','select') and has_table_privilege('authenticated','public.location_admins','select'),'Г9: чтение осталось');

-- Г9: обычный администратор
select pg_temp.login(12);
select throws_ok($$insert into groups(club_id,name) values (pg_temp.uid(1),'Мимо')$$,'42501',null,'[public.groups] rls');
select throws_ok($$update groups set name='U99' where id=pg_temp.uid(31)$$,'42501','forbidden','Г9: прямое переименование');
select throws_ok($$delete from groups where id=pg_temp.uid(32)$$,'42501',null,'Г9: прямое удаление');
select throws_ok($$insert into location_admins values (pg_temp.uid(14),'Зал')$$,'42501',null,'[public.location_admins] rls');
select throws_ok($$delete from location_admins$$,'42501',null,'Г9: прямое снятие кассы');

-- Г4а: опечатка
select lives_ok($$select group_save(null,'U10-C','Зал',true)$$,'Г4а: новая группа с опечаткой');
select results_eq($$select name_locked, can_delete from group_admin_list() where name='U10-C'$$,$$values (false,true)$$,'Г4а: свободна, хотя U10 играла');
select results_eq($$select name_locked, can_delete from group_admin_list() where name='U10-A'$$,$$values (true,false)$$,'Г4: группа с игроками закреплена матчами U10');
select results_eq($$select name_locked, can_delete from group_admin_list() where name='U12-A'$$,$$values (true,false)$$,'Г4а: единственная группа команды закреплена');
select results_eq($$select name_locked, can_delete from group_admin_list() where name='U14-B'$$,$$values (true,false)$$,'Г4: точное название закреплено');
select lives_ok($$select group_save((select id from groups where name='U10-C'),'U10-B','Зал',null)$$,'Г4а: переименована');
select throws_ok($$select group_save(pg_temp.uid(31),'U11-A','Зал',null)$$,'55000','group name in use','Г4: рабочая группа не переименована');
select lives_ok($$select group_delete((select id from groups where name='U10-B'))$$,'Г4а: удалена');
select throws_ok($$select club_access_cash(pg_temp.uid(12))$$,'42501','forbidden','Д10: администратор не владелец');
reset role;

-- Д10
insert into payments(player_id,amount,paid_on,method,recorded_by) values (pg_temp.uid(41),100,date '2026-12-20','Наличные',pg_temp.uid(12)),(pg_temp.uid(41),70,date '2026-12-20','Перевод',pg_temp.uid(12));
select pg_temp.login(11);
select is(club_access_cash(pg_temp.uid(12)),0::numeric,'Д10: получателя наличных нет');
reset role;
insert into owner_private.cash_receivers(club_id,user_id) values (pg_temp.uid(1),pg_temp.uid(11));
select pg_temp.login(11);
select is(club_access_cash(pg_temp.uid(12)),100::numeric,'[public.club_access_cash(uuid)] direct');
select is(club_access_cash(pg_temp.uid(14)),0::numeric,'Д10: у остальных ноль');
select lives_ok($$select club_access_set(pg_temp.uid(12),false,'{}')$$,'Д10: снять права можно');
select pg_temp.login(21);
select throws_ok($$select club_access_cash(pg_temp.uid(12))$$,'42501','forbidden','[public.club_access_cash(uuid)] cross-club');

-- Н: заказ экипировки родителями
select throws_ok($$select club_setting_write(pg_temp.uid(1),'equipment.parent_order','','on')$$,'42501','forbidden','[public.club_setting_write(uuid,text,text,text)] cross-club');
select pg_temp.login(14);
select throws_ok($$select club_setting_write(pg_temp.uid(1),'equipment.parent_order','','on')$$,'42501','forbidden','Н2: родитель');
reset role;
update users set is_admin=true where id=pg_temp.uid(12);
select pg_temp.login(12);
select throws_ok($$select club_setting_write(pg_temp.uid(1),'equipment.parent_order','','on')$$,'42501','unsupported setting','Н2: администратор не владелец');
select lives_ok($$select club_setting_write(pg_temp.uid(1),'equipment.notify_parent','','on')$$,'Н2: прочие ключи администратору открыты');
select pg_temp.login(11);
select throws_ok($$select club_setting_write(pg_temp.uid(1),'equipment.parent_order','U10','on')$$,'42501','unsupported setting','Н2: только общий ключ');
select lives_ok($$select club_setting_write(pg_temp.uid(1),'equipment.parent_order','','on')$$,'[public.club_setting_write(uuid,text,text,text)] direct');
reset role;
select is((select value from club_settings where club_id=pg_temp.uid(1) and key='equipment.parent_order'),'on','Н1: сохранено');
select is((select value from club_settings where club_id=pg_temp.uid(1) and key='equipment.notify_parent'),'on','[public.club_setting_write(uuid,text,text,text)] legacy');
select is((select count(*)::int from club_settings where club_id=pg_temp.uid(2) and key='equipment.parent_order'),0,'Н2: чужой клуб не тронут');
select ok(club_setting_history_key('equipment.parent_order') and club_setting_history_key('equipment.notify_parent') and not club_setting_history_key('consent.mode'),'Н1: ключ заказа родителем открыт, прежние на месте');
select throws_ok($$insert into groups(club_id,name) values (pg_temp.uid(1),null)$$,'23502',null,'[public.groups] constraint');
select throws_ok($$insert into location_admins values (null,'Зал')$$,'23502',null,'[public.location_admins] constraint');
select * from finish();
rollback;
