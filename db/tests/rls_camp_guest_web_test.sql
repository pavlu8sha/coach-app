begin;
create extension if not exists pgtap;
select plan(37);
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 9801, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000b1', 9802, 'Заявитель 1', false),
  ('00000000-0000-0000-0000-0000000000b2', 9803, 'Заявитель 2', false);
insert into camps (id, club_id, name, location, starts_on, ends_on, active) values
  ('00000000-0000-0000-0000-0000000000ca', '00000000-0000-0000-0000-00000000c001', 'Зимний сбор', 'Исани', '2099-01-03', '2099-01-10', true);
insert into camp_tariffs (id, camp_id, name, price, active) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000ca', 'Футболист', 1000, true);
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
insert into owner_private.grants(user_id,role,club_id) select id,'owner','00000000-0000-0000-0000-00000000c001' from users where telegram_id=9801;
update camps set slug='future',capacity=1 where id='00000000-0000-0000-0000-0000000000ca';
insert into clubs(id,name) values ('00000000-0000-0000-0000-00000000c002','Другой клуб');
insert into camps(id,club_id,name,slug,starts_on,ends_on,active) values
  ('00000000-0000-0000-0000-0000000000cb','00000000-0000-0000-0000-00000000c002','Other','other','2099-02-01','2099-02-05',true);
insert into camp_tariffs(id,camp_id,name,price,active) values ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000cb','Other',50,true);
create function pg_temp.submit(code uuid, consent boolean default true) returns boolean language sql as $$
 select camp_guest_submit('future','Test Child','2014-02-01','Test Parent','55500000','00000000-0000-0000-0000-0000000000e1',consent,code)
$$;
set local role anon;
select ok(not has_schema_privilege('anon','camp_web','usage'),'private receipts');
select ok(not has_function_privilege('anon','camp_guest_confirm(uuid)','execute'),'no anonymous claim');
select ok(not (camp_public('future')->'tariffs'->0 ? 'guest_tariff'),'closed by default');
select throws_ok($$select pg_temp.submit('00000000-0000-0000-0000-000000000011')$$,'22023','camp closed');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select camp_guest_intake('00000000-0000-0000-0000-0000000000ca',true)$$,'42501','forbidden');
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select camp_guest_intake('00000000-0000-0000-0000-0000000000cb',true)$$,'42501','forbidden');
select ok(camp_guest_intake('00000000-0000-0000-0000-0000000000ca',true),'owner opens');
set local role anon;
select is(camp_public('future')->'tariffs'->0->>'guest_tariff','00000000-0000-0000-0000-0000000000e1','open');
select throws_ok($$select pg_temp.submit('00000000-0000-0000-0000-000000000011',false)$$,'22023','bad application');
select throws_ok($$select camp_guest_submit('future','Test Child','2014-02-01','Test Parent','55500000','00000000-0000-0000-0000-0000000000e2',true,'00000000-0000-0000-0000-000000000011')$$,
  '22023','camp closed');
select ok(pg_temp.submit('00000000-0000-0000-0000-000000000011'),'submit');
select ok(pg_temp.submit('00000000-0000-0000-0000-000000000011'),'retry');
select ok(pg_temp.submit('00000000-0000-0000-0000-000000000012'),'separate submission');
select ok(pg_temp.submit('00000000-0000-0000-0000-000000000013'),'expiring code');
reset role;
update camp_web.receipts set consent_v1_at=now()-interval '30 minutes' where hash=sha256(uuid_send('00000000-0000-0000-0000-000000000013'));
select as_user('00000000-0000-0000-0000-0000000000b2');
select throws_ok($$select camp_guest_confirm('00000000-0000-0000-0000-000000000013')$$,'22023','invalid receipt');
set local role anon;
select ok(pg_temp.submit('00000000-0000-0000-0000-000000000011'),'retry cleans expired ciphertext');
reset role;
select is((select count(*) from camp_web.receipts),2::bigint,'retry did not duplicate receipt');
select is((select count(*) from camp_applications where camp_id='00000000-0000-0000-0000-0000000000ca'),0::bigint,'no unverified application');
select as_user('00000000-0000-0000-0000-0000000000b1');
select is(camp_guest_confirm('00000000-0000-0000-0000-000000000011'),camp_guest_confirm('00000000-0000-0000-0000-000000000011'),'idempotent confirmation');
select throws_ok($$select * from camp_documents_list('00000000-0000-0000-0000-0000000000ca')$$,'42501','forbidden');
select throws_ok($$select camp_application_decide((select id from camp_applications where camp_id='00000000-0000-0000-0000-0000000000ca'),true,null)$$,'42501','forbidden');
select as_user('00000000-0000-0000-0000-0000000000b2');
select is((select count(*) from camp_applications where camp_id='00000000-0000-0000-0000-0000000000ca'),0::bigint,'isolated');
select is((select count(*) from camp_guest_mine()),0::bigint,'private status');
select throws_ok($$select camp_guest_confirm('00000000-0000-0000-0000-000000000011')$$,'22023','invalid receipt');
select throws_ok($$select camp_guest_confirm('00000000-0000-0000-0000-000000000012')$$,'23505','already applied');
reset role;
update camps set booking_deadline='2020-01-01' where id='00000000-0000-0000-0000-0000000000ca';
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select camp_application_decide((select id from camp_applications where camp_id='00000000-0000-0000-0000-0000000000ca'),true,null)$$,'22023','camp closed');
select is((select count(*) from camp_participants where camp_id='00000000-0000-0000-0000-0000000000ca'),0::bigint,'no seat taken');
reset role;
update camps set booking_deadline=null where id='00000000-0000-0000-0000-0000000000ca';
select as_user('00000000-0000-0000-0000-0000000000a1');
reset role;
insert into camp_participants(camp_id,guest_name,tariff_id,amount,status,registered_on)
  values ('00000000-0000-0000-0000-0000000000ca','Other guest','00000000-0000-0000-0000-0000000000e1',1000,'registered',current_date);
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select camp_application_decide((select id from camp_applications where camp_id='00000000-0000-0000-0000-0000000000ca'),true,null)$$,'22023','camp full');
reset role;
update camp_participants set status='cancelled' where camp_id='00000000-0000-0000-0000-0000000000ca';
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select camp_application_decide((select id from camp_applications where camp_id='00000000-0000-0000-0000-0000000000ca'),true,null)$$,'approved');
select throws_ok($$select camp_application_decide((select id from camp_applications where camp_id='00000000-0000-0000-0000-0000000000ca'),true,null)$$,'22023','already decided');
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select state from camp_guest_mine()),'approved','personal decision');
select lives_ok($$select * from camp_documents_list('00000000-0000-0000-0000-0000000000ca')$$,'confirmed guest');
select is((select count(*) from camp_participants where camp_id='00000000-0000-0000-0000-0000000000ca' and player_id is null and status='registered'),1::bigint,'one guest');
select as_user('00000000-0000-0000-0000-0000000000b2');
select throws_ok($$select * from camp_documents_list('00000000-0000-0000-0000-0000000000ca')$$,'42501','forbidden');
select as_user('00000000-0000-0000-0000-0000000000a1');
select ok(not camp_guest_intake('00000000-0000-0000-0000-0000000000ca',false),'owner closes');
reset role;
select is((select count(*) from camp_web.receipts where payload is not null),0::bigint,'closing purges drafts');
select is((select count(*) from camp_web.receipts where application_id is not null),1::bigint,'consent retained');
select * from finish();
rollback;
