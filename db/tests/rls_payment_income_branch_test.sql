-- pgTAP: филиал дохода в форме оплаты (0489, #1308, docs/acceptance/payment-income-branch-0489.md). Правила те же, что у owner_private.income_dims.
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04890000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.mon(n int) returns text language sql as $$ select (date_trunc('month', now() at time zone 'Asia/Tbilisi') + make_interval(months => n))::date::text $$;
create function pg_temp.branch(k text, t text, p int default 31) returns text language sql as $$ select payment_income_branch(pg_temp.uid(p), k, t)->>'branch' $$;

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'),(pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values (pg_temp.uid(11),489011,pg_temp.uid(1),true,'Админ А'),(pg_temp.uid(14),489014,pg_temp.uid(1),false,'Родитель А'),
  (pg_temp.uid(15),489015,pg_temp.uid(1),false,'Локальный Север'),(pg_temp.uid(16),489016,pg_temp.uid(1),false,'Локальный Юг'),(pg_temp.uid(21),489021,pg_temp.uid(2),true,'Админ Б');
insert into groups(id,club_id,name,location) values (pg_temp.uid(41),pg_temp.uid(1),'U9','Север'),(pg_temp.uid(42),pg_temp.uid(1),'U11','Юг'),(pg_temp.uid(43),pg_temp.uid(1),'U13','Запад');
insert into players(id,club_id,group_id,full_name,status) values (pg_temp.uid(31),pg_temp.uid(1),pg_temp.uid(41),'Игрок','active'),(pg_temp.uid(32),pg_temp.uid(1),null,'Без группы','active');
insert into location_admins(user_id,location) values (pg_temp.uid(15),'Север'),(pg_temp.uid(16),'Юг');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values (pg_temp.uid(31),pg_temp.uid(14),'t',now());

-- Обязательства появились, пока ребенок был в U9 (Север)
insert into subscriptions(player_id,group_id,month,amount_due) values (pg_temp.uid(31),pg_temp.uid(41),pg_temp.mon(-1)::date,100);
insert into camps(id,club_id,name,location,starts_on,ends_on) values (pg_temp.uid(61),pg_temp.uid(1),'Сбор','Запад',current_date + 10,current_date + 12);
insert into camp_participants(id,camp_id,player_id) values (pg_temp.uid(62),pg_temp.uid(61),pg_temp.uid(31));
insert into matches(id,club_id,played_on,team) values (pg_temp.uid(63),pg_temp.uid(1),current_date,'U9');
insert into match_fees(match_id,player_id,amount) values (pg_temp.uid(63),pg_temp.uid(31),20);
insert into tournaments(id,club_id,kind,team,name,fee) values (pg_temp.uid(64),pg_temp.uid(1),'cup','U9','Кубок',20);
insert into tournament_fees(tournament_id,player_id,amount) values (pg_temp.uid(64),pg_temp.uid(31),20);
insert into individual_sessions(id,club_id,external_id,starts_at) values (pg_temp.uid(65),pg_temp.uid(1),'t489',now() + interval '2 days');
insert into individual_bookings(session_id,player_id) values (pg_temp.uid(65),pg_temp.uid(31));
insert into extra_sessions(id,club_id,starts_on,place,amount) values (pg_temp.uid(66),pg_temp.uid(1),current_date + 2,'Запад',20);
insert into extra_bookings(session_id,player_id) values (pg_temp.uid(66),pg_temp.uid(31));
insert into equipment_orders(id,club_id,player_id) values (pg_temp.uid(67),pg_temp.uid(1),pg_temp.uid(31));
insert into sessions(id,group_id,starts_at,kind) values (pg_temp.uid(68),pg_temp.uid(43),now(),'training');
insert into session_guests(session_id,player_id,amount) values (pg_temp.uid(68),pg_temp.uid(31),15);
insert into own_visits(session_id,player_id,amount) values (pg_temp.uid(68),pg_temp.uid(31),20);
insert into club_events(id,club_id,name,starts_on,place,base_price) values (pg_temp.uid(69),pg_temp.uid(1),'Праздник',current_date + 3,'Запад',10);
insert into club_event_participants(event_id,player_id) values (pg_temp.uid(69),pg_temp.uid(31));
create temp table kinds(k text, t text); grant select on kinds to authenticated;
insert into kinds values ('sub',pg_temp.mon(-1)),('camp',pg_temp.uid(62)::text),('match',pg_temp.uid(63)::text),('event',pg_temp.uid(64)::text),('ind',pg_temp.uid(65)::text),
  ('extra',pg_temp.uid(66)::text),('eq',pg_temp.uid(67)::text),('visit',pg_temp.uid(68)::text),('own_visit',pg_temp.uid(68)::text),('club_event',pg_temp.uid(69)::text);

select is(has_function_privilege(r, 'public.payment_income_branch(uuid,text,text)', 'execute'), r = 'authenticated', r||' payment_income_branch') from unnest(array['anon','authenticated','service_role']) r;
select pg_temp.login(11);
select is(pg_temp.branch(k, t), 'Север', 'Ф1: '||k||': филиал группы ребенка, а не места проведения') from kinds;
-- Ф2: ребенка перевели в U11 (Юг): прежние обязательства остаются за Севером
reset role; update players set group_id = pg_temp.uid(42) where id = pg_temp.uid(31); select pg_temp.login(11);
select is(pg_temp.branch(k, t), 'Север', 'Ф2: '||k||': после перевода филиал прежний') from kinds;
select is(pg_temp.branch('sub', pg_temp.mon(1)), 'Юг', 'Ф3: оплата вперед без абонемента: нынешняя группа');
select is(pg_temp.branch('sub', pg_temp.mon(0)), null, 'Ф3: текущий месяц без абонемента: не определен');
select is(pg_temp.branch('sub', pg_temp.mon(1), 32), null, 'Ф4: у ребенка без группы не определен');
select is(pg_temp.branch('match', pg_temp.uid(63)::text, 32), null, 'Ф4: чужое обязательство не подставляется');
-- Ф5: то же, что в отчете владельца
reset role;
insert into match_payments(match_id,player_id,amount,paid_on,method) values (pg_temp.uid(63),pg_temp.uid(31),20,current_date,'Наличные');
insert into payments(player_id,amount,paid_on,for_month,method) values (pg_temp.uid(31),100,current_date,pg_temp.mon(-1)::date,'Наличные');
select is((select string_agg(distinct location, ',') from owner_private.income_dims(array[pg_temp.uid(1)], current_date, current_date) where source in ('match','subscription')), 'Север', 'Ф5: отчет владельца относит эти деньги туда же');
-- Ф6: доступ
select pg_temp.login(16);
select is(pg_temp.branch('sub', pg_temp.mon(-1)), 'Север', '[public.payment_income_branch(uuid,text,text)] direct');
reset role; select pg_temp.login(15);
select throws_ok($$select payment_income_branch(pg_temp.uid(31),'sub',pg_temp.mon(-1))$$, '42501', 'forbidden', 'Ф6: локальный администратор другого филиала');
reset role; select pg_temp.login(14);
select throws_ok($$select payment_income_branch(pg_temp.uid(31),'sub',pg_temp.mon(-1))$$, '42501', 'forbidden', 'Ф6: родитель');
reset role; select pg_temp.login(21);
select throws_ok($$select payment_income_branch(pg_temp.uid(31),'sub',pg_temp.mon(-1))$$, '42501', 'forbidden', '[public.payment_income_branch(uuid,text,text)] cross-club');
reset role; select pg_temp.login(11);
select throws_ok(format('select payment_income_branch(pg_temp.uid(31),%L,%L)', k, t), '22023', null, 'Ф7: неверный вопрос: '||coalesce(k,'пусто')||' '||coalesce(t,'пусто'))
  from (values ('sub','2026-11-02'),('sub','x'),('match','x'),('cash','04890000-0000-0000-0000-000000000063')) v(k,t);
select * from finish();
rollback;
