-- pgTAP: выгрузка данных клуба (0447, docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, В1–В11).
-- Права на базе с привилегиями по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04470000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create temp table res (k text primary key, v jsonb); grant all on res to authenticated, service_role;
-- раздел целиком: страницы читаются так же, как в Edge Function
create function pg_temp.sec(p text) returns jsonb language plpgsql as $$
declare e uuid := (select (v ->> 'id')::uuid from res where k = 'begin'); acc jsonb := '[]'; r jsonb;
begin
  loop
    r := public.club_export_section(e, p, jsonb_array_length(acc)); acc := acc || (r -> 'rows');
    exit when jsonb_array_length(acc) >= (r ->> 'total')::int or jsonb_array_length(r -> 'rows') = 0;
  end loop;
  return jsonb_build_object('total', r -> 'total', 'rows', acc);
end $$;

select (now() at time zone 'Asia/Tbilisi')::date as today, date_trunc('month', now() at time zone 'Asia/Tbilisi')::date as cur \gset
select (date :'cur' - interval '1 month')::date as prev \gset

set local session_replication_role = replica; -- фикстуры без пользовательских триггеров, как после импорта
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А 440'),(pg_temp.uid(2),'Клуб Б 440');
insert into users(id,telegram_id,telegram_username,club_id,is_admin,display_name) values
  (pg_temp.uid(11),440011,null,pg_temp.uid(1),true,'Владелец А'),(pg_temp.uid(12),440012,null,pg_temp.uid(1),true,'Админ А'),
  (pg_temp.uid(13),440013,null,pg_temp.uid(1),false,'Тренер А'),(pg_temp.uid(14),440014,'mama_a',pg_temp.uid(1),false,'=Мама'),
  (pg_temp.uid(15),440015,'papa_a',pg_temp.uid(1),false,'Отозвал'),(pg_temp.uid(16),440016,'dedushka',pg_temp.uid(1),false,'Отозвал в журнале'),
  (pg_temp.uid(17),440017,null,pg_temp.uid(1),false,'Бывший владелец'),(pg_temp.uid(21),440021,null,pg_temp.uid(2),true,'Владелец Б'),(pg_temp.uid(22),440022,'other_b',pg_temp.uid(2),false,'Родитель Б');
insert into owner_private.grants(user_id,role,club_id,revoked_at,revoked_by) values (pg_temp.uid(11),'owner',pg_temp.uid(1),null,null),
  (pg_temp.uid(17),'owner',pg_temp.uid(1),now()+interval '1 second','тест'),(pg_temp.uid(21),'owner',pg_temp.uid(2),null,null);
insert into groups(id,club_id,name,has_subscription) values (pg_temp.uid(31),pg_temp.uid(1),'U10-A',true),(pg_temp.uid(32),pg_temp.uid(1),'Индивидуальные',false),(pg_temp.uid(39),pg_temp.uid(2),'U7',true);
insert into prices(club_id,group_id,kind,amount,valid_from) values (pg_temp.uid(1),null,'subscription',165,'2026-01-01'),(pg_temp.uid(2),null,'subscription',99,'2026-01-01');
insert into players(id,club_id,group_id,full_name,birth_date,status,joined_on,sex,external_id,created_at) values
  (pg_temp.uid(41),pg_temp.uid(1),pg_temp.uid(31),'Аа Должник','2017-05-01','active','2026-09-01','m',null,'2026-09-01'),
  (pg_temp.uid(42),pg_temp.uid(1),pg_temp.uid(31),'Бб Частично',null,'active','2026-09-01',null,null,'2026-09-01'),
  (pg_temp.uid(43),pg_temp.uid(1),pg_temp.uid(31),'Вв Скидка',null,'active','2026-09-01',null,null,'2026-09-01'),
  (pg_temp.uid(44),pg_temp.uid(1),pg_temp.uid(31),'Гг Списан',null,'active','2026-09-01',null,null,'2026-09-01'),
  (pg_temp.uid(45),pg_temp.uid(1),pg_temp.uid(31),'Дд Ушел',null,'inactive','2026-09-01',null,null,'2026-09-01'),
  (pg_temp.uid(46),pg_temp.uid(1),pg_temp.uid(31),'Ее Новый',null,'active',:'cur',null,null,now()),
  (pg_temp.uid(47),pg_temp.uid(1),pg_temp.uid(32),'Жж Индивидуальный',null,'active','2026-09-01',null,null,'2026-09-01'),
  (pg_temp.uid(48),pg_temp.uid(1),pg_temp.uid(31),'Зз Полностью',null,'active','2026-09-01',null,null,'2026-09-01'),
  (pg_temp.uid(50),pg_temp.uid(1),pg_temp.uid(31),'Ии Пауза',null,'active','2026-09-01',null,null,'2026-09-01'),
  (pg_temp.uid(49),pg_temp.uid(2),pg_temp.uid(39),'Чужой Игрок','2018-01-01','active','2026-09-01',null,null,'2026-09-01');
insert into player_profiles(player_id,first_name,last_name,primary_position,jersey_number,jersey_team,jersey_season_start) values (pg_temp.uid(41),'Должник','Аа','Вратарь',7,'U10','2026-07-01');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at,consent_revoked_at) values
  (pg_temp.uid(41),pg_temp.uid(14),'v1','2026-11-15 22:30+00',null),(pg_temp.uid(41),pg_temp.uid(15),'v1','2026-11-16',now()),
  (pg_temp.uid(41),pg_temp.uid(16),'v1','2026-11-16',null),(pg_temp.uid(49),pg_temp.uid(22),'v1','2026-11-16',null);
insert into parental_consent_events(id,parent_user_id,player_id,consent_type,version_id,event,source) overriding system value
  values (-440,pg_temp.uid(16),pg_temp.uid(41),'data_processing',gen_random_uuid(),'revoked','app');
insert into parental_consents(parent_user_id,player_id,consent_type,status,version_id,last_event_id,revoked_at)
  values (pg_temp.uid(16),pg_temp.uid(41),'data_processing','revoked',gen_random_uuid(),-440,now());
insert into player_status_log(player_id,status,on_date) values (pg_temp.uid(50),'paused','2026-09-01');
insert into subscriptions(player_id,group_id,month,amount_due,discount,written_off,closed_kind)
  select pg_temp.uid(n),pg_temp.uid(31),m::date,165,n=43,n=44,case when n=44 then 'forgiven' end
    from generate_series(41,50) n, unnest(array[date :'prev', date :'cur']) m where n not in (47,49) and not (n=46 and m=date :'cur'); -- у «Ее Новый» строки за этот месяц нет, долг есть
insert into subscriptions(player_id,group_id,month,amount_due) values (pg_temp.uid(41),pg_temp.uid(31),'2026-05-01',150),(pg_temp.uid(49),pg_temp.uid(39),:'cur',99);
insert into payments(id,player_id,amount,paid_on,method,for_month,cancels) values
  (pg_temp.uid(61),pg_temp.uid(42),65,:'cur','Наличные',:'cur',null),(pg_temp.uid(62),pg_temp.uid(48),165,:'prev','Перевод',:'cur',null),
  (pg_temp.uid(63),pg_temp.uid(48),165,:'prev','Перевод',:'prev',null),(pg_temp.uid(64),pg_temp.uid(41),40,:'cur','Наличные',:'cur',null),
  (pg_temp.uid(65),pg_temp.uid(41),-40,:'cur','Наличные',:'cur',pg_temp.uid(64)),(pg_temp.uid(69),pg_temp.uid(49),99,:'cur','Наличные',:'cur',null);
insert into camps(id,club_id,name,starts_on,ends_on) values (pg_temp.uid(71),pg_temp.uid(1),'Зимний сбор',:'cur',:'cur');
insert into camp_payments(camp_id,participant_id,player_id,amount,paid_on,kind,method) values (pg_temp.uid(71),gen_random_uuid(),pg_temp.uid(41),200,:'cur','booking','Наличные');
insert into matches(id,club_id,played_on,team,opponent,goals_for,goals_against,kind,lifecycle_status) values
  (pg_temp.uid(81),pg_temp.uid(1),'2026-10-04','U10','Динамо',3,1,'friendly','legacy'),(pg_temp.uid(82),pg_temp.uid(1),'2026-10-05','U10','Без состава',null,null,'friendly','legacy'),
  (pg_temp.uid(89),pg_temp.uid(2),'2026-10-04','U7','Чужой соперник',1,1,'friendly','legacy');
insert into match_players(match_id,player_id,played,goals,best) values (pg_temp.uid(81),pg_temp.uid(41),true,2,true),(pg_temp.uid(81),pg_temp.uid(42),false,0,false),(pg_temp.uid(89),pg_temp.uid(49),true,1,false);
insert into match_payments(match_id,player_id,amount,paid_on,method) values (pg_temp.uid(81),pg_temp.uid(41),25,:'cur','Наличные'),(pg_temp.uid(81),pg_temp.uid(42),25,'2026-10-04','import');
insert into service_payments(kind,op,ref_id,player_id,amount,paid_on,method) values ('extra','payment',pg_temp.uid(92),pg_temp.uid(41),15,:'cur','Перевод');
insert into sessions(id,group_id,starts_at) values (pg_temp.uid(91),pg_temp.uid(31),'2026-10-01 20:30+00'),(pg_temp.uid(99),pg_temp.uid(39),'2026-10-01 14:00+00');
insert into attendance(session_id,player_id,status) values (pg_temp.uid(91),pg_temp.uid(41),'present'),(pg_temp.uid(91),pg_temp.uid(42),'excused'),(pg_temp.uid(99),pg_temp.uid(49),'present');
insert into extra_sessions(id,club_id,starts_on,starts_time,place,amount) values (pg_temp.uid(92),pg_temp.uid(1),'2026-10-03','12:00','Зал',15);
insert into extra_bookings(session_id,player_id,attended) values (pg_temp.uid(92),pg_temp.uid(41),false),(pg_temp.uid(92),pg_temp.uid(42),null);
set local session_replication_role = origin;

-- Права
select is(has_function_privilege(r, f, 'execute'), r = 'authenticated', r||' '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.club_export_begin()','public.club_export_section(uuid,text,int)']) f;
select is(has_function_privilege(r, f, 'execute'), r = 'service_role', r||' '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.club_export_finish(uuid,boolean)','public.club_export_stale()','public.club_export_removed(uuid[])']) f;
select ok((select relrowsecurity from pg_class where oid = 'public.club_exports'::regclass), 'RLS на club_exports включена');
select ok(not has_table_privilege(r, 'public.club_exports', p), r||' не имеет '||p||' на club_exports')
  from unnest(array['anon','authenticated','service_role']) r, unnest(array['select','insert','update','delete']) p;

select pg_temp.login(12);
select throws_ok($$select club_export_begin()$$,'42501','forbidden','[public.club_export_begin()] direct');
select pg_temp.login(13);
select throws_ok($$select club_export_begin()$$,'42501','forbidden','В1: тренер');
select pg_temp.login(14);
select throws_ok($$select club_export_begin()$$,'42501','forbidden','В1: родитель');
select pg_temp.login(17);
select throws_ok($$select club_export_begin()$$,'42501','forbidden','В1: бывший владелец');

select pg_temp.login(11);
insert into res select 'begin', club_export_begin();
select is((select v - 'id' - 'path' from res where k = 'begin'), '{"club":"Клуб А 440","currency":"GEL"}'::jsonb, 'В5: клуб и валюта для заголовка');
select is((select v ->> 'path' from res where k = 'begin'), (select pg_temp.uid(1)||'/'||(v ->> 'id')||'.xlsx' from res where k = 'begin'), 'В7: путь файла');
insert into res select s, pg_temp.sec(s) from unnest(array['players','parents','subscriptions','payments','attendance','matches']) s;
select ok((select (v ->> 'total')::int = jsonb_array_length(v -> 'rows') from res where k = s), 'В10: раздел '||s||' прочитан полностью')
  from unnest(array['players','parents','subscriptions','payments','attendance','matches']) s;
select ok((select v::text !~ 'Чужой|U7|Родитель Б|other' from res where k = s), 'В1: в разделе '||s||' нет другого клуба')
  from unnest(array['players','parents','subscriptions','payments','attendance','matches']) s;

-- В3
select is((select v -> 'rows' -> 0 from res where k = 'players'), '["Аа","Должник","2017-05-01","U10-A","2026-09-01",7,"Вратарь","m","active","subscription"]'::jsonb, 'В3: строка игрока');
select is((select v -> 'rows' -> 1 ->> 0 from res where k = 'players'), 'Бб Частично', 'В3: без профиля имя целиком');
select ok((select v @> '{"rows":[["Дд Ушел","inactive"]]}' from res where k = 'players'), 'В3: неактивный игрок есть');
-- В4
select is((select v -> 'rows' from res where k = 'parents'), '[["=Мама","mama_a","Аа Должник","2026-11-16"]]'::jsonb, 'В4: отозвавшие согласие не выгружаются, дата согласия по часам клуба');
-- В5
select is((select v -> 'total' from res where k = 'payments'), '8'::jsonb, 'В5: техническая строка import не деньги');
select is((select sum((x ->> 5)::numeric) from res, jsonb_array_elements(v -> 'rows') x where k = 'payments' and x ->> 1 = m),
  (select coalesce(sum((s ->> 'total_sum')::numeric), 0) from jsonb_array_elements(owner_income_month_summary(m::date) -> 'sources') s), 'В5: сумма за '||m||' равна «Поступлениям»')
  from unnest(array[:'cur', :'prev']) m;
select is((select jsonb_agg(x -> 7 order by x ->> 5) from res, jsonb_array_elements(v -> 'rows') x where k = 'payments' and (x ->> 5)::numeric in (40, -40)), '["reversal","cancelled"]'::jsonb, 'В5: отмена и отмененный платеж помечены');
select ok((select v::text like '%"camp", "Зимний сбор"%' and v::text like '%"match", "04.10.2026 Динамо"%' and v::text like '%"extra", "03.10.2026"%' from res where k = 'payments'), 'В5: назначение платежа');
-- В6
select pg_temp.login(11);
select is((select coalesce(jsonb_agg(jsonb_build_array(x ->> 1, (x ->> 6)::numeric) order by x ->> 1), '[]') from res, jsonb_array_elements(v -> 'rows') x where k = 'subscriptions' and x ->> 0 = m and (x ->> 6)::numeric > 0),
  (select coalesce(jsonb_agg(jsonb_build_array(d.full_name, d.debt) order by d.full_name), '[]') from debtors(m::date) d), 'В6: остаток за '||m||' равен «Должникам»')
  from unnest(array[:'cur', :'prev']) m;
select ok((select count(*) >= 2 from debtors(:'cur')), 'В6: сверка не на пустом списке');
select is((select jsonb_object_agg(x ->> 1, x -> 7) from res, jsonb_array_elements(v -> 'rows') x where k = 'subscriptions' and x ->> 0 = :'prev'),
  '{"Аа Должник":null,"Бб Частично":null,"Вв Скидка":"discount","Гг Списан":"forgiven","Дд Ушел":"inactive","Ее Новый":"before_added","Зз Полностью":null,"Ии Пауза":"paused"}'::jsonb, 'В6: причина нулевого остатка');
select ok((select v -> 'rows' -> 0 @> '["2026-05-01",150,"before_start"]' or v -> 'rows' -> 0 @> '["2026-05-01",165,"before_start"]' from res where k = 'subscriptions'), 'В6: месяц до начала учета долгов без остатка');
-- Посещаемость, матчи
select is((select v -> 'rows' from res where k = 'attendance'), '[["2026-10-02","00:30","session","U10-A","Аа Должник","present"],["2026-10-02","00:30","session","U10-A","Бб Частично","excused"],["2026-10-03","12:00","extra","Зал","Аа Должник","absent"]]'::jsonb,
  'посещаемость: дата по часам клуба, неотмеченное занятие не попадает');
select is((select v -> 'rows' from res where k = 'matches'), '[["2026-10-04",null,"U10","Динамо",null,3,1,"legacy","Аа Должник",true,2,true,null],["2026-10-04",null,"U10","Динамо",null,3,1,"legacy","Бб Частично",false,0,false,null],["2026-10-05",null,"U10","Без состава",null,null,null,"legacy",null,null,null,null,null]]'::jsonb,
  'матчи: строка на игрока, матч без состава одной строкой');

select throws_ok($$select club_export_section((select (v ->> 'id')::uuid from res where k='begin'),'salaries',0)$$,'22023','bad section','В11: других разделов нет');
select throws_ok($$select club_export_section((select (v ->> 'id')::uuid from res where k='begin'),'players',-1)$$,'22023','bad paging','неверная страница');
select throws_ok($$select club_export_section(gen_random_uuid(),'players',0)$$,'42501','forbidden','[public.club_export_section(uuid,text,integer)] direct');
select pg_temp.login(21);
select throws_ok($$select club_export_section((select (v ->> 'id')::uuid from res where k='begin'),'players',0)$$,'42501','forbidden','[public.club_export_section(uuid,text,integer)] cross-club');
select is((club_export_begin() ->> 'club'), 'Клуб Б 440', '[public.club_export_begin()] cross-club');

-- В8: журнал и частота
reset role;
select is((select count(*)::int from audit_log where action='club_export' and actor_id=pg_temp.uid(11) and after ->> 'club_id' = pg_temp.uid(1)::text), 1, 'В8: выгрузка записана в журнал');
select pg_temp.login(11);
insert into res select 'second', club_export_begin();
select lives_ok('select club_export_begin()','В8: выгрузка '||n) from generate_series(3,5) n;
select throws_ok($$select club_export_begin()$$,'22023','too many exports','В8: шестая за час отклонена');
reset role;
set local role service_role;
select lives_ok($$select club_export_finish((select id from (select (v ->> 'id')::uuid id from res where k='begin') q), false)$$,'[public.club_export_finish(uuid,boolean)] direct');
select throws_ok($$select club_export_finish('00000000-0000-0000-0000-000000000000', true)$$,'22023','not pending','итог неизвестной выгрузки');
reset role;
select pg_temp.login(11);
select throws_ok($$select club_export_section((select (v ->> 'id')::uuid from res where k='begin'),'players',0)$$,'42501','forbidden','после итога данные этой выгрузки не читаются');
select lives_ok($$select club_export_begin()$$,'В8: сорвавшаяся выгрузка в счет не идет');
reset role;

-- В7: уборка
update club_exports set created_at = now() - interval '11 minutes' where id = (select (v ->> 'id')::uuid from res where k='begin');
set local role service_role;
select is((select array_agg(path) from club_export_stale() where path like pg_temp.uid(1)||'/%'), (select array[v ->> 'path'] from res where k='begin'), '[public.club_export_stale()] direct');
select lives_ok($$select club_export_removed(array[(select (v ->> 'id')::uuid from res where k='begin')])$$,'[public.club_export_removed(uuid[])] direct');
select is((select count(*)::int from club_export_stale() where path like pg_temp.uid(1)||'/%'), 0, 'В7: убранный файл второй раз не ищется');
-- итог и уборка одной выгрузки не трогают выгрузку другого клуба
reset role;
update club_exports set created_at = now() - interval '11 minutes' where club_id = pg_temp.uid(2);
insert into res select 'b', jsonb_build_object('id', id) from club_exports where club_id = pg_temp.uid(2);
set local role service_role;
select club_export_finish((select id from res, jsonb_to_record(v) as j(id uuid) where k='second'), true);
select club_export_removed(array[(select (v ->> 'id')::uuid from res where k='second')]);
select is((select array_agg(path) from club_export_stale() where path like '%'||(select v ->> 'id' from res where k='b')||'%'), (select array[pg_temp.uid(2)||'/'||(v ->> 'id')||'.xlsx'] from res where k='b'), '[public.club_export_stale()] cross-club');
reset role;
select is((select status from club_exports where club_id = pg_temp.uid(2)), 'pending', '[public.club_export_finish(uuid,boolean)] cross-club');
select is((select removed_at from club_exports where club_id = pg_temp.uid(2)), null, '[public.club_export_removed(uuid[])] cross-club');
select throws_ok($$update club_exports set status = 'other'$$,'23514',null,'[public.club_exports] constraint');
select pg_temp.login(11);
select throws_ok($$select * from club_exports$$,'42501',null,'[public.club_exports] rls');
reset role;
select * from finish();
rollback;
