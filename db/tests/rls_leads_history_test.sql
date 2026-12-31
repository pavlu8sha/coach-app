-- pgTAP: #793 (0481). Причина отказа, история, повторное открытие, повторная пробная, прием без пробной. Условия: docs/acceptance/leads-793.md
begin;
create extension if not exists pgtap;
select plan(57);
insert into clubs(id,name) values ('79300000-0000-0000-0000-00000000c001','Клуб А'),('79300000-0000-0000-0000-00000000c002','Клуб Б');
insert into groups(id,club_id,name) values
 ('79300000-0000-0000-0000-00000000d001','79300000-0000-0000-0000-00000000c001','U9'),
 ('79300000-0000-0000-0000-00000000d002','79300000-0000-0000-0000-00000000c001','U10'),
 ('79300000-0000-0000-0000-00000000d003','79300000-0000-0000-0000-00000000c002','U9 Б');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 ('79300000-0000-0000-0000-0000000000a1',793001,'Админ А',true,'79300000-0000-0000-0000-00000000c001'),
 ('79300000-0000-0000-0000-0000000000a2',793002,'Админ Б',true,'79300000-0000-0000-0000-00000000c002'),
 ('79300000-0000-0000-0000-0000000000b1',793003,'Мама',false,'79300000-0000-0000-0000-00000000c001'),
 ('79300000-0000-0000-0000-0000000000b2',793004,'Тренер',false,'79300000-0000-0000-0000-00000000c001');
insert into trials(id,club_id,full_name,status,stage,telegram_id,birth_year,consent_at,created_at)
 select ('79300000-0000-0000-0000-00000000e00'||n)::uuid,'79300000-0000-0000-0000-00000000c001',nm,st,sg,tg,2017,now(),now()-interval '10 days'
 from (values (1,'Leo Test','new','initial',793003),(2,'Nika Test','contacted','initial',793003),(3,'Old Declined','declined','initial',793003),
  (4,'Unknown Closed','declined','closed',793003),(5,'Active Kid','contacted','initial',793003),(6,'No Account','contacted','initial',null)) v(n,nm,st,sg,tg);
insert into players(id,club_id,group_id,full_name,birth_date,status,joined_on) values
 ('79300000-0000-0000-0000-00000000f005','79300000-0000-0000-0000-00000000c001','79300000-0000-0000-0000-00000000d002','Active Kid','2017-03-01','active','2026-01-01');
create function pg_temp.act(u text) returns void language plpgsql as $$ begin
 perform set_config('role','authenticated',true);
 perform set_config('request.jwt.claims',json_build_object('sub','79300000-0000-0000-0000-0000000000'||u,'role','authenticated')::text,true);
 perform set_config('request.jwt.claim.sub','79300000-0000-0000-0000-0000000000'||u,true);
end $$;
create function pg_temp.id(n int) returns uuid language sql as $$ select ('79300000-0000-0000-0000-00000000e00'||n)::uuid $$;
create function pg_temp.go(n int, a text, d jsonb default '{}') returns void language plpgsql as $$ begin
 perform public.trial_move(pg_temp.id(n),(select revision from pg_temp.revs where id=pg_temp.id(n)),a,d);
 update pg_temp.revs set revision=revision+1 where id=pg_temp.id(n);
end $$;
create temp table revs as select id,revision from trials where club_id='79300000-0000-0000-0000-00000000c001';
grant select,update on revs to authenticated;
create function pg_temp.slot() returns jsonb language sql as $$ select jsonb_build_object('group','79300000-0000-0000-0000-00000000d001','time',(now() at time zone 'Asia/Tbilisi')+interval '3 hours','instructions','Поле') $$;

-- права
select ok((select relrowsecurity from pg_class where oid='public.trial_events'::regclass)
 and not exists(select from unnest(array['anon','authenticated','service_role']) r cross join unnest(array['select','insert','update','delete']) p where has_table_privilege(r,'public.trial_events',p)),'[public.trial_events] rls');
select throws_ok($$insert into trial_events(trial_id,action,by_family,from_status,to_status) values (pg_temp.id(1),'reject',false,'new','declined')$$,'23514',null,'[public.trial_events] constraint');
select throws_ok($$insert into trial_events(trial_id,action,by_family,from_status,to_status) values (gen_random_uuid(),'contact',false,'new','contacted')$$,'23503',null,'история только у существующей заявки');
select ok(not has_function_privilege('anon','public.trial_history(uuid)','execute') and has_function_privilege('authenticated','public.trial_history(uuid)','execute'),'историю читает только вошедший');
select pg_temp.act('a1');
select throws_ok('select * from trial_events','42501',null,'администратор не читает таблицу напрямую');
select throws_ok($$insert into trial_events(trial_id,action,by_family,from_status,to_status) values (pg_temp.id(1),'contact',false,'new','contacted')$$,'42501',null,'прямая запись истории закрыта');
select throws_ok($$delete from trial_events$$,'42501',null,'прямое удаление истории закрыто');

-- контакт и заметка
select lives_ok($$select lead_set_status(pg_temp.id(1),'contacted','Позвонили')$$,'[public.lead_set_status(uuid,text,text)] direct');
select lives_ok($$select lead_set_status(pg_temp.id(1),'contacted','Заметка 2')$$,'заметка сохраняется отдельно');
select is((select count(*) from trial_history(pg_temp.id(1))),1::bigint,'контакт записан один раз, заметка в историю не попадает');
select is((select row(action,by_family,actor_name,from_status,to_status)::text from trial_history(pg_temp.id(1))),'(contact,f,"Админ А",new,contacted)','кто, что и какие статусы');
select is((select note from trials where id=pg_temp.id(1)),'Заметка 2','[public.lead_set_status(uuid,text,text)] legacy');
select throws_ok($$select lead_set_status(pg_temp.id(1),'declined','')$$,'22023',null,'отказ в обход причины закрыт');

-- отказ
select throws_ok($$select trial_move(pg_temp.id(1),0,'reject')$$,'22023','reason required','[public.trial_move(uuid,integer,text,jsonb)] legacy');
select throws_ok($$select trial_move(pg_temp.id(1),0,'reject','{"reason":"   "}')$$,'22023','reason required','пробелы не причина');
select is((select status||revision from trials where id=pg_temp.id(1)),'contacted0','отклоненный запрос ничего не меняет');
select lives_ok($$select pg_temp.go(1,'reject','{"reason":" Далеко ездить "}')$$,'[public.trial_move(uuid,integer,text,jsonb)] direct');
select is((select reason from trial_history(pg_temp.id(1)) where action='reject'),'Далеко ездить','причина сохранена');
select pg_temp.act('b1');
select ok((select bool_and(to_jsonb(m)::text not like '%Далеко%') from my_trials() m),'семья не видит причину');
select throws_ok($$select * from trial_history(pg_temp.id(1))$$,'42501',null,'родителю история закрыта');
select throws_ok($$select trial_move(pg_temp.id(1),1,'reopen')$$,'42501',null,'родитель не открывает заявку');
select pg_temp.act('b2');
select throws_ok($$select * from trial_history(pg_temp.id(1))$$,'42501',null,'тренеру история закрыта');
reset role;
select is((select count(*) from notifications where text like '%Далеко%'),0::bigint,'причина не уходит в сообщениях');

-- чужой клуб
select pg_temp.act('a2');
select throws_ok($$select * from trial_history(pg_temp.id(1))$$,'42501',null,'[public.trial_history(uuid)] cross-club');
select throws_ok($$select trial_move(pg_temp.id(1),1,'reopen')$$,'42501',null,'[public.trial_move(uuid,integer,text,jsonb)] cross-club');
select throws_ok($$select lead_set_status(pg_temp.id(2),'contacted','x')$$,'22023',null,'[public.lead_set_status(uuid,text,text)] cross-club');

-- повторное открытие
reset role;
create temp table sent as select count(*) n from notifications;
select pg_temp.act('a1');
select throws_ok($$select trial_move(pg_temp.id(1),0,'reopen')$$,'22023','refresh trial','устаревшая карточка не открывает');
select lives_ok($$select pg_temp.go(1,'reopen')$$,'отклоненная клубом заявка открывается');
select is((select stage||'/'||status||'/'||note from trials where id=pg_temp.id(1)),'initial/contacted/Заметка 2','статус «Связались», заметка на месте');
select is((select array_agg(action order by at) from trial_history(pg_temp.id(1))),array['contact','reject','reopen'],'[public.trial_history(uuid)] direct');
reset role;
select is((select count(*) from notifications),(select n from sent),'повторное открытие никому не пишет');
select pg_temp.act('a1');
select throws_ok($$select trial_move(pg_temp.id(1),2,'reopen')$$,'22023','refresh trial','открытую заявку не открывают');
select lives_ok($$select pg_temp.go(3,'reopen')$$,'старый отказ администратора открывается');
select throws_ok($$select pg_temp.go(4,'reopen')$$,'22023','closed by family','неизвестно кем закрытую заявку не открываем');

-- две пробные в одной заявке
select pg_temp.go(1,'invite',pg_temp.slot());
select pg_temp.act('b1'); select pg_temp.go(1,'confirm');
reset role; update trials set starts_at=now()-interval '2 hours' where id=pg_temp.id(1);
select pg_temp.act('a1'); select pg_temp.go(1,'present');
select lives_ok($$select pg_temp.go(1,'invite',pg_temp.slot())$$,'после состоявшейся пробной можно пригласить еще раз');
select pg_temp.act('b1'); select pg_temp.go(1,'confirm');
reset role; update trials set starts_at=now()-interval '1 hours' where id=pg_temp.id(1);
select pg_temp.act('a1'); select pg_temp.go(1,'absent');
select is((select array_agg(action order by at) from trial_history(pg_temp.id(1)) where action in ('present','absent')),array['present','absent'],'результаты обеих пробных в истории');
select ok((select bool_and(starts_at is not null) from trial_history(pg_temp.id(1)) where action in ('invite','present','absent')),'у пробной есть время');
select is((select count(*) from trial_history(pg_temp.id(1)) where by_family),2::bigint,'действия семьи отмечены');
select throws_ok($$select pg_temp.go(1,'accept')$$,'22023','invalid group','прием после пропуска только с выбранной группой');
select pg_temp.act('b1');
select lives_ok($$select pg_temp.go(1,'withdraw')$$,'семья отзывает без причины');
select pg_temp.act('a1');
select throws_ok($$select pg_temp.go(1,'reopen')$$,'22023','closed by family','отозванную семьей клуб не открывает');

-- прием без пробной
select throws_ok($$select pg_temp.go(2,'accept','{"group":"79300000-0000-0000-0000-00000000d003"}')$$,'22023','invalid group','группа другого клуба не подходит');
select throws_ok($$select pg_temp.go(6,'accept','{"group":"79300000-0000-0000-0000-00000000d001"}')$$,'22023','invalid group','без аккаунта и согласия семьи анкету не открыть');
select lives_ok($$select pg_temp.go(2,'accept','{"group":"79300000-0000-0000-0000-00000000d001"}')$$,'прием из «Связались» с группой');
select pg_temp.act('b1');
select pg_temp.go(2,'apply','{"name":"Nika Test","birth":"2017-05-05"}');
select pg_temp.act('a1');
select throws_ok($$select pg_temp.go(2,'enroll',jsonb_build_object('joined',tbilisi_day(now())-30))$$,'22023','invalid joined date','дата вступления не раньше заявки');
select throws_ok($$select pg_temp.go(2,'enroll',jsonb_build_object('joined',tbilisi_day(now())+1))$$,'22023','invalid joined date','и не в будущем');
select lives_ok($$select pg_temp.go(2,'enroll',jsonb_build_object('joined',tbilisi_day(now())))$$,'зачисление без пробной');
select is((select p.group_id from players p join trials t on t.enrolled_player=p.id where t.id=pg_temp.id(2)),'79300000-0000-0000-0000-00000000d001'::uuid,'игрок в выбранной группе');
select throws_ok($$select pg_temp.go(2,'reopen')$$,'22023','refresh trial','зачисленную не открывают');

-- действующий игрок другой группы
select pg_temp.go(5,'accept','{"group":"79300000-0000-0000-0000-00000000d001"}');
select pg_temp.act('b1'); select pg_temp.go(5,'apply','{"name":"Active Kid","birth":"2017-03-01"}');
select pg_temp.act('a1');
select throws_ok($$select pg_temp.go(5,'enroll',jsonb_build_object('joined',tbilisi_day(now())))$$,'22023','check existing player','дубль не создается');
select throws_ok($$select pg_temp.go(5,'enroll','{"player":"79300000-0000-0000-0000-00000000f005"}')$$,'22023','check existing player','без отметки о сверке не связываем');
select lives_ok($$select pg_temp.go(5,'enroll','{"player":"79300000-0000-0000-0000-00000000f005","verified":true}')$$,'заявка связана с действующим игроком');
select is((select group_id from players where id='79300000-0000-0000-0000-00000000f005'),'79300000-0000-0000-0000-00000000d002'::uuid,'группа игрока не изменилась');
select is((select group_name from trial_history(pg_temp.id(5)) where action='enroll'),'U10','в истории группа игрока');

-- вторая открытая заявка на того же ребенка
reset role;
insert into trials(id,club_id,full_name,status,stage,telegram_id,birth_year,consent_at) values
 (pg_temp.id(8),'79300000-0000-0000-0000-00000000c001','Twice Test','declined','initial',793003,2017,now()),
 (pg_temp.id(9),'79300000-0000-0000-0000-00000000c001',' twice test','new','initial',793003,2017,now());
insert into revs values (pg_temp.id(8),0);
select pg_temp.act('a1');
select throws_ok($$select pg_temp.go(8,'reopen')$$,'22023','active trial exists','открытая заявка на того же ребенка уже есть');
reset role;
delete from users where id='79300000-0000-0000-0000-0000000000b1';
select is((select count(*) from trial_events where trial_id=pg_temp.id(1) and by_family),3::bigint,'удаление аккаунта не стирает историю');
delete from trials where id=pg_temp.id(3);
select is((select count(*) from trial_events where trial_id=pg_temp.id(3)),0::bigint,'история удаляется вместе с заявкой');
select * from finish();
rollback;
