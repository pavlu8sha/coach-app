-- #1519: обычный родительский экран на синтетических семьях.
begin;
create extension if not exists pgtap;
select plan(12);
insert into clubs (id,name) values ('00000000-0000-0000-0000-00000000c001','Тестовый клуб 1'),('00000000-0000-0000-0000-00000000c002','Тестовый клуб 2');
insert into users (id,telegram_id,display_name,is_admin,club_id) values
 ('00000000-0000-0000-0000-0000000000b1',915101,'Тестовый родитель 1',false,'00000000-0000-0000-0000-00000000c001'),
 ('00000000-0000-0000-0000-0000000000b2',915102,'Тестовый родитель 2',false,'00000000-0000-0000-0000-00000000c002'),
 ('00000000-0000-0000-0000-0000000000b3',915103,'Тестовый родитель 3',false,'00000000-0000-0000-0000-00000000c001');
insert into players (id,club_id,full_name,status,pay_mode,pay_mode_from) values
 ('00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-00000000c001','Тестовый игрок 1','active','per_visit','2020-01-01'),
 ('00000000-0000-0000-0000-00000000d002','00000000-0000-0000-0000-00000000c001','Тестовый игрок 2','active','per_visit','2020-01-01'),
 ('00000000-0000-0000-0000-00000000d003','00000000-0000-0000-0000-00000000c001','Тестовый бывший игрок','inactive','per_visit','2020-01-01'),
 ('00000000-0000-0000-0000-00000000d004','00000000-0000-0000-0000-00000000c002','Тестовый игрок 4','active','per_visit','2020-01-01'),
 ('00000000-0000-0000-0000-00000000d005','00000000-0000-0000-0000-00000000c001','Тестовый абонемент','active','subscription',null);
insert into prices (club_id, group_id, kind, amount, valid_from) values
 ('00000000-0000-0000-0000-00000000c001',null,'subscription',165,'2026-09-01');
insert into player_guardians (player_id,user_id,consent_version,consent_given_at) values
 ('00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-0000000000b1','v',now()),
 ('00000000-0000-0000-0000-00000000d002','00000000-0000-0000-0000-0000000000b1','v',now()),
 ('00000000-0000-0000-0000-00000000d003','00000000-0000-0000-0000-0000000000b1','v',now()),
 ('00000000-0000-0000-0000-00000000d004','00000000-0000-0000-0000-0000000000b2','v',now()),
 ('00000000-0000-0000-0000-00000000d005','00000000-0000-0000-0000-0000000000b1','v',now());
insert into equipment_orders (id,club_id,player_id,ordered_on,total,paid) values
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000d002','2026-09-10',160,60),
 ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-00000000c002','00000000-0000-0000-0000-00000000d004','2026-09-10',100,0),
 ('00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000d001','2026-09-10',100,100);
create or replace function as_user(uid uuid) returns void language plpgsql as $$ begin
 perform set_config('role','authenticated',true);
 perform set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
end $$;
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.parent_debt_status() where status='unavailable'),4,'без настройки ничего не подтверждено');
reset role;
insert into club_settings (club_id,key,scope,value) values
 ('00000000-0000-0000-0000-00000000c001','parent_debt_enabled','','true'),
 ('00000000-0000-0000-0000-00000000c002','parent_debt_enabled','','true');
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select status from public.parent_debt_status() where player_id='00000000-0000-0000-0000-00000000d001'),'clear','[public.parent_debt_status()] direct');
select is((select status from public.parent_debt_status() where player_id='00000000-0000-0000-0000-00000000d002'),'due','положительный остаток услуги');
select is((select debt from public.parent_dues_with_payment_status() where player_id='00000000-0000-0000-0000-00000000d002'),100::numeric,'прежний расчёт услуги сохранён');
select is((select status from public.parent_debt_status() where player_id='00000000-0000-0000-0000-00000000d003'),'unavailable','бывший игрок — не подтверждённый ноль');
select is((select status from public.parent_debt_status() where player_id='00000000-0000-0000-0000-00000000d005'),'due','положительный абонементный остаток');
select is((select count(*)::int from public.parent_debt_status() where actor_id='00000000-0000-0000-0000-0000000000b1'),4,'снимок относится к текущему родителю');
select as_user('00000000-0000-0000-0000-0000000000b2');
select results_eq('select player_id, status from public.parent_debt_status()','values (''00000000-0000-0000-0000-00000000d004''::uuid,''due''::text)','[public.parent_debt_status()] cross-club');
select as_user('00000000-0000-0000-0000-0000000000b3');
select is((select count(*)::int from public.parent_debt_status()),0,'нет подтвержденных детей');
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select debt from public.parent_dues_with_payment_status() where player_id='00000000-0000-0000-0000-00000000d001'),0::numeric,'полностью оплаченный заказ не добавляет долга');
reset role;
update club_settings set value='false' where club_id='00000000-0000-0000-0000-00000000c001' and key='parent_debt_enabled';
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.parent_debt_status() where status='unavailable'),4,'выключенный показ не является отсутствием долга');
select is((select count(*)::int from public.parent_debts()),0,'старый RPC сохраняет отключение');
select * from finish();
rollback;
