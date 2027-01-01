-- pgTAP: месяц начала долгов по абонементам (0486, #1107, docs/acceptance/club-debt-start-0486.md). Права на базе с привилегиями по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04860000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
-- Месяцы от текущего по часам клуба: тест не зависит от дня запуска
create function pg_temp.mon(n int) returns date language sql as $$ select (date_trunc('month', now() at time zone 'Asia/Tbilisi') + make_interval(months => n))::date $$;

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'),(pg_temp.uid(2),'Клуб Б'),(pg_temp.uid(3),'Без паспорта');
insert into club_profile(club_id,title,bot_username,invite_code) values (pg_temp.uid(1),'Клуб А','bot_a_486','a-486'),(pg_temp.uid(2),'Клуб Б','bot_b_486','b-486');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),486011,pg_temp.uid(1),true,'Админ А'),(pg_temp.uid(14),486014,pg_temp.uid(1),false,'Родитель А'),
  (pg_temp.uid(21),486021,pg_temp.uid(2),true,'Админ Б'),(pg_temp.uid(31),486031,pg_temp.uid(3),true,'Админ без паспорта');
insert into groups(id,club_id,name,has_subscription) values (pg_temp.uid(41),pg_temp.uid(1),'U10',true),(pg_temp.uid(42),pg_temp.uid(2),'U10',true);
insert into players(id,club_id,group_id,full_name,status,external_id) values
  (pg_temp.uid(51),pg_temp.uid(1),pg_temp.uid(41),'Игрок А','active','t486a'),(pg_temp.uid(52),pg_temp.uid(2),pg_temp.uid(42),'Игрок Б','active','t486b');
insert into prices(club_id,group_id,kind,valid_from,amount) select g.club_id, g.id, 'subscription', pg_temp.mon(-6), 100 from groups g where g.id in (pg_temp.uid(41),pg_temp.uid(42));
-- Строки за четыре прошлых месяца и текущий; самый ранний частично оплачен
insert into subscriptions(player_id,group_id,month,amount_due) select p.id, p.group_id, pg_temp.mon(-n), 100 from players p, generate_series(0,4) n where p.id in (pg_temp.uid(51),pg_temp.uid(52));
insert into payments(player_id,amount,paid_on,for_month,method) values (pg_temp.uid(51),30,pg_temp.mon(-4),pg_temp.mon(-4),'Наличные');
insert into club_settings(club_id,key,value) values (pg_temp.uid(1),'parent_debt_enabled','true'),(pg_temp.uid(1),'payments.nextMonthDay','31'),(pg_temp.uid(2),'payments.nextMonthDay','31');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values (pg_temp.uid(51),pg_temp.uid(14),'2026-09-01',now());
-- Общая точка отсчета для обоих клубов
update club_profile set debt_start = pg_temp.mon(-4) where club_id in (pg_temp.uid(1),pg_temp.uid(2));
create temp table pays as select * from payments; create temp table subs as select * from subscriptions; grant select on pays, subs to authenticated;

-- Права
select is(has_function_privilege(r, f, 'execute'), r = 'authenticated', r||' '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.club_debt_start()','public.club_debt_start_preview(uuid,date)','public.club_debt_start_set(uuid,date,date)']) f;
select ok(not has_function_privilege(r, f, 'execute'), r||' закрыта '||f) from unnest(array['anon','authenticated']) r,
  unnest(array['public.debt_start()','public.debt_start_of(uuid)','public.club_debt_start_check(uuid,date)']) f;

-- Д1: без выбора клуба действует сентябрь 2026
select is(debt_start_of(pg_temp.uid(3)), date '2026-09-01', 'Д1: клуб без паспорта считает с сентября 2026');
select is(debt_start(), date '2026-09-01', 'Д1: без пользователя месяц по умолчанию');
select is((select column_default from information_schema.columns where table_name='club_profile' and column_name='debt_start'), '''2026-09-01''::date', 'Д1: новый клуб начинает с того же месяца');
select throws_ok($$update club_profile set debt_start = date '2026-10-02' where club_id = pg_temp.uid(1)$$, '23514', null, '[public.club_profile] constraint');

-- Д2: кто видит и меняет
select pg_temp.login(14);
select is(club_debt_start(), jsonb_build_object('debt_start', pg_temp.mon(-4)), '[public.club_debt_start()] direct');
select throws_ok($$select club_debt_start_set(pg_temp.uid(1),pg_temp.mon(-1),pg_temp.mon(-4))$$, '42501', 'forbidden', 'Д2: родитель не меняет');
select throws_ok($$select club_debt_start_preview(pg_temp.uid(1),pg_temp.mon(-1))$$, '42501', 'forbidden', 'Д2: родитель не видит предпросмотр');
select throws_ok($$update club_profile set debt_start = pg_temp.mon(-1)$$, '42501', null, '[public.club_profile] rls');
select is((select count(*)::int from parent_debts() where debt > 0 and month < pg_temp.mon(0)), 4, '[public.parent_debts()] direct');
select is((select count(*)::int from parent_debts() where player_id <> pg_temp.uid(51)), 0, '[public.parent_debts()] cross-club');
select is((select debt from parent_debts() where month = pg_temp.mon(-4)), 70::numeric, '[public.parent_debts()] legacy');
reset role; select pg_temp.login(31);
select is(club_debt_start(), '{"debt_start":"2026-09-01","can_change":false}'::jsonb, 'Д2: клуб без паспорта менять не может');
select throws_ok($$select club_debt_start_set(pg_temp.uid(3),pg_temp.mon(-1),date '2026-09-01')$$, 'P0002', 'no club profile', 'Д2: без паспорта отказ');
reset role; select pg_temp.login(11);
select is(club_debt_start(), jsonb_build_object('debt_start', pg_temp.mon(-4), 'can_change', true), '[public.club_debt_start()] legacy');
select throws_ok($$select club_debt_start_set(pg_temp.uid(2),pg_temp.mon(-1),pg_temp.mon(-4))$$, '42501', 'forbidden', '[public.club_debt_start_set(uuid,date,date)] cross-club');
select throws_ok($$select club_debt_start_preview(pg_temp.uid(2),pg_temp.mon(-1))$$, '42501', 'forbidden', '[public.club_debt_start_preview(uuid,date)] cross-club');
select throws_ok($$select club_debt_start_set(null,pg_temp.mon(-1),pg_temp.mon(-4))$$, '42501', 'forbidden', 'клуб не указан');

-- Д3: допустимые месяцы
select throws_ok(format('select club_debt_start_set(pg_temp.uid(1),%L,pg_temp.mon(-4))', m), '22023', 'bad month', 'Д3: '||n)
  from (values (null::date,'пустой месяц'),(pg_temp.mon(-1)+1,'не первое число'),(pg_temp.mon(1),'будущий месяц'),(date '2019-12-01','раньше 2020 года')) v(m,n);

-- Д4: предпросмотр совпадает с результатом и ничего не сохраняет
create temp table before_sum as select sum(debt) s from club_dues() where kind='sub'; 
select is((select s from before_sum), 470::numeric, 'до смены: 70 + 4 по 100');
select is(club_debt_start_preview(pg_temp.uid(1),pg_temp.mon(-1)), jsonb_build_object('debt_start',pg_temp.mon(-4),'month',pg_temp.mon(-1),
  'now',jsonb_build_object('debt',470,'players',1),'after',jsonb_build_object('debt',200,'players',1)), '[public.club_debt_start_preview(uuid,date)] direct');
select is((select sum(debt) from club_dues() where kind='sub'), 470::numeric, 'Д4: после предпросмотра долги прежние');
select is(club_debt_start()->>'debt_start', pg_temp.mon(-4)::text, 'Д4: месяц прежний');

-- Д5: смена
select throws_ok($$select club_debt_start_set(pg_temp.uid(1),pg_temp.mon(-1),pg_temp.mon(-2))$$, '55000', 'debt start changed', 'Д5: устаревший предпросмотр');
select lives_ok($$select club_debt_start_set(pg_temp.uid(1),pg_temp.mon(-1),pg_temp.mon(-4))$$, '[public.club_debt_start_set(uuid,date,date)] direct');
select lives_ok($$select club_debt_start_set(pg_temp.uid(1),pg_temp.mon(-1),pg_temp.mon(-4))$$, 'Д5: повтор того же месяца разрешен');
select is((select sum(debt) from club_dues() where kind='sub'), 200::numeric, 'Д5: долги до нового месяца ушли');
select throws_ok($$select * from debtors(pg_temp.mon(-2))$$, 'P0001', 'month out of range', 'Д5: в «Долгах» нет месяцев до начала');
select is((select count(*)::int from debtors(pg_temp.mon(-1)) where debt > 0), 1, 'Д5: новый первый месяц на месте');
select throws_ok($$select create_subscription_month(pg_temp.mon(-2))$$, '22023', 'month out of range', 'Д5: абонементы за прежние месяцы не формируются');
reset role;
select is((select count(*)::int from audit_log where entity='club_profile' and entity_id=pg_temp.uid(1)), 1, 'Д6: в журнале одна запись');
select is((select before||after from audit_log where entity='club_profile' and entity_id=pg_temp.uid(1)), jsonb_build_object('debt_start',pg_temp.mon(-1)), 'Д6: журнал хранит новый месяц');
select is((select count(*)::int from (select * from payments except select * from pays) x) + (select count(*)::int from (select * from pays except select * from payments) x), 0, 'Д7: платежи не изменились');
select is((select count(*)::int from (select * from subscriptions except select * from subs) x) + (select count(*)::int from (select * from subs except select * from subscriptions) x), 0, 'Д7: строки абонементов не изменились');
select pg_temp.login(14);
select is((select min(month) from parent_debts()), pg_temp.mon(-1), 'Д5: родитель видит долги с нового месяца');
reset role;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values (pg_temp.uid(52),pg_temp.uid(14),'2026-09-01',now());
insert into club_settings(club_id,key,value) values (pg_temp.uid(2),'parent_debt_enabled','true');
select pg_temp.login(14);
select is((select jsonb_object_agg(player_id, m) from (select player_id, min(month) m from parent_debts() group by 1) x),
  jsonb_build_object(pg_temp.uid(51), pg_temp.mon(-1), pg_temp.uid(52), pg_temp.mon(-4)), 'Д8: семья в двух клубах видит долги каждого клуба с его месяца');
reset role; select pg_temp.login(21);
select is((select sum(debt) from club_dues() where kind='sub'), 500::numeric, 'Д8: у другого клуба долги прежние');
select is(club_debt_start()->>'debt_start', pg_temp.mon(-4)::text, '[public.club_debt_start()] cross-club');

-- Д9: месяц можно вернуть, долги возвращаются
reset role; select pg_temp.login(11);
select is(club_debt_start_preview(pg_temp.uid(1),pg_temp.mon(-4))->'after', jsonb_build_object('debt',470,'players',1), 'Д9: предпросмотр более раннего месяца');
select lives_ok($$select club_debt_start_set(pg_temp.uid(1),pg_temp.mon(-4),pg_temp.mon(-1))$$, 'Д9: вернуть прежний месяц');
select is((select sum(debt) from club_dues() where kind='sub'), 470::numeric, 'Д9: долги вернулись');

-- Д10: автоформирование смотрит на месяц каждого клуба
reset role;
update club_profile set debt_start = pg_temp.mon(0) where club_id = pg_temp.uid(1);
delete from subscriptions where player_id in (pg_temp.uid(51),pg_temp.uid(52)) and month = pg_temp.mon(-1);
update players set created_at = now() - interval '1 year' where id in (pg_temp.uid(51),pg_temp.uid(52));
select lives_ok($$select subscription_month_auto(pg_temp.mon(-1))$$, 'Д10: автоформирование без пользователя');
select is((select string_agg(player_id::text, ',') from subscriptions where player_id in (pg_temp.uid(51),pg_temp.uid(52)) and month = pg_temp.mon(-1)), pg_temp.uid(52)::text, 'Д10: строка только там, где месяц уже считается');
select * from finish();
rollback;
