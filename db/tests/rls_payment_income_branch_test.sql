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

select is(has_function_privilege(r, 'public.payment_income_branch(uuid,text,text,date)', 'execute'), r = 'authenticated', r||' payment_income_branch') from unnest(array['anon','authenticated','service_role']) r;
select pg_temp.login(11);
select is(pg_temp.branch(k, t), 'Север', 'Ф1: '||k||': филиал группы ребенка, а не места проведения') from kinds;
-- Ф2: ребенка перевели в U11 (Юг): прежние обязательства остаются за Севером
reset role; update players set group_id = pg_temp.uid(42) where id = pg_temp.uid(31); select pg_temp.login(11);
select is(pg_temp.branch(k, t), 'Север', 'Ф2: '||k||': после перевода филиал прежний') from kinds;
select is(pg_temp.branch('sub', pg_temp.mon(1)), 'Юг', 'Ф3: оплата вперед без абонемента: нынешняя группа');
select is(pg_temp.branch('sub', pg_temp.mon(0)), null, 'Ф3: текущий месяц без абонемента: не определен');
-- Ф11: платеж за текущий месяц, внесенный прошлым месяцем: оплата вперед, как в отчете владельца
select is(payment_income_branch(pg_temp.uid(31), 'sub', pg_temp.mon(0), pg_temp.mon(-1)::date)->>'branch', 'Юг', 'Ф11: дата платежа раньше оплачиваемого месяца');
select is(payment_income_branch(pg_temp.uid(31), 'sub', pg_temp.mon(0), pg_temp.mon(0)::date)->>'branch', null, 'Ф11: дата платежа в том же месяце');
reset role;
insert into payments(player_id,amount,paid_on,for_month,method) values (pg_temp.uid(31),11,pg_temp.mon(-1)::date,pg_temp.mon(0)::date,'Наличные');
select is((select location from owner_private.income_dims(array[pg_temp.uid(1)], pg_temp.mon(-1)::date, pg_temp.mon(-1)::date) where source = 'subscription' and amount = 11), 'Юг', 'Ф11: отчет владельца согласен');
delete from subscriptions where player_id = pg_temp.uid(31) and month = pg_temp.mon(0)::date;
select pg_temp.login(11);
select is(pg_temp.branch('sub', pg_temp.mon(1), 32), null, 'Ф4: у ребенка без группы не определен');
select is(pg_temp.branch('match', pg_temp.uid(63)::text, 32), null, 'Ф4: чужое обязательство не подставляется');
-- Ф5: то же, что в отчете владельца
reset role;
insert into match_payments(match_id,player_id,amount,paid_on,method) values (pg_temp.uid(63),pg_temp.uid(31),20,current_date,'Наличные');
insert into payments(player_id,amount,paid_on,for_month,method) values (pg_temp.uid(31),100,current_date,pg_temp.mon(-1)::date,'Наличные');
select is((select string_agg(distinct location, ',') from owner_private.income_dims(array[pg_temp.uid(1)], current_date, current_date) where source in ('match','subscription')), 'Север', 'Ф5: отчет владельца относит эти деньги туда же');
-- Ф6: доступ
select pg_temp.login(16);
select is(pg_temp.branch('sub', pg_temp.mon(-1)), 'Север', '[public.payment_income_branch(uuid,text,text,date)] direct');
reset role; select pg_temp.login(15);
select throws_ok($$select payment_income_branch(pg_temp.uid(31),'sub',pg_temp.mon(-1))$$, '42501', 'forbidden', 'Ф6: локальный администратор другого филиала');
reset role; select pg_temp.login(14);
select throws_ok($$select payment_income_branch(pg_temp.uid(31),'sub',pg_temp.mon(-1))$$, '42501', 'forbidden', 'Ф6: родитель');
reset role; select pg_temp.login(21);
select throws_ok($$select payment_income_branch(pg_temp.uid(31),'sub',pg_temp.mon(-1))$$, '42501', 'forbidden', '[public.payment_income_branch(uuid,text,text,date)] cross-club');
reset role; select pg_temp.login(11);
-- Ф8: сама группа U9 переезжает с Севера на Юг. Записанный месяц остается за Севером, новый относится к Югу
reset role; update groups set location = 'Юг' where id = pg_temp.uid(41);
insert into subscriptions(player_id,group_id,month,amount_due) values (pg_temp.uid(31),pg_temp.uid(41),pg_temp.mon(0)::date,70);
select pg_temp.login(11);
select is(pg_temp.branch('sub', pg_temp.mon(-1)), 'Север', 'Ф8: прежний месяц за прежним филиалом');
select is(pg_temp.branch('sub', pg_temp.mon(0)), 'Юг', 'Ф8: новый месяц за новым');
update subscriptions set branch = 'Запад', branch_snap_at = null, amount_due = 90 where player_id = pg_temp.uid(31) and month = pg_temp.mon(-1)::date;
reset role;
select is((select branch||' '||amount_due::int from subscriptions where player_id = pg_temp.uid(31) and month = pg_temp.mon(-1)::date), 'Север 90', '[public.subscriptions] constraint');
select is((select string_agg(distinct location, ',') from owner_private.income_dims(array[pg_temp.uid(1)], current_date, current_date) where source = 'subscription'), 'Север', 'Ф8: отчет владельца: оплата прежнего месяца за Севером');
insert into players(id,club_id,group_id,full_name,status) values (pg_temp.uid(33),pg_temp.uid(1),pg_temp.uid(41),'Второй','active');
insert into subscriptions(player_id,group_id,month,amount_due) values (pg_temp.uid(33),pg_temp.uid(41),pg_temp.mon(-1)::date,50);
insert into users(id,telegram_id,club_id,is_admin,display_name) values (pg_temp.uid(12),489012,pg_temp.uid(1),false,'Владелец А'),(pg_temp.uid(22),489022,pg_temp.uid(2),false,'Владелец Б');
insert into owner_private.grants(user_id,role,club_id,note) values (pg_temp.uid(12),'owner',pg_temp.uid(1),'тест'),(pg_temp.uid(22),'owner',pg_temp.uid(2),'тест');
select pg_temp.login(12);
select is((select jsonb_agg(jsonb_build_array(x->'branch', x->'due_sum') order by x->>'branch') from jsonb_array_elements(owner_income_subscription_groups(pg_temp.mon(-1)::date)->'groups') x),
  '[["Север", 90], ["Юг", 50]]'::jsonb, '[public.owner_income_subscription_groups(date)] direct');
select is((select array_agg(k order by k) from jsonb_object_keys(owner_income_subscription_groups(pg_temp.mon(-1)::date)) k), array['closed_count','count','due_sum','groups','left_sum','month','over_sum','paid_sum'],
  '[public.owner_income_subscription_groups(date)] legacy');
reset role; select pg_temp.login(22);
select is(owner_income_subscription_groups(pg_temp.mon(-1)::date)->'groups', '[]'::jsonb, '[public.owner_income_subscription_groups(date)] cross-club');
reset role; select pg_temp.login(21);
select is((select count(*)::int from subscriptions), 0, '[public.subscriptions] rls');
reset role;
-- Ф9: группу в неоплаченном абонементе сменили при переводе: филиал новой группы
update subscriptions set group_id = pg_temp.uid(43) where player_id = pg_temp.uid(33);
select is((select branch from subscriptions where player_id = pg_temp.uid(33)), 'Запад', 'Ф9: сменили группу, сменился и филиал');
-- Ф10: абонементы до 0489 не заполнены и считаются по филиалу группы, как раньше
alter table subscriptions disable trigger user; update subscriptions set branch = null, branch_snap_at = null where player_id = pg_temp.uid(31) and month = pg_temp.mon(-1)::date; alter table subscriptions enable trigger user;
select pg_temp.login(11);
select is(pg_temp.branch('sub', pg_temp.mon(-1)), 'Юг', 'Ф10: без снимка филиал группы');
reset role;
select is((select string_agg(distinct location, ',') from owner_private.income_dims(array[pg_temp.uid(1)], current_date, current_date) where source = 'subscription'), 'Юг', 'Ф10: и в отчете владельца тоже');
select is(has_function_privilege(r, 'public.subscription_branch_snap()', 'execute'), false, r||' subscription_branch_snap') from unnest(array['anon','authenticated','service_role']) r;
select pg_temp.login(11);
select throws_ok(format('select payment_income_branch(pg_temp.uid(31),%L,%L)', k, t), '22023', null, 'Ф7: неверный вопрос: '||coalesce(k,'пусто')||' '||coalesce(t,'пусто'))
  from (values ('sub','2026-11-02'),('sub','x'),('match','x'),('cash','04890000-0000-0000-0000-000000000063')) v(k,t);
select * from finish();
rollback;
