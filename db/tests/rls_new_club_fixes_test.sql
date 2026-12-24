-- pgTAP: тексты уведомлений и цена визита без значения (0451, docs/NEW_CLUB_FIXES_ACCEPTANCE.md, НК9 и НК11).
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04510000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб ₾'),(pg_temp.uid(2),'Клуб zł');
insert into club_profile(club_id,title,bot_username,invite_code,currency) values
  (pg_temp.uid(1),'Клуб ₾','bot_a_451','a-451','GEL'),(pg_temp.uid(2),'Клуб zł','bot_b_451','b-451','PLN');
insert into users(id,telegram_id,club_id,is_admin,display_name,notifications_enabled) values
  (pg_temp.uid(11),451011,pg_temp.uid(1),true,'Админ ₾',true),(pg_temp.uid(21),451021,pg_temp.uid(2),true,'Админ zł',true),
  (pg_temp.uid(22),451022,pg_temp.uid(2),false,'Тренер zł',true),(pg_temp.uid(23),451023,pg_temp.uid(2),false,'Родитель zł',true);
insert into groups(id,club_id,name) values (pg_temp.uid(31),pg_temp.uid(1),'A1'),(pg_temp.uid(32),pg_temp.uid(1),'A2'),
  (pg_temp.uid(41),pg_temp.uid(2),'B1'),(pg_temp.uid(42),pg_temp.uid(2),'B2');
insert into players(id,club_id,group_id,full_name,status) values
  (pg_temp.uid(51),pg_temp.uid(1),pg_temp.uid(32),'Гость А','active'),(pg_temp.uid(61),pg_temp.uid(2),pg_temp.uid(42),'Гость Б','active');
insert into sessions(id,group_id,starts_at,kind) values (pg_temp.uid(71),pg_temp.uid(31),now(),'training'),(pg_temp.uid(81),pg_temp.uid(41),now(),'training');

-- НК9
insert into coach_groups(user_id,group_id) values (pg_temp.uid(22),pg_temp.uid(41));
select is((select text from notifications where user_id = pg_temp.uid(22) and kind = 'coach_assigned'),
  E'Вам назначена группа B1.\nОткройте приложение: вкладки «Отметки», «Матчи» и «Группа».', 'НК9: тренеру названы его вкладки');
insert into link_requests(user_id,player_id,status) values (pg_temp.uid(23),pg_temp.uid(61),'pending');
select is((select text from notifications where user_id = pg_temp.uid(21) and kind = 'link_request'),
  E'Новый запрос на привязку ребёнка: Гость Б (B2).\nОткройте приложение: «Еще → Запросы».', 'НК9: администратору назван раздел');
select is((select count(*)::int from notifications where user_id = pg_temp.uid(11)), 0, 'чужой клуб ничего не получил');
select is((select count(*)::int from pg_proc where oid in (to_regprocedure('public.notify_link_request()'), to_regprocedure('public.notify_data_request()'), to_regprocedure('public.notify_coach_group()'))
  and (prosrc like '%вкладка «Запросы»%' or prosrc like '%«Занятия»%')), 0, 'НК9: старых названий не осталось');

-- НК11
select is(guest_visit_fee(pg_temp.uid(1))||'/'||own_visit_fee(pg_temp.uid(1)), '15/20', 'НК11: в клубе с лари прежние 15 и 20');
select throws_ok($$select guest_visit_fee(pg_temp.uid(2))$$, '22023', 'visit price not set', 'НК11: другая валюта, цена гостя не задана');
select throws_ok($$select own_visit_fee(pg_temp.uid(2))$$, '22023', 'visit price not set', 'НК11: другая валюта, цена визита не задана');
select pg_temp.login(21);
select throws_ok($$select session_guest_add(pg_temp.uid(81),pg_temp.uid(61))$$, '22023', 'visit price not set', 'НК11: гость без цены не записан');
reset role;
select is((select count(*)::int from session_guests where session_id = pg_temp.uid(81)), 0, 'строки с чужой суммой нет');
insert into club_settings(club_id,key,scope,value) values (pg_temp.uid(2),'visit.fee','','60'),(pg_temp.uid(2),'own_visit.fee','','0');
select pg_temp.login(21);
select lives_ok($$select session_guest_add(pg_temp.uid(81),pg_temp.uid(61))$$, 'НК11: цена задана, гость записан');
reset role;
select is((select amount from session_guests where session_id = pg_temp.uid(81)), 60::numeric, 'НК11: сумма из настройки');
select is(own_visit_fee(pg_temp.uid(2)), 0::numeric, 'НК11: ноль, заданный клубом, остается нулем');
select pg_temp.login(11);
select lives_ok($$select session_guest_add(pg_temp.uid(71),pg_temp.uid(51))$$, 'клуб с лари: запись гостя как раньше');
reset role;
select is((select amount from session_guests where session_id = pg_temp.uid(71)), 15::numeric, 'клуб с лари: 15');
select ok(not has_function_privilege(r, f, 'execute'), r||' закрыта '||f) from unnest(array['anon','authenticated']) r, unnest(array['public.guest_visit_fee(uuid)','public.own_visit_fee(uuid)']) f;

select * from finish();
rollback;
