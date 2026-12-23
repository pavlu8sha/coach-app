-- pgTAP: загрузка игроков из таблицы и её отмена (0426, docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, З1–З14).
-- Права на базе с привилегиями по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04260000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
-- коды ошибок строки, через запятую
create function pg_temp.codes(rows jsonb) returns text language plpgsql as $$
declare r jsonb := public.players_import(gen_random_uuid(), rows, false);
begin
  return coalesce((select string_agg((x ->> 'n')||':'||y.code, ',' order by (x ->> 'n')::int, y.code)
    from jsonb_array_elements(r -> 'rows') x, jsonb_array_elements_text(x -> 'problems') y(code)), '');
end $$;
create temp table res (k text primary key, v jsonb); grant all on res to authenticated;

insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А 426'),(pg_temp.uid(2),'Клуб Б 426');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),426011,pg_temp.uid(1),true,'Админ А'),(pg_temp.uid(12),426012,pg_temp.uid(1),false,'Тренер А'),
  (pg_temp.uid(13),426013,pg_temp.uid(1),false,'Родитель А'),(pg_temp.uid(14),426014,pg_temp.uid(1),false,'Ребенок А'),
  (pg_temp.uid(15),426015,pg_temp.uid(1),true,'Второй админ А'),(pg_temp.uid(21),426021,pg_temp.uid(2),true,'Админ Б');
insert into groups(id,club_id,name) values (pg_temp.uid(31),pg_temp.uid(1),'U10-A'),(pg_temp.uid(32),pg_temp.uid(1),'Вратарская'),(pg_temp.uid(39),pg_temp.uid(2),'U7');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(12),pg_temp.uid(31));
insert into players(id,club_id,group_id,full_name,birth_date,status) values
  (pg_temp.uid(41),pg_temp.uid(1),pg_temp.uid(31),'Королёв Семён','2017-05-01','active'),
  (pg_temp.uid(42),pg_temp.uid(1),null,'Иванов Пётр',null,'inactive'),
  (pg_temp.uid(49),pg_temp.uid(2),pg_temp.uid(39),'Чужой Игрок','2018-01-01','active');
insert into child_links(user_id,player_id) values (pg_temp.uid(14),pg_temp.uid(41));

-- Права
select is(has_function_privilege(r, f, 'execute'), r = 'authenticated', r||' '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.players_import(uuid,jsonb,boolean)','public.players_import_undo(uuid)','public.players_import_list()']) f;
select ok(not has_function_privilege(r, f, 'execute'), r||' закрыта '||f) from unnest(array['anon','authenticated','service_role']) r,
  unnest(array['public.player_name_key(text)','public.players_import_date(text)','public.players_import_used(uuid[])']) f;
select ok((select relrowsecurity from pg_class where oid = 'public.player_imports'::regclass), 'З1: [public.player_imports] rls включена');
select ok(not has_table_privilege(r, 'public.player_imports', p), r||' не имеет '||p||' на player_imports')
  from unnest(array['anon','authenticated','service_role']) r, unnest(array['select','insert','update','delete']) p;

select pg_temp.login(12);
select throws_ok($$select players_import(gen_random_uuid(),'[{"n":1,"name":"Новый Игрок"}]',true)$$,'42501','forbidden','З1: [public.players_import(uuid,jsonb,boolean)] direct тренер');
select throws_ok($$select players_import_undo(gen_random_uuid())$$,'42501','forbidden','З1: [public.players_import_undo(uuid)] direct тренер');
select throws_ok($$select * from players_import_list()$$,'42501','forbidden','З1: [public.players_import_list()] direct тренер');
select pg_temp.login(13);
select throws_ok($$select players_import(gen_random_uuid(),'[{"n":1,"name":"Новый Игрок"}]',true)$$,'42501','forbidden','З1: [public.players_import(uuid,jsonb,boolean)] direct родитель');
select throws_ok($$select players_import_undo(gen_random_uuid())$$,'42501','forbidden','З1: [public.players_import_undo(uuid)] direct родитель');
select throws_ok($$select * from players_import_list()$$,'42501','forbidden','З1: [public.players_import_list()] direct родитель');
select pg_temp.login(14);
select throws_ok($$select players_import(gen_random_uuid(),'[{"n":1,"name":"Новый Игрок"}]',true)$$,'42501','forbidden','З1: [public.players_import(uuid,jsonb,boolean)] direct ребенок');
select throws_ok($$select players_import_undo(gen_random_uuid())$$,'42501','forbidden','З1: [public.players_import_undo(uuid)] direct ребенок');
select throws_ok($$select * from players_import_list()$$,'42501','forbidden','З1: [public.players_import_list()] direct ребенок');
reset role;

select pg_temp.login(11);
-- З3, З4, З8, З10: проверки строк на сервере
select is(pg_temp.codes('[{"n":1,"name":"  "},{"n":2,"name":"12"},{"n":3},{"n":4,"name":"Ок Игрок"}]'),'1:name,2:name,3:name','З3: имя обязательно, без букв не имя');
select is(pg_temp.codes(jsonb_build_array(jsonb_build_object('n',1,'name',repeat('я',101)),jsonb_build_object('n',2,'last',repeat('я',61),'first','А'))),'1:name,2:name','З10: длинное имя');
select is(pg_temp.codes('[{"n":1,"name":"Аа Бб","birth":"2018-02-30"},{"n":2,"name":"Вв Гг","birth":"03/04/2018"},{"n":3,"name":"Дд Ее","birth":"2999-01-01"},{"n":4,"name":"Жж Зз","birth":"1899-01-01"},{"n":5,"name":"Ии Кк","birth":"2018-02-28"}]'),
  '1:birth,2:birth,3:birth,4:birth','З4: дата рождения');
select is(pg_temp.codes(jsonb_build_array(jsonb_build_object('n',1,'name','Аа Бб','joined','2019-12-31'),jsonb_build_object('n',2,'name','Вв Гг','joined',(now() at time zone 'Asia/Tbilisi')::date+367),
  jsonb_build_object('n',3,'name','Дд Ее','joined','2020-01-01'),jsonb_build_object('n',4,'name','Жж Зз','joined',(now() at time zone 'Asia/Tbilisi')::date+366),jsonb_build_object('n',5,'name','Ии Кк','joined','вчера'))),
  '1:joined,2:joined,5:joined','З8: дата вступления в границах player_save');
select is(pg_temp.codes(jsonb_build_array(jsonb_build_object('n',1,'name','Аа Бб','number',0,'group',pg_temp.uid(31)),jsonb_build_object('n',2,'name','Вв Гг','number','100','group',pg_temp.uid(31)),
  jsonb_build_object('n',3,'name','Дд Ее','number','7','group',pg_temp.uid(32)),jsonb_build_object('n',4,'name','Жж Зз','number','7'),jsonb_build_object('n',5,'name','Ии Кк','number',99,'group',pg_temp.uid(31)))),
  '1:number,2:number,3:number_group,4:number_group','З10: номер 1–99 и только у команды');
select is(pg_temp.codes(jsonb_build_array(jsonb_build_object('n',1,'name','Аа Бб','sex','x'),jsonb_build_object('n',2,'name','Вв Гг','position',repeat('я',41)),jsonb_build_object('n',3,'name','Дд Ее','group',pg_temp.uid(39)),
  jsonb_build_object('n',4,'name','Жж Зз','group','U10-A'),jsonb_build_object('n',5,'name','Ии Кк','sex','f','position','Вратарь'))),'1:sex,2:position,3:group,4:group','З5, З10: пол, позиция, [public.players_import(uuid,jsonb,boolean)] cross-club группа');
select throws_ok($$select players_import(null,'[{"n":1,"name":"Аа Бб"}]',true)$$,'22023','invalid request','З9: ключ запроса обязателен');
select throws_ok($$select players_import(gen_random_uuid(),'{}',true)$$,'22023','invalid rows','З10: не массив');
select throws_ok($$select players_import(gen_random_uuid(),'[]',true)$$,'22023','invalid rows','З10: пустой список');
select throws_ok($$select players_import(gen_random_uuid(),'[1]',true)$$,'22023','invalid rows','З10: строка не объект');
select throws_ok($$select players_import(gen_random_uuid(),(select jsonb_agg(jsonb_build_object('n',i,'name','Игрок')) from generate_series(1,501) i),false)$$,'22023','too many rows','З9: не больше 500');

-- З7: повторы
insert into res select 'dup', players_import(gen_random_uuid(), '[
  {"n":1,"name":"семен  КОРОЛЕВ","birth":"2017-05-01"},{"n":2,"name":"Королев Семен","birth":"2016-01-01"},{"n":3,"name":"Петр Иванов","birth":"2015-01-01"},
  {"n":4,"name":"Новый Один","birth":"2018-01-01"},{"n":5,"name":"Один Новый","birth":"2018-01-01"},{"n":6,"name":"Новый Один"},{"n":7,"name":"Чужой Игрок","birth":"2018-01-01"},
  {"n":8,"name":"Королёв Семён","force":true}]', false);
select is((select string_agg((x->>'n')||':'||(x->>'state'),',' order by (x->>'n')::int) from res, jsonb_array_elements(v->'rows') x where k='dup'),
  '1:skip,2:error,3:error,4:add,5:skip,6:error,7:add,8:add','З7: точный повтор пропущен, совпало имя: решает администратор, чужой клуб не виден');
select is((select x->'same'->>'status'||':'||(x->'same'->>'group')||':'||(x->'same'->>'birth') from res, jsonb_array_elements(v->'rows') x where k='dup' and x->>'n'='2'),'active:U10-A:2017-05-01','З7: с кем совпало имя');
select is((select x->'same'->>'row' from res, jsonb_array_elements(v->'rows') x where k='dup' and x->>'n'='6'),'4','З7: повтор внутри файла указывает строку');
select is((select (v->>'add')||':'||(v->>'skip')||':'||(v->>'error') from res where k='dup'),'3:2:3','З6: счетчики просмотра');
reset role;
select is((select count(*)::int from players where club_id = pg_temp.uid(1)),2,'З6: просмотр ничего не пишет');
select is((select count(*)::int from player_imports where club_id = pg_temp.uid(1)),0,'З6: просмотр не записан как загрузка');

-- З9: одна плохая строка отменяет всё
select pg_temp.login(11);
select is((select (r->>'ok')||':'||(r->>'error') from players_import(pg_temp.uid(100),'[{"n":1,"name":"Хорошая Строка"},{"n":2,"name":"Плохая Строка","sex":"x"}]',true) r),'false:1','З9: ошибка вернула просмотр');
reset role;
select is((select count(*)::int from players where club_id = pg_temp.uid(1)),2,'З9: ни одной строки не записано');

-- З9–З13: запись
create temp table before_cnt as select (select count(*) from subscriptions) s,(select count(*) from payments) p,(select count(*) from notifications) n,(select max(id) from audit_log) a;
select pg_temp.login(11);
insert into res select 'one', players_import(pg_temp.uid(101), jsonb_build_array(
  jsonb_build_object('n',2,'last',' Зайцев ','first','Лука','birth','2018-03-04','group',pg_temp.uid(31),'number','7','position','Вратарь','sex','m','joined','2026-09-01'),
  jsonb_build_object('n',3,'name','Мария Анна де Ла Крус','sex','f'),
  jsonb_build_object('n',4,'name','Королев Семен','birth','2017-05-01','group',null),
  jsonb_build_object('n',5,'name','Иванов Петр','force',true)), true);
select is((select (v->>'ok')||':'||(v->>'add')||':'||(v->>'skip')||':'||(v->>'repeated') from res where k='one'),'true:3:1:false','З11: итог загрузки');
reset role;
select results_eq($$select p.full_name,p.birth_date,p.group_id,p.status,p.sex,p.joined_on,p.external_id,p.club_id,pp.first_name,pp.last_name,pp.primary_position,pp.jersey_number,pp.jersey_team
  from players p join player_profiles pp on pp.player_id=p.id where p.club_id=pg_temp.uid(1) and p.id not in (pg_temp.uid(41),pg_temp.uid(42)) order by p.full_name collate "C"$$,
  $$values ('Зайцев Лука'::text,date '2018-03-04',pg_temp.uid(31),'active'::text,'m'::text,date '2026-09-01',null::text,pg_temp.uid(1),'Лука'::text,'Зайцев'::text,'Вратарь'::text,7,'U10'::text),
    ('Иванов Петр',null,null,'active',null,null,null,pg_temp.uid(1),null,null,null,null,null),
    ('Мария Анна де Ла Крус',null,null,'active','f',null,null,pg_temp.uid(1),null,null,null,null,null)$$,'З3: поля игроков; единое имя на части не делится');
select is((select player_added_day(id) from players where full_name='Мария Анна де Ла Крус' and club_id=pg_temp.uid(1)),tbilisi_day(now()),'З8: без даты вступления добавлен сегодня');
select results_eq($$select full_name,birth_date,status,group_id from players where id in (pg_temp.uid(41),pg_temp.uid(42)) order by id$$,
  $$values ('Королёв Семён'::text,date '2017-05-01','active'::text,pg_temp.uid(31)),('Иванов Пётр',null,'inactive',null)$$,'З7: заведенные игроки не изменились');
select ok((select (select count(*) from subscriptions)=s and (select count(*) from payments)=p and (select count(*) from notifications)=n from before_cnt),'З11: абонементов, оплат и сообщений нет');
select is((select count(*)::int from audit_log a, before_cnt b where a.id > coalesce(b.a,0) and a.entity='player_imports' and a.action='players_import' and a.actor_id=pg_temp.uid(11)
  and a.after->>'added'='3' and a.after->>'skipped'='1' and a.after->>'club_id'=pg_temp.uid(1)::text),1,'З13: загрузка в журнале');
select is((select count(*)::int from audit_log a, before_cnt b where a.id > coalesce(b.a,0) and (coalesce(a.before::text,'')||coalesce(a.after::text,'')) ~ 'Зайцев|Лука|Крус|Иванов'),0,'З13: имен детей в журнале нет');

-- З9: повтор запроса
select pg_temp.login(11);
select is((select (r->>'ok')||':'||(r->>'add')||':'||(r->>'repeated')||':'||((r->>'id')=(select v->>'id' from res where k='one'))::text from players_import(pg_temp.uid(101), jsonb_build_array(
  jsonb_build_object('n',2,'last',' Зайцев ','first','Лука','birth','2018-03-04','group',pg_temp.uid(31),'number','7','position','Вратарь','sex','m','joined','2026-09-01'),
  jsonb_build_object('n',3,'name','Мария Анна де Ла Крус','sex','f'),
  jsonb_build_object('n',4,'name','Королев Семен','birth','2017-05-01','group',null),
  jsonb_build_object('n',5,'name','Иванов Петр','force',true)), true) r),'true:3:true:true','З9: повтор вернул прежний итог');
select throws_ok($$select players_import(pg_temp.uid(101),'[{"n":1,"name":"Другой Список"}]',true)$$,'22023','request reused','З9: тот же ключ с другими строками отклонен');
reset role;
select is((select count(*)::int from players where club_id = pg_temp.uid(1)),5,'З9: повтор не создал игроков');

-- [public.players_import_list()] cross-club, [public.players_import_undo(uuid)] cross-club
select pg_temp.login(21);
select is((select count(*)::int from players_import_list()),0,'З1: [public.players_import_list()] cross-club список пуст');
select throws_ok(format('select players_import_undo(%L)',(select v->>'id' from res where k='one')),'P0002','import not found','З1: [public.players_import_undo(uuid)] cross-club отказ');
select is((select (r->>'ok') from players_import(pg_temp.uid(101),'[{"n":1,"name":"Королев Семен","birth":"2017-05-01"}]',true) r),'true','З9: ключ запроса свой у каждого клуба');
select throws_ok($$insert into players(club_id,full_name) values (pg_temp.uid(1),'Прямая Вставка')$$,'42501',null,'З1: прямой INSERT в чужой клуб запрещен');
reset role;
select is((select count(*)::int from players where club_id = pg_temp.uid(2) and full_name='Королев Семен'),1,'З7: игрок клуба А повтором в клубе Б не считается');

-- З12: отмена
select pg_temp.login(15);
select results_eq($$select added,remaining,undone_at is null from players_import_list()$$,$$values (3,3,true)$$,'З12: второй администратор видит загрузку');
reset role;
insert into sessions(id,group_id,starts_at) values (pg_temp.uid(61),pg_temp.uid(31),now());
insert into attendance(session_id,player_id,status) select pg_temp.uid(61),id,'present' from players where full_name='Зайцев Лука' and club_id=pg_temp.uid(1);
select pg_temp.login(11);
select is((select (r->>'ok')||':'||(r->>'used') from players_import_undo((select (v->>'id')::uuid from res where k='one')) r),'false:1','З12: есть отметка, отказ с числом игроков');
reset role;
select is((select count(*)::int from players where club_id = pg_temp.uid(1)),5,'З12: при отказе никто не удален');
delete from attendance where session_id=pg_temp.uid(61);
-- запись без внешнего ключа на игрока тоже мешает отмене
insert into notifications(user_id,kind,text,player_ids) select pg_temp.uid(13),'test','т',array[id] from players where full_name='Зайцев Лука' and club_id=pg_temp.uid(1);
select pg_temp.login(11);
select is((select (r->>'ok')||':'||(r->>'used') from players_import_undo((select (v->>'id')::uuid from res where k='one')) r),'false:1','З12: сообщение родителю об игроке мешает отмене');
reset role;
delete from notifications where user_id=pg_temp.uid(13);
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) select id,pg_temp.uid(13),'1',now() from players where full_name='Мария Анна де Ла Крус' and club_id=pg_temp.uid(1);
select pg_temp.login(11);
select is((select (r->>'ok')||':'||(r->>'used') from players_import_undo((select (v->>'id')::uuid from res where k='one')) r),'false:1','З12: привязанный родитель мешает отмене');
reset role;
delete from player_guardians where user_id=pg_temp.uid(13);
select pg_temp.login(11);
select is((select (r->>'ok')||':'||(r->>'deleted') from players_import_undo((select (v->>'id')::uuid from res where k='one')) r),'true:3','З12: загрузка отменена целиком');
select is((select (r->>'ok')||':'||(r->>'deleted') from players_import_undo((select (v->>'id')::uuid from res where k='one')) r),'true:3','З12: повтор отмены возвращает прежний итог');
select throws_ok($$select players_import(pg_temp.uid(101), jsonb_build_array(
  jsonb_build_object('n',2,'last',' Зайцев ','first','Лука','birth','2018-03-04','group',pg_temp.uid(31),'number','7','position','Вратарь','sex','m','joined','2026-09-01'),
  jsonb_build_object('n',3,'name','Мария Анна де Ла Крус','sex','f'),
  jsonb_build_object('n',4,'name','Королев Семен','birth','2017-05-01','group',null),
  jsonb_build_object('n',5,'name','Иванов Петр','force',true)), true)$$,'22023','import undone','З12: отмененная загрузка не выдается за успешную');
reset role;
select is((select array_agg(id order by id) from players where club_id = pg_temp.uid(1)),array[pg_temp.uid(41),pg_temp.uid(42)],'З12: остались только прежние игроки');
select is((select count(*)::int from audit_log a, before_cnt b where a.id > coalesce(b.a,0) and a.action='players_import_undo' and a.after->>'deleted'='3'),1,'З13: отмена в журнале один раз');

select throws_ok($$insert into player_imports(club_id,request_id,rows_hash,player_ids,skipped) select club_id,request_id,'x','{}',0 from player_imports where request_id=pg_temp.uid(101) limit 1$$,'23505',null,'З9: [public.player_imports] constraint один ключ запроса на клуб');
select pg_temp.login(11);
select throws_ok($$select * from player_imports$$,'42501',null,'З1: [public.player_imports] rls прямое чтение закрыто');
reset role;

-- З12 страж: каждая таблица с игроком либо создается сама при добавлении, либо мешает отмене
select is((select coalesce(string_agg(n.nspname||'.'||c.relname||'.'||a.attname,', ' order by 1),'') from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
  where c.relkind='r' and a.attnum>0 and not a.attisdropped and a.attname in ('player_id','player_ids','player') and n.nspname not in ('pg_catalog','information_schema') and n.nspname !~ '^pg_temp'
    and not exists (select 1 from pg_constraint k where k.contype='f' and k.conrelid=c.oid and k.confrelid='public.players'::regclass and a.attnum=any(k.conkey))
    and c.oid <> 'public.player_imports'::regclass
    and position(n.nspname||'.'||c.relname in (select prosrc from pg_proc where oid='public.players_import_used(uuid[])'::regprocedure))=0),
  '','З12: колонки с игроком без внешнего ключа перечислены в players_import_used');
select * from finish();
rollback;
