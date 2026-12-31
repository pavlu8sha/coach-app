-- 0420 (#905): одновременные оценки, «Все на месте», перевод списком. Условия Д1-Д8 (docs/product/camps/diary-905/rework-v1.2-acceptance.md)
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
select (camp_diary_read(pg_temp.k(20))#>>'{units,0,id}')::uuid as ga, (camp_diary_read(pg_temp.k(20))#>>'{units,1,id}')::uuid as gb \gset

-- Д7: список целиком или ничего
select throws_ok(format($$select pg_temp.w(5,'assign',jsonb_build_object('participants',jsonb_build_array(pg_temp.k(50),pg_temp.k(55)),'unit',%L,'kind','group','day','2025-01-02'))$$,:'ga'),
 'P0001','invalid participant','Д7: чужой клуб в списке отклоняет весь перевод');
select throws_ok(format($$select pg_temp.w(5,'assign',jsonb_build_object('participants',jsonb_build_array(pg_temp.k(50),pg_temp.k(54)),'unit',%L,'kind','group','day','2025-01-02'))$$,:'ga'),
 'P0001','invalid participant','Д7: отменённый участник отклоняет весь перевод');
select throws_ok(format($$select pg_temp.w(5,'assign',jsonb_build_object('participants','[]'::jsonb,'unit',%L,'kind','group','day','2025-01-02'))$$,:'ga'),
 'P0001','invalid participant','Д7: пустой список отклонён');
select is(jsonb_array_length(camp_diary_read(pg_temp.k(20))->'moves'),0,'Д7: после отказов никто не переведён');
select pg_temp.w(5,'assign',jsonb_build_object('participants',jsonb_build_array(pg_temp.k(50),pg_temp.k(51),pg_temp.k(51)),'unit',:'ga','kind','group','day','2025-01-02'));
select pg_temp.w(6,'assign',jsonb_build_object('participants',jsonb_build_array(pg_temp.k(51),pg_temp.k(52)),'unit',:'gb','kind','group','day','2025-01-02'));
select is((select jsonb_object_agg(m->>'participant',m->>'unit') from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'moves') m),
 jsonb_build_object(pg_temp.k(50),:'ga',pg_temp.k(51),:'gb',pg_temp.k(52),:'gb'),'Д7: список переведён');
select is(camp_diary_read(pg_temp.k(20))#>'{history,0,previous,units}',jsonb_build_object(pg_temp.k(51),:'ga',pg_temp.k(52),null),'Д7: прежнее место каждого в истории');

-- Д6: «Все на месте»
select pg_temp.w(7,'departure',jsonb_build_object('participant',pg_temp.k(53),'day','2025-01-02'));
select pg_temp.login(12);
select pg_temp.w(8,'presence',jsonb_build_object('participant',pg_temp.k(51),'day','2025-01-03','present',false));
select pg_temp.w(0,'presence_all',jsonb_build_object('day','2025-01-03','unit',:'gb'));
select is((select jsonb_object_agg(h->>'participant',h->'present') from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'presence') h),
 jsonb_build_object(pg_temp.k(51),false,pg_temp.k(52),true),'Д6: только выбранная группа, «Не был» не изменён');
select pg_temp.w(0,'presence_all','{"day":"2025-01-03"}');
select is((select jsonb_object_agg(h->>'participant',h->'present') from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'presence') h),
 jsonb_build_object(pg_temp.k(50),true,pg_temp.k(51),false,pg_temp.k(52),true),'Д6: уехавший, отменённый и чужой не отмечены');
select throws_ok($$select pg_temp.w(0,'presence_all',jsonb_build_object('day','2025-01-03','unit',pg_temp.k(99)))$$,'P0001','invalid unit','Д6: неизвестная группа');
select throws_ok($$select pg_temp.w(0,'presence_all','{"day":"2025-01-09"}')$$,'P0001','invalid day','Д6: день вне сбора');
select throws_ok($$select pg_temp.w(0,'presence_all')$$,'P0001','invalid day','Д6: день обязателен');
select pg_temp.w(0,'presence_all','{"day":"2025-01-02"}');
select pg_temp.login(10);
select camp_diary_write(pg_temp.k(21),0,gen_random_uuid(),'create','{}');
select throws_ok($$select camp_diary_write(pg_temp.k(21),1,gen_random_uuid(),'presence_all',jsonb_build_object('day',public.tbilisi_day(now())+1))$$,
 'P0001','invalid day','Д6: будущий день закрыт');

-- Д1, Д2: оба тренера прочитали одну ревизию
reset role; select pg_temp.rev() as r0 \gset
set local role authenticated;
select pg_temp.login(12);
select lives_ok(format($$select pg_temp.w(%s,'score',pg_temp.sc(50,5))$$,:r0),'Д1: первый тренер');
select pg_temp.login(13);
select lives_ok(format($$select pg_temp.w(%s,'score',pg_temp.sc(50,3))$$,:r0),'Д1: второй тренер со старой ревизией');
select is((select sum((m->>'value')::int) from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'marks') m),8::bigint,'Д1: записаны обе оценки');
select lives_ok(format($$select pg_temp.w(%s,'presence',jsonb_build_object('participant',pg_temp.k(52),'day','2025-01-02','present',false))$$,:r0),'Д2: присутствие со старой ревизией');
select throws_ok($$select pg_temp.w(100000,'score',pg_temp.sc(50,3))$$,'P0001','diary changed','ревизия из будущего отклонена');
select throws_ok($$select pg_temp.w(null,'score',pg_temp.sc(50,3))$$,'P0001','diary changed','ревизия обязательна');

-- Д3: чужая оценка
select pg_temp.login(10);
select throws_ok(format($$select pg_temp.w(%s,'score',pg_temp.sc(50,1,12))$$,:r0),'P0001','diary changed','Д3: эту оценку изменили после чтения');
reset role; select pg_temp.rev() as r1 \gset
set local role authenticated;
select pg_temp.login(13);
select pg_temp.w(:r1,'score',pg_temp.sc(50,4));
select pg_temp.login(10);
select lives_ok(format($$select pg_temp.w(%s,'score',pg_temp.sc(50,1,12))$$,:r1),'Д3: изменение другой оценки не мешает');
select throws_ok(format($$select pg_temp.w(%s,'score',pg_temp.sc(50,null,12,'why'))$$,:r1),'P0001','diary changed','Д3: повторная правка по старой ревизии');

-- Д4: настройки
select lives_ok(format($$select pg_temp.w(%s,'room','{"name":"101"}')$$,:r1),'Д4: оценки не мешают настройке');
select throws_ok(format($$select pg_temp.w(%s,'room','{"name":"102"}')$$,:r1),'P0001','diary changed','Д4: настройку изменили после чтения');

-- Д5: точная ревизия
select throws_ok(format($$select pg_temp.w(%s,'ready')$$,:r1),'P0001','diary changed','Д5: проверка');
select pg_temp.login(11);
select throws_ok(format($$select pg_temp.w(%s,'publish','{"acknowledge_warnings":true}')$$,:r1),'P0001','diary changed','Д5: публикация');

-- Д8: повтор и права
select pg_temp.login(12);
select is(camp_diary_write(pg_temp.k(20),0,pg_temp.k(90),'presence_all','{"day":"2025-01-04"}'),camp_diary_write(pg_temp.k(20),0,pg_temp.k(90),'presence_all','{"day":"2025-01-04"}'),'Д8: повтор с тем же ключом');
select is((select count(*) from jsonb_array_elements(camp_diary_read(pg_temp.k(20))->'history')),0::bigint,'тренер не видит журнал');
select throws_ok(format($$select pg_temp.w(0,'assign',jsonb_build_object('participants',jsonb_build_array(pg_temp.k(50)),'unit',%L,'kind','group','day','2025-01-02'))$$,:'ga'),'42501','forbidden','Д8: тренер не распределяет');
select throws_ok($$select pg_temp.w(0,'score',pg_temp.sc(50,1,13))$$,'42501','forbidden','Д8: тренер не правит чужую оценку');
select pg_temp.login(14);
select throws_ok($$select pg_temp.w(0,'presence_all','{"day":"2025-01-02"}')$$,'42501','forbidden','Д8: родитель');
select pg_temp.login(17);
select throws_ok($$select pg_temp.w(0,'presence_all','{"day":"2025-01-02"}')$$,'42501','forbidden','Д8: чужой клуб');
reset role; select pg_temp.rev() as r2 \gset
select is((select count(*) from diary.audit where request=pg_temp.k(90)),1::bigint,'Д8: одна запись в журнале');
set local role authenticated;
select pg_temp.login(11);
select pg_temp.w(:r2,'publish','{"acknowledge_warnings":true}');
select pg_temp.login(12);
select throws_ok(format($$select pg_temp.w(%s,'score',pg_temp.sc(50,2))$$,:r2),'P0001','diary locked','Д8: после публикации оценка закрыта');
select throws_ok(format($$select pg_temp.w(%s,'presence_all','{"day":"2025-01-02"}')$$,:r2),'P0001','diary locked','Д8: после публикации присутствие закрыто');
reset role;
select ok(has_function_privilege('authenticated','public.camp_diary_write(uuid,int,uuid,text,jsonb)','execute')
 and not has_function_privilege('anon','public.camp_diary_write(uuid,int,uuid,text,jsonb)','execute')
 and not has_function_privilege('service_role','public.camp_diary_write(uuid,int,uuid,text,jsonb)','execute'),'права функции прежние');
select * from finish();
rollback;
