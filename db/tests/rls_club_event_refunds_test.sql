-- #1228: charge/return are separate immutable facts. Only synthetic records, rolled back.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('1228/'||k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.id(k),'role','authenticated')::text,true);
end $$;
insert into clubs(id,name) values (pg_temp.id('club'),'Test Club A'),(pg_temp.id('other'),'Test Club B');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
(pg_temp.id('staff'),99122801,'Staff A',true,pg_temp.id('club')), (pg_temp.id('parent'),99122802,'Guardian A',false,pg_temp.id('club')),
(pg_temp.id('staff2'),99122805,'Second staff A',true,pg_temp.id('club')),
(pg_temp.id('visitor'),99122803,'Staff B',true,pg_temp.id('other')), (pg_temp.id('owner'),99122804,'Cash receiver',false,pg_temp.id('club'));
insert into players(id,club_id,full_name,status) values (pg_temp.id('player'),pg_temp.id('club'),'Test Player','active');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(pg_temp.id('player'),pg_temp.id('parent'),'v',now());
insert into owner_private.grants(user_id,role,club_id,note) values(pg_temp.id('owner'),'owner',pg_temp.id('club'),'test');
insert into owner_private.cash_receivers(club_id,user_id) values(pg_temp.id('club'),pg_temp.id('owner'));
insert into club_events(id,club_id,name,starts_on,base_price,status) values(pg_temp.id('event'),pg_temp.id('club'),'Friendly day',current_date,135,'active');
insert into club_event_participants(id,event_id,player_id) values(pg_temp.id('reg'),pg_temp.id('event'),pg_temp.id('player'));
select pg_temp.actor('staff');
select set_config('test.receipt',club_event_pay(pg_temp.id('event'),pg_temp.id('player'),135,'Перевод',tbilisi_day(now())-3,pg_temp.id('charge'))->>'payment_id',true);
select set_config('test.cash',club_event_pay(pg_temp.id('event'),pg_temp.id('player'),30,'Наличные',tbilisi_day(now())-3,pg_temp.id('cashcharge'))->>'payment_id',true);
select club_event_participant_cancel(pg_temp.id('reg'));
create function pg_temp.refund(a numeric,k text,m text default 'Перевод',source text default 'test.receipt',d date default tbilisi_day(now())-1,signed_cash boolean default false) returns uuid language sql as $$
  select club_event_record_refund(pg_temp.id('event'),pg_temp.id('player'),current_setting(source)::uuid,a,m,d,'Actual refund',pg_temp.id(k),signed_cash)
$$;
select is((select count(*)::integer from service_payments where op='refund' and ref_id=pg_temp.id('event')),0,'cancelling registration never records a refund');
select set_config('test.r1',pg_temp.refund(40,'r1')::text,true);
select is(pg_temp.refund(40,'r1'),current_setting('test.r1')::uuid,'lost ACK retries the same operation');
select throws_ok($$ select pg_temp.refund(41,'r1') $$,'22023','request id reused','same key cannot change the amount');
select throws_ok($$ select pg_temp.refund(96,'over') $$,'22023','refund exceeds remainder','cannot exceed remainder on original despite a second receipt');
select throws_ok($$ select pg_temp.refund('NaN','bad') $$,'22023','bad amount','non-finite amount rejected');
select throws_ok($$ select pg_temp.refund(1,'future','Перевод','test.receipt',tbilisi_day(now())+1) $$,'22023','bad refund date','future rejected');
select throws_ok($$ select pg_temp.refund(1,'early','Перевод','test.receipt',tbilisi_day(now())-4) $$,'22023','bad refund date','cannot predate the actual receipt');
select set_config('test.r2',pg_temp.refund(95,'r2')::text,true);
select is(pg_temp.refund(40,'r1'),current_setting('test.r1')::uuid,'original retry succeeds even after remainder is zero');
select throws_ok($$ select pg_temp.refund(0.01,'over2') $$,'22023','refund exceeds remainder','fully refunded receipt is exhausted');
select is((select amount from service_payments where id=current_setting('test.receipt')::uuid),135::numeric,'original receipt unchanged');
select ok((select recorded_by=pg_temp.id('staff') and paid_on=tbilisi_day(now())-1 and method='Перевод' and note='Actual refund' and cancels=current_setting('test.receipt')::uuid from service_payments where id=current_setting('test.r1')::uuid),'real date, actor, method, reason and source saved');
select is((select j->>'debt' from jsonb_array_elements(club_event_participants_list(pg_temp.id('event'),'cancelled')) j), '0','no re-opened cancelled debt');
select is((club_event_get(pg_temp.id('event'))->'finance'->>'counted')::numeric,30::numeric,'event net 165 - 135');
select is((select sum((v->>'amount')::numeric) from jsonb_array_elements(cash_report(tbilisi_day(now())-4,tbilisi_day(now()))->'rows') v where v->>'kind'='Мероприятие'),30::numeric,'cash report counts each positive and negative once');
select is((club_event_pay(pg_temp.id('event'),pg_temp.id('player'),135,'Перевод',tbilisi_day(now())-3,pg_temp.id('charge'))->>'debt')::numeric,0::numeric,'original payment replay agrees with cancelled card after refund');
select throws_ok($$select pg_temp.refund(1,'mixed1','Наличные','test.receipt',tbilisi_day(now())-1,true)$$,'22023','refund method mismatch','never misclassify a transferred receipt as cash');
select throws_ok($$select pg_temp.refund(1,'mixed2','Перевод','test.cash')$$,'22023','refund method mismatch','never freeze a cash receipt using a transfer refund');
select throws_ok($$select pg_temp.refund(1,'nosign','Наличные','test.cash')$$,'22023','cash issuer confirmation required','recording staff cannot guess who physically issued the cash');
select pg_temp.actor('parent');
select throws_ok($$ select pg_temp.refund(1,'parent') $$,'42501','forbidden','guardian cannot post');
select is((select count(*)::int from jsonb_array_elements(parent_payment_history(pg_temp.id('player'),0,10)->'rows') v where (v->>'amount')::numeric<0),2,'guardian sees both returns separately');
select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),0::numeric,'guardians see no cash limit');
select pg_temp.actor('visitor');
select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),0::numeric,'another club sees no cash limit');
select throws_ok($$ select pg_temp.refund(1,'outsider') $$,'42501','forbidden','other club staff cannot post');
select is((select count(*)::int from service_payments where ref_id=pg_temp.id('event')),0,'other club staff cannot read journal');
reset role;
select is((select sum(amount) from owner_private.income_rows(array[pg_temp.id('club')],tbilisi_day(now())-4,tbilisi_day(now())) where player_id=pg_temp.id('player')),30::numeric,'owner finance signed result');
select is((select count(*)::integer from audit_log where action='club_event.refund' and actor_id=pg_temp.id('staff')),2,'two audit entries only');
select pg_temp.actor('staff');
select club_event_refund_cash_ready() as cash_stage \gset
\if :cash_stage
select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),30::numeric,'origin admin can confirm own cash');
select is(club_event_refund_cash_limit(current_setting('test.receipt')::uuid),0::numeric,'no cash capability on bank receipt');
reset role;
insert into club_events(id,club_id,name,starts_on,base_price,status) values(pg_temp.id('another_event'),pg_temp.id('club'),'Second friendly',current_date,55,'active');
insert into club_event_participants(id,event_id,player_id) values(pg_temp.id('reg2'),pg_temp.id('another_event'),pg_temp.id('player'));
select pg_temp.actor('staff2');
select set_config('test.othercash',club_event_pay(pg_temp.id('another_event'),pg_temp.id('player'),55,'Наличные',tbilisi_day(now())-1,pg_temp.id('othercashcharge'))->>'payment_id',true);
select is(club_event_refund_cash_limit(current_setting('test.othercash')::uuid),55::numeric,'second admin does have free cash from separate receipt');
select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),0::numeric,'unrelated staff cannot claim the receipt');
select throws_ok($$select pg_temp.refund(1,'wrong','Наличные','test.cash',tbilisi_day(now())-1,true)$$,'55000','cash issuer unavailable','no record for another holder');
select pg_temp.actor('staff');
select set_config('test.h',cash_handover_create(jsonb_build_array(jsonb_build_object('type','service_payments','id',current_setting('test.cash'),'amount',20)),null,pg_temp.id('h'))->>'id',true);

select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),10::numeric,'reservation of 20 lowers the already cancelled receipt of 30 to 10');
select throws_ok($$select pg_temp.refund(11,'short','Наличные','test.cash',tbilisi_day(now())-1,true)$$,'22023','insufficient free balance','submitting more than available rolls back both journals');
select is((select count(*)::int from service_payments where cancels=current_setting('test.cash')::uuid),0,'failed actual issuance never creates a phantom financial operation');
select set_config('test.cashrefund',pg_temp.refund(10,'cashr','Наличные','test.cash',tbilisi_day(now())-1,true)::text,true);

select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),0::numeric,'fresh limit is zero after the other 10 was refunded');
select is(pg_temp.refund(10,'cashr','Наличные','test.cash',tbilisi_day(now())-1,true),current_setting('test.cashrefund')::uuid,'retry does not fund a cash refund twice');
reset role;
select is(owner_private.cash_admin_free(pg_temp.id('club'),pg_temp.id('staff')),0::numeric,'admin has no available cash after partial refund and reservation');
select is(owner_private.cash_settlement_open(pg_temp.id('club')),0::numeric,'no owner settlement from admin funding');
select is((select count(*)::int from owner_private.cash_refund_fundings where refund_id=current_setting('test.cashrefund')::uuid and holder_id=pg_temp.id('staff') and amount=10),1,'exactly one actual admin allocation after replay');
select pg_temp.actor('owner');
select is(cash_handover_decide(current_setting('test.h')::uuid,true,null,null,pg_temp.id('decision'))->>'status','confirmed','owner confirms remainder');
select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),0::numeric,'cash receiver without event-admin privileges cannot act');
select throws_ok($$select pg_temp.refund(20,'owner-denied','Наличные','test.cash',tbilisi_day(now())-1,true)$$,'42501','forbidden','no owner-only event privilege expansion');
reset role;
update public.users set is_admin=true where id=pg_temp.id('owner');
select pg_temp.actor('owner');
select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),20::numeric,'receiver with existing event access may register own physical payout');
select pg_temp.actor('staff2');
select set_config('test.h2',cash_handover_create(jsonb_build_array(jsonb_build_object('type','service_payments','id',current_setting('test.othercash'),'amount',55)),null,pg_temp.id('h2'))->>'id',true);
select pg_temp.actor('owner');
select is(cash_handover_decide(current_setting('test.h2')::uuid,true,null,null,pg_temp.id('decision2'))->>'status','confirmed','owner now has additional funds from a separate receipt');
select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),20::numeric,'limit never exceeds the original receipt minus actual prior refunds');

select set_config('test.ownerrefund',pg_temp.refund(20,'cashr2','Наличные','test.cash',tbilisi_day(now())-1,true)::text,true);
select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),0::numeric,'fully refunded source stays unavailable even when holder still has other cash');
select is(pg_temp.refund(20,'cashr2','Наличные','test.cash',tbilisi_day(now())-1,true),current_setting('test.ownerrefund')::uuid,'owner replay succeeds even when original receipt is exhausted');
reset role;
select is(owner_private.cash_settlement_open(pg_temp.id('club')),20::numeric,'only receiver-funded amount becomes settlement');
select is(owner_private.cash_admin_free(pg_temp.id('club'),pg_temp.id('staff')),0::numeric,'no double reduction of staff balance');
select is((select count(*)::int from owner_private.cash_refund_fundings where refund_id=current_setting('test.ownerrefund')::uuid and holder_id=pg_temp.id('owner') and amount=20),1,'one funded owner entry');
select ok(not exists(select 1 from owner_private.cash_returns(pg_temp.id('club')) where rid in (current_setting('test.ownerrefund')::uuid,current_setting('test.cashrefund')::uuid) and (cls<>'A' or unfunded<>0)),'no disputed or unfunded rows left');
\else
select is(club_event_refund_cash_limit(current_setting('test.cash')::uuid),0::numeric,'cash is unavailable before #1201');
select throws_ok($$ select pg_temp.refund(10,'cashr','Наличные','test.cash',tbilisi_day(now())-1,true) $$,'55000','cash funding unavailable','before #1201 cash is blocked even on cancelled record');
\endif
select * from finish();
rollback;
