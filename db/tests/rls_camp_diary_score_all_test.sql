-- 0428 (#905): «Остальным 4» одним запросом. Условия Б1-Б7 (docs/product/camps/diary-905/quick-v1.3-acceptance.md)
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('90520000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.login(i int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub',pg_temp.k(i)::text,true); end $$;
insert into clubs(id,name) values(pg_temp.k(1),'Test'),(pg_temp.k(2),'Other');
insert into users(id,telegram_id,club_id,is_admin,display_name)
select pg_temp.k(i),9052000+i,pg_temp.k(case when i=17 then 2 else 1 end),i in(10,17),'User '||i from generate_series(10,17)i;
insert into owner_private.grants(user_id,role,club_id) values(pg_temp.k(11),'owner',pg_temp.k(1));
insert into trainers(id,user_id,club_id,display_name) select pg_temp.k(i+20),pg_temp.k(i),pg_temp.k(1),'Coach '||i from generate_series(12,13)i;
insert into camps(id,club_id,name,starts_on,ends_on) values(pg_temp.k(20),pg_temp.k(1),'Camp','2025-01-02','2025-01-04');
insert into camps(id,club_id,name,starts_on,ends_on) values(pg_temp.k(21),pg_temp.k(1),'Next camp',tbilisi_day(now())-1,tbilisi_day(now())+3);
insert into players(id,club_id,full_name) select pg_temp.k(i),pg_temp.k(1),'Child '||i from generate_series(40,44)i;
insert into players(id,club_id,full_name) values(pg_temp.k(45),pg_temp.k(2),'Foreign child');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(pg_temp.k(40),pg_temp.k(14),'lawyer-2026-11-v1',now());
insert into camp_participants(id,camp_id,player_id) select pg_temp.k(i+10),pg_temp.k(20),pg_temp.k(i) from generate_series(40,45)i;
insert into camp_participants(id,camp_id,player_id) values(pg_temp.k(60),pg_temp.k(21),pg_temp.k(40));
update camp_participants set status='cancelled' where id=pg_temp.k(54);

create function pg_temp.rev() returns int language sql as $$ select revision from diary.books where camp=pg_temp.k(20) $$;
alter function pg_temp.rev() security definer;
create function pg_temp.w(expected int, op text, body jsonb default '{}') returns int language sql as $$
 select camp_diary_write(pg_temp.k(20),expected,gen_random_uuid(),op,body) $$;
create function pg_temp.sc(p int, v int, author int default null, why text default null) returns jsonb language sql as $$
 select jsonb_strip_nulls(jsonb_build_object('subject',pg_temp.k(p),'nomination',current_setting('t.nom'),'day','2025-01-02',
   'author',pg_temp.k(author),'reason',why))||jsonb_build_object('value',v) $$;
set local role authenticated;
select pg_temp.login(10);
select pg_temp.w(0,'create');
select pg_temp.w(1,'staff',jsonb_build_object('id',pg_temp.k(32),'enabled',true));
select pg_temp.w(2,'staff',jsonb_build_object('id',pg_temp.k(33),'enabled',true));
select pg_temp.w(3,'group','{"name":"A"}');
select pg_temp.w(4,'group','{"name":"B"}');
select set_config('t.nom',camp_diary_read(pg_temp.k(20))#>>'{categories,0,id}',true);
create function pg_temp.fill(body jsonb default '{}', expected int default 0) returns int language sql as $$
 select pg_temp.w(expected,'score_all','{"day":"2025-01-02","value":4}'::jsonb||body) $$;
create function pg_temp.got(author int) returns jsonb language sql as $$
 select coalesce(jsonb_object_agg(s,n),'{}') from (select right(m->>'subject',2) s,string_agg(m->>'value','' order by m->>'value') n
   from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'marks') m where m->>'author'=pg_temp.k(author)::text group by 1) x $$;

-- 50-52 обычные дети, 53 уехал, 54 отменен, 55 чужой клуб
select pg_temp.w(5,'departure',jsonb_build_object('participant',pg_temp.k(53),'day','2025-01-02'));
select throws_ok($$select pg_temp.fill()$$,'P0001','unit required','Б5: в дневнике есть группы, группа обязательна');
select (camp_diary_read(pg_temp.k(20))#>>'{units,0,id}')::uuid as ga, (camp_diary_read(pg_temp.k(20))#>>'{units,1,id}')::uuid as gb \gset
select pg_temp.w(6,'assign',jsonb_build_object('participants',jsonb_build_array(pg_temp.k(50),pg_temp.k(51),pg_temp.k(53)),'unit',:'ga','kind','group','day','2025-01-02'));
select pg_temp.w(7,'assign',jsonb_build_object('participants',jsonb_build_array(pg_temp.k(52)),'unit',:'gb','kind','group','day','2025-01-02'));
select pg_temp.w(8,'category',jsonb_build_object('name','Групповая Б','winner',false,'room',false,'unit',:'gb'));
select pg_temp.w(9,'category',jsonb_build_object('nomination',camp_diary_read(pg_temp.k(20))#>>'{categories,1,id}','enabled',false));

select pg_temp.login(13);
select pg_temp.w(0,'presence',jsonb_build_object('participant',pg_temp.k(50),'day','2025-01-02','present',true));
select pg_temp.w(0,'score',pg_temp.sc(50,2));
select pg_temp.login(12);
select pg_temp.w(0,'score',pg_temp.sc(50,5));
select pg_temp.w(0,'presence',jsonb_build_object('participant',pg_temp.k(51),'day','2025-01-02','present',false));
select lives_ok(format($$select pg_temp.fill(jsonb_build_object('unit',%L))$$,:'ga'),'Б7: старая ревизия не мешает');
select is(pg_temp.got(12),'{"50":"4445","53":"4444"}'::jsonb,'Б1-Б3: своя 5 цела, остальное 4 по четырем включенным номинациям; «Не был» и чужая группа без оценок');
select is(pg_temp.got(13),'{"50":"2"}'::jsonb,'Б4: оценка другого тренера не тронута');
select is((select jsonb_object_agg(right(h->>'participant',2),h->'present') from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'presence') h),
 '{"50":true,"51":false,"53":true}'::jsonb,'Б2: неотмеченные присутствуют, «Не был» не изменен, другая группа не тронута');
select is((select count(*) from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'marks') m
  join jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'categories') c on c->>'id'=m->>'nomination'
  where (c->>'winner')::boolean or (c->>'room')::boolean or not (c->>'enabled')::boolean),0::bigint,'Б3: победители, комнаты и отключенная номинация не затронуты');
select pg_temp.fill(jsonb_build_object('unit',:'ga','value',1));
select is(pg_temp.got(12),'{"50":"4445","53":"4444"}'::jsonb,'Б1: повторное нажатие ничего не меняет');
select pg_temp.fill(jsonb_build_object('unit',:'gb'));
select is(pg_temp.got(12)->'52','"44444"'::jsonb,'Б3: групповая номинация поставлена своей группе');
select pg_temp.w(0,'score',pg_temp.sc(50,null,null,'ошибка'));
select pg_temp.fill(jsonb_build_object('unit',:'ga','value',3));
select is(pg_temp.got(12)->'50','"3444"'::jsonb,'Б1: отмененная своя оценка снова считается пустой');

select pg_temp.fill(jsonb_build_object('unit',:'ga','day','2025-01-04'));
select ok(not exists(select from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'marks') m where right(m->>'subject',2)='53' and m->>'day'='2025-01-04'),'Б4: после отъезда оценки нет');
select ok(not exists(select from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'marks') m where right(m->>'subject',2) in ('54','55')),'Б4: отмененный и чужой без оценок');

-- Б5: проверка данных
select throws_ok(format($$select pg_temp.fill(jsonb_build_object('unit',%L,'value',0))$$,:'ga'),'P0001','invalid score','Б5: 0');
select throws_ok(format($$select pg_temp.fill(jsonb_build_object('unit',%L,'value',6))$$,:'ga'),'P0001','invalid score','Б5: 6');
select throws_ok(format($$select pg_temp.fill(jsonb_build_object('unit',%L,'value',null))$$,:'ga'),'P0001','invalid score','Б5: пустая оценка');
select throws_ok($$select pg_temp.fill(jsonb_build_object('unit',pg_temp.k(99)))$$,'P0001','invalid unit','Б5: неизвестная группа');
select throws_ok(format($$select pg_temp.fill(jsonb_build_object('unit',%L,'day','2025-01-09'))$$,:'ga'),'P0001','invalid day','Б5: день вне сбора');
select throws_ok(format($$select pg_temp.fill(jsonb_build_object('unit',%L,'day',null))$$,:'ga'),'P0001','invalid day','Б5: день обязателен');
select pg_temp.login(10);
select camp_diary_write(pg_temp.k(21),0,gen_random_uuid(),'create','{}');
select throws_ok($$select camp_diary_write(pg_temp.k(21),1,gen_random_uuid(),'score_all',jsonb_build_object('day',public.tbilisi_day(now())+1,'value',4))$$,
 'P0001','invalid day','Б5: будущий день закрыт');
select lives_ok($$select camp_diary_write(pg_temp.k(21),1,gen_random_uuid(),'score_all',jsonb_build_object('day',public.tbilisi_day(now()),'value',4))$$,'Б5, Б6: без групп администратор ставит всему сбору');
select is(jsonb_array_length(camp_diary_read(pg_temp.k(21))->'marks'),5,'Б5: один ребенок, пять номинаций');

-- Б6, Б7: права, повтор, соседние записи
reset role; select pg_temp.rev() as r1 \gset
set local role authenticated;
select pg_temp.login(12);
select is(camp_diary_write(pg_temp.k(20),0,pg_temp.k(90),'score_all',jsonb_build_object('day','2025-01-03','value',4,'unit',:'ga')),
 camp_diary_write(pg_temp.k(20),0,pg_temp.k(90),'score_all',jsonb_build_object('day','2025-01-03','value',4,'unit',:'ga')),'Б6: повтор с тем же ключом');
select pg_temp.login(10);
select lives_ok(format($$select pg_temp.w(%s,'room','{"name":"101"}')$$,:'r1'),'Б7: оценки группе не мешают настройке');
select pg_temp.login(14);
select throws_ok(format($$select pg_temp.fill(jsonb_build_object('unit',%L))$$,:'ga'),'42501','forbidden','Б6: родитель');
select pg_temp.login(17);
select throws_ok(format($$select pg_temp.fill(jsonb_build_object('unit',%L))$$,:'ga'),'42501','forbidden','Б6: чужой клуб');
reset role; select pg_temp.rev() as r2 \gset
select is((select count(*) from diary.audit where request=pg_temp.k(90)),1::bigint,'Б6: одна запись в журнале');
set local role authenticated;
select pg_temp.login(11);
select pg_temp.w(:r2,'publish','{"acknowledge_warnings":true}');
select pg_temp.login(12);
select throws_ok(format($$select pg_temp.fill(jsonb_build_object('unit',%L),%s)$$,:'ga',:'r2'),'P0001','diary locked','Б6: после публикации закрыто');
select throws_ok($$insert into diary.marks values(pg_temp.k(20),pg_temp.k(1),pg_temp.k(1),'2025-01-02',pg_temp.k(12),4)$$,'42501',null,'прямая запись в таблицу запрещена');
reset role;
select ok(has_function_privilege('authenticated','public.camp_diary_write(uuid,int,uuid,text,jsonb)','execute')
 and not has_function_privilege('anon','public.camp_diary_write(uuid,int,uuid,text,jsonb)','execute')
 and not has_function_privilege('service_role','public.camp_diary_write(uuid,int,uuid,text,jsonb)','execute'),'права функции прежние');
select * from finish();
rollback;
