-- #698: synthetic, granted parent and independent family; no production state.
begin;
create extension if not exists pgtap;
select plan(33);
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000b1', 9301, 'Родитель', false),
  ('00000000-0000-0000-0000-0000000000b2', 9302, 'Чужой', false);
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', 'Боря', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'v', now()),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'v', now());


set local session_replication_role = replica;
insert into payments (player_id,amount,paid_on,for_month,method,recorded_at) values
('00000000-0000-0000-0000-00000000d001',50,'2026-11-27','2026-12-01','Перевод','2026-12-05'),
('00000000-0000-0000-0000-00000000d001',25,'2026-12-06','2026-12-01',null,null),
('00000000-0000-0000-0000-00000000d002',999,'2026-12-06','2026-12-01','Наличные',null);
insert into club_events (id,club_id,name,starts_on,base_price,status) values
('00000000-0000-0000-0000-0000000009a1','00000000-0000-0000-0000-00000000c001','Экскурсия','2026-12-20',100,'cancelled');
insert into club_event_participants (event_id,player_id,status) values
('00000000-0000-0000-0000-0000000009a1','00000000-0000-0000-0000-00000000d001','cancelled');
insert into service_payments (kind,ref_id,player_id,amount,paid_on,method,op) values
('event','00000000-0000-0000-0000-0000000009a1','00000000-0000-0000-0000-00000000d001',40,'2026-12-03','Наличные','payment'),
('equipment',gen_random_uuid(),'00000000-0000-0000-0000-00000000d001',60,'2026-12-03',null,'opening_balance'),
('equipment',gen_random_uuid(),'00000000-0000-0000-0000-00000000d001',-8,'2026-12-08','Перевод','refund'),
('extra',gen_random_uuid(),'00000000-0000-0000-0000-00000000d001',21,'2026-12-02','Наличные','payment'),
('individual',gen_random_uuid(),'00000000-0000-0000-0000-00000000d001',22,'2026-12-02','Наличные','payment');
insert into match_payments (id,match_id,player_id,amount,paid_on,method,cancels) values
('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-00000000d001',35,'2026-12-05','import',null),
('00000000-0000-0000-0000-000000000102','00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-00000000d001',-35,'2026-12-05',null,'00000000-0000-0000-0000-000000000101'),
('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000105','00000000-0000-0000-0000-00000000d001',12,'2026-12-05','Наличные',null),
('00000000-0000-0000-0000-000000000106','00000000-0000-0000-0000-000000000105','00000000-0000-0000-0000-00000000d001',-12,'2026-12-05',null,'00000000-0000-0000-0000-000000000103');
insert into tournament_payments (id,tournament_id,player_id,amount,paid_on,method,cancels) values
('00000000-0000-0000-0000-000000000201','00000000-0000-0000-0000-000000000204','00000000-0000-0000-0000-00000000d001',36,'2026-12-05','import',null),
('00000000-0000-0000-0000-000000000202','00000000-0000-0000-0000-000000000204','00000000-0000-0000-0000-00000000d001',-36,'2026-12-05',null,'00000000-0000-0000-0000-000000000201'),
('00000000-0000-0000-0000-000000000203','00000000-0000-0000-0000-000000000205','00000000-0000-0000-0000-00000000d001',13,'2026-12-05','Наличные',null),
('00000000-0000-0000-0000-000000000206','00000000-0000-0000-0000-000000000205','00000000-0000-0000-0000-00000000d001',-13,'2026-12-05',null,'00000000-0000-0000-0000-000000000203');
insert into camp_payments (camp_id,participant_id,player_id,amount,paid_on,kind,method) values
(gen_random_uuid(),gen_random_uuid(),'00000000-0000-0000-0000-00000000d001',14,'2026-12-05','payment','Наличные');
-- All values are synthetic; the native journal shape/timestamps match 0077 and 0145.
insert into payments (player_id, amount, paid_on, method, legacy_ref) values
('00000000-0000-0000-0000-00000000d001', 51,'2026-12-01',null,'PAY_ID 2026-12 synthetic'),
('00000000-0000-0000-0000-00000000d001', 52,'2026-11-27','Наличные','PAY_ID 2026-12 repaired');
insert into camp_payments (camp_id,participant_id,player_id,amount,paid_on,kind,method,legacy_ref) values
(gen_random_uuid(),gen_random_uuid(),'00000000-0000-0000-0000-00000000d001',53,'2026-12-02','payment','Наличные','CAMP_PAY synthetic');
insert into service_payments (id,kind,ref_id,player_id,amount,paid_on,method,op,cancels,recorded_by,recorded_at) values
('00000000-0000-0000-0000-000000000900','individual','00000000-0000-0000-0000-000000000901','00000000-0000-0000-0000-00000000d001',55,'2026-12-01','Наличные','payment',null,'00000000-0000-0000-0000-0000000000b1','2026-12-01 10:00Z'),
(gen_random_uuid(),'individual','00000000-0000-0000-0000-000000000901','00000000-0000-0000-0000-00000000d001',-55,'2026-12-04','Наличные','reversal','00000000-0000-0000-0000-000000000900','00000000-0000-0000-0000-0000000000b1','2026-12-04 10:00Z'),
(gen_random_uuid(),'extra','00000000-0000-0000-0000-000000000902','00000000-0000-0000-0000-00000000d001',55,'2026-12-04','Наличные','payment',null,'00000000-0000-0000-0000-0000000000b1','2026-12-04 10:00Z'),
(gen_random_uuid(),'extra','00000000-0000-0000-0000-000000000903','00000000-0000-0000-0000-00000000d001',56,'2026-12-04','Наличные','payment',null,'00000000-0000-0000-0000-0000000000b1','2026-12-04 10:00Z'),
(gen_random_uuid(),'equipment','00000000-0000-0000-0000-000000000904','00000000-0000-0000-0000-00000000d001',-57,'2026-12-04','Перевод','refund',null,'00000000-0000-0000-0000-0000000000b1','2026-12-04 10:00Z');
insert into booking_cancellations (club_id,kind,session_id,player_id,starts_at,amount,status,decided_at,decided_by,target_kind,target_session_id) values
('00000000-0000-0000-0000-00000000c001','individual','00000000-0000-0000-0000-000000000901','00000000-0000-0000-0000-00000000d001','2026-12-04 12:00',55,'transferred','2026-12-04 10:00Z','00000000-0000-0000-0000-0000000000b1','extra','00000000-0000-0000-0000-000000000902'),
('00000000-0000-0000-0000-00000000c001','extra','00000000-0000-0000-0000-000000000903','00000000-0000-0000-0000-00000000d001','2026-12-04 12:00',56,'kept','2026-12-04 10:00Z','00000000-0000-0000-0000-0000000000b1',null,null);
set local session_replication_role = origin;
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;


create or replace function pg_temp.history(kid uuid, off integer, lim integer)
returns table (kind text, purpose text, subscription_month date, paid_on date, amount numeric, method text)
language sql as $$
 select * from jsonb_to_recordset(
   public.parent_payment_history(kid, off, lim,
     case when off > 0 then public.parent_payment_history(kid,0,1)->>'snapshot' end)->'rows')
   as r(kind text,purpose text,subscription_month date,paid_on date,amount numeric,method text)
$$;
select as_user('00000000-0000-0000-0000-0000000000b1');
create temp table hist on commit drop as select * from pg_temp.history('00000000-0000-0000-0000-00000000d001',0,50);
select is((select count(*)::int from hist where kind <> 'opening_balance'),17,'Все отдельные проведенные строки из пяти журналов');
select is((select array_agg(amount order by amount) from hist where kind='subscription' and amount in (25,50)),array[25,50]::numeric[],'Две частичные оплаты не объединены');
select is((select subscription_month from hist where amount=50),'2026-12-01'::date,'Назначение: декабрьский абонемент');
select is((select paid_on from hist where amount=50),'2026-11-27'::date,'Показывается фактическая дата, не время внесения');
select is((select method from hist where amount=50),'Перевод','Показывается сохраненный способ');
select ok((select method is null from hist where amount=25),'Неизвестный способ не угадывается');
select is((select purpose from hist where kind='event'),'Экскурсия','Оплата отмененного мероприятия и участия остается');
select is((select count(*)::int from hist where amount in (35,999)),0,'Импорт и чужой платеж исключены');
select is((select count(*)::int from hist where kind='opening_balance'),1,'#1364: входящий остаток экипировки показан одной отдельной записью');
select ok((select amount=60 and paid_on is null and method is null from hist where kind='opening_balance'),'#1364: у входящего остатка нет условной даты и способа');
select is((select count(*)::int from hist where kind='equipment' and amount=60),0,'#1364: входящий остаток не выдается за оплату экипировки');
select is_empty($$select amount from hist where kind='match' and amount in (35,-35)$$,'Матч: техническая отметка и ее сторно не считаются оплатой');
select is_empty($$select amount from hist where kind='tournament' and amount in (36,-36)$$,'Турнир: техническая отметка и ее сторно не считаются оплатой');
select is((select array_agg(amount order by amount) from hist where kind='match'),array[-12,12]::numeric[],'Матч: проведенная оплата и ее сторно сохранены');
select is((select array_agg(amount order by amount) from hist where kind='tournament'),array[-13,13]::numeric[],'Турнир: проведенная оплата и ее сторно сохранены');
select is((select amount from hist where kind='equipment' and amount=-8),-8::numeric,'Фактический возврат показан один раз');
select ok(not exists (select 1 from hist h where to_jsonb(h) ? 'comment' or to_jsonb(h) ? 'recorded_at'),'Только разрешенные поля');
select is((select count(*)::int from pg_temp.history('00000000-0000-0000-0000-00000000d001',17,2)),1,'Постраничный просмотр');
select is((select count(*)::int from pg_temp.history('00000000-0000-0000-0000-00000000d001',0,3)),3,'Сервер ограничивает выборку');
reset role;
set local session_replication_role = replica;
insert into service_payments (kind,ref_id,player_id,amount,paid_on,method,op,recorded_by,recorded_at) values
('extra','00000000-0000-0000-0000-000000000902','00000000-0000-0000-0000-00000000d001',59,'2026-12-04','Наличные','payment','00000000-0000-0000-0000-0000000000b1','2026-12-04 10:00Z');
set local session_replication_role = origin;
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from pg_temp.history('00000000-0000-0000-0000-00000000d001',0,50)
           where kind='unverified_service' and method is null and paid_on is null),3,'При неоднозначной паре записи не исчезают и не выглядят поступлением или возвратом');
reset role;
update player_guardians set consent_revoked_at=now() where user_id='00000000-0000-0000-0000-0000000000b1';
select as_user('00000000-0000-0000-0000-0000000000b2');
select is((select amount from pg_temp.history('00000000-0000-0000-0000-00000000d002',0,50)),999::numeric,'У другой семьи своя история');
select throws_ok($$select * from pg_temp.history('00000000-0000-0000-0000-00000000d001',0,50)$$,'42501','forbidden','История ограничена своей семьей');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select * from pg_temp.history('00000000-0000-0000-0000-00000000d001',0,50)$$,'42501','forbidden','После отзыва согласия история не доступна');
reset role;
select ok(not has_function_privilege('anon','public.parent_payment_history(uuid,integer,integer,text)','execute') and not has_function_privilege('service_role','public.parent_payment_history(uuid,integer,integer,text)','execute'),'RPC не доступен анонимно или служебной роли');
reset role;
select is((select count(*)::int from hist where amount=51 and paid_on is null),1,'Синтетическая дата PAY_ID скрыта, сумма сохранена');
select is((select paid_on from hist where amount=52),'2026-11-27'::date,'Достоверная дата PAY_ID вне первого числа остается');
select is((select count(*)::int from hist where amount=53 and paid_on is null),1,'Неотличимый fallback даты CAMP_PAY скрыт');
select is((select array_agg(amount order by amount) from hist where abs(amount)=55),array[55]::numeric[],'В переносе осталась только исходная реальная оплата');
select is((select count(*)::int from hist where amount=56 and method='Наличные'),1,'Отмена без переноса и самостоятельная оплата не скрываются');
select is((select count(*)::int from hist where amount=-57 and method='Перевод'),1,'Самостоятельный возврат того же дня не скрывается');
select as_user('00000000-0000-0000-0000-0000000000b2');
select set_config('test.history_snapshot',public.parent_payment_history('00000000-0000-0000-0000-00000000d002',0,1)->>'snapshot',true);
reset role;
insert into payments (player_id,amount,paid_on,method) values
 ('00000000-0000-0000-0000-00000000d002',29,'2026-12-06','Перевод');
select as_user('00000000-0000-0000-0000-0000000000b2');
select is(public.parent_payment_history('00000000-0000-0000-0000-00000000d002',1,5,current_setting('test.history_snapshot'))->>'changed','true','Поздний ввод на границе страницы меняет снимок');
select is(jsonb_array_length(public.parent_payment_history('00000000-0000-0000-0000-00000000d002',1,5,current_setting('test.history_snapshot'))->'rows'),0,'Старая страница не возвращает неожиданных строк');
select is((select array_agg(amount order by amount) from pg_temp.history('00000000-0000-0000-0000-00000000d002',0,5)),array[29,999]::numeric[],'После нового снимка обе операции видны ровно по разу');
select * from finish();
rollback;
