-- #1234. Local, synthetic, rollback-only; test the reads used by real screens, not just arithmetic.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('1234/'||k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.id(k),'role','authenticated')::text,true);
end $$;
create function pg_temp.part(k text) returns jsonb language sql stable as $$
  select x from jsonb_array_elements(public.club_event_participants_list(pg_temp.id('event'))) x
  where x->>'player_id'=pg_temp.id(k)::text
$$;
create function pg_temp.fin() returns jsonb language sql stable as $$
  select public.club_event_get(pg_temp.id('event'))->'finance'
$$;
insert into clubs(id,name) values(pg_temp.id('club'),'Test club'),(pg_temp.id('other'),'Other club');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 (pg_temp.id('staff'),99123401,'Staff',true,pg_temp.id('club')), (pg_temp.id('parent'),99123402,'Parent',false,pg_temp.id('club')),
 (pg_temp.id('otherstaff'),99123403,'Other staff',true,pg_temp.id('other')),
 (pg_temp.id('otherparent'),99123404,'Other parent',false,pg_temp.id('other'));
insert into club_settings(club_id,key,scope,value) values(pg_temp.id('club'),'parent_debt_enabled','','true');
insert into players(id,club_id,full_name,status)
 select pg_temp.id(k),pg_temp.id('club'),k,'active' from unnest(array['unpaid','partial','full','over']) k;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
 values(pg_temp.id('partial'),pg_temp.id('parent'),'v',now());
insert into club_events(id,club_id,name,starts_on,base_price,status)
 values(pg_temp.id('event'),pg_temp.id('club'),'Club outing',current_date+7,100,'active');
insert into club_event_participants(id,event_id,player_id,individual_price)
 select pg_temp.id('reg'||k),pg_temp.id('event'),pg_temp.id(k),case when k='partial' then 80 end
 from unnest(array['unpaid','partial','full','over']) k;
select pg_temp.actor('staff');
-- Adversarial temporary relations cannot redirect the qualified RPC or its INSERT trigger.
create temp table club_events(junk int);
create temp table club_event_participants(junk int);
create temp table service_payments(junk int);
create temp table players(junk int);
create temp table groups(junk int);
create temp table club_event_groups(junk int);
create temp table users(junk int);
select is((public.club_event_pay(pg_temp.id('event'),pg_temp.id('partial'),30,'Перевод',null,pg_temp.id('paypartial'))->>'applied')::boolean,true,
  '[public.club_event_pay(uuid,uuid,numeric,text,date,uuid)] direct');
select public.club_event_pay(pg_temp.id('event'),pg_temp.id(k),amount,'Перевод',null,pg_temp.id('pay'||k))
 from (values('full',100),('over',110)) as p(k,amount);
select is(pg_temp.fin(),'{"counted":240,"debt":150,"overpay":10}'::jsonb,'[public.club_event_get(uuid)] direct');
select is(jsonb_array_length(public.club_event_participants_list(pg_temp.id('event'))),4,'[public.club_event_participants_list(uuid,text)] direct');
select is(public.club_event_participants_list(pg_temp.id('event')),public.club_event_participants_list(pg_temp.id('event'),'active'),
  '[public.club_event_participants_list(uuid,text)] legacy');
select is(public.club_event_get(pg_temp.id('event'))->'finance','{"counted":240,"debt":150,"overpay":10}'::jsonb,'[public.club_event_get(uuid)] legacy');
select is((select count(*)::int from pg_temp.service_payments),0,'qualified insertion did not target the temp shadow');
select ok(not has_function_privilege('authenticated','public.service_payments_event_guard()','execute')
          and not has_function_privilege('anon','public.service_payments_event_guard()','execute'),'event payment trigger is not a client RPC');
drop table pg_temp.club_events,pg_temp.club_event_participants,pg_temp.service_payments,pg_temp.players,pg_temp.groups,pg_temp.club_event_groups,pg_temp.users;
select is(pg_temp.fin(),'{"counted":240,"debt":150,"overpay":10}'::jsonb,'initial totals do not net an overpayment against another player');
select pg_temp.actor('parent');
select is((select debt from public.parent_dues() where kind='club_event'),50::numeric,'guardian sees real partial balance before cancellation');
select is((select debt from public.parent_dues_with_payment_status() where kind='club_event'),50::numeric,'annotated parent balance agrees');
select throws_ok($$select pg_temp.fin()$$,'42501','forbidden','parent cannot read staff finance totals');
select throws_ok($$select pg_temp.part('partial')$$,'42501','forbidden','parent cannot read staff participant list');
select throws_ok($$select public.club_event_pay(pg_temp.id('event'),pg_temp.id('partial'),1,'Перевод',null,pg_temp.id('parentpay'))$$,'42501','forbidden','parent cannot write a receipt');
select pg_temp.actor('staff');
select public.club_event_participant_cancel(pg_temp.id('reg'||k)) from unnest(array['partial','full','over']) k;
select is((pg_temp.part('partial')->>'debt')::numeric,0::numeric,'partial charge no longer collectible on cancellation');
select is((pg_temp.part('partial')->>'price')::numeric,80::numeric,'historical individual price survives');
select is((pg_temp.part('partial')->>'counted')::numeric,30::numeric,'received money remains');
select is(pg_temp.part('full')->>'pay_state','paid','full receipt retains its historical state');
select is((pg_temp.part('full')->>'obligation_cancelled')::boolean,true,'full payment history is not a current bill');
select is((pg_temp.part('over')->>'overpay')::numeric,10::numeric,'original overpayment retained, not inflated by setting price to zero');
select is(pg_temp.fin(),'{"counted":240,"debt":100,"overpay":10}'::jsonb,'only the active unpaid participant contributes to event debt');
select is((select count(*)::int from public.club_dues() where kind='club_event'),1,'admin consolidated bill has only the active debtor');
select is((public.club_event_pay(pg_temp.id('event'),pg_temp.id('partial'),30,'Перевод',null,pg_temp.id('paypartial'))->>'debt')::numeric,
  0::numeric,'idempotent payment replay does not resurrect debt');
select is((public.club_event_pay(pg_temp.id('event'),pg_temp.id('partial'),30,'Перевод',null,pg_temp.id('paypartial'))->>'applied')::boolean,
  false,'[public.club_event_pay(uuid,uuid,numeric,text,date,uuid)] legacy');
select throws_ok($$select public.club_event_pay(pg_temp.id('event'),pg_temp.id('partial'),5,'Перевод',null,pg_temp.id('late'))$$,
  '55000','participant cancelled','cancelled participant cannot be charged');
select pg_temp.actor('parent');
select is((select count(*)::int from public.parent_dues() where kind='club_event'),0,'cancelled child removed from parent dues');
select is((select count(*)::int from public.parent_dues_with_payment_status() where kind='club_event'),0,'annotated dues skip cancelled child');
select is((public.parent_payment_history(pg_temp.id('partial'),0,10)->'rows'->0->>'amount')::numeric,30::numeric,'family still sees the original receipt');
select pg_temp.actor('staff');
select public.club_event_participant_restore(pg_temp.id('regpartial'));
select is((pg_temp.part('partial')->>'debt')::numeric,50::numeric,'restoring the same registration uses its preserved individual price and receipts');
select public.club_event_set_status(pg_temp.id('event'),'cancelled');
select is(pg_temp.fin(),'{"counted":240,"debt":0,"overpay":10}'::jsonb,'whole event cancellation clears all balances but not receipts');
select is((pg_temp.part('unpaid')->>'debt')::numeric,0::numeric,'unpaid active participant owes nothing after event cancellation');
select is(pg_temp.part('unpaid')->>'pay_state','debt','historical unpaid state is not falsely paid');
select is((pg_temp.part('unpaid')->>'obligation_cancelled')::boolean,true,'unpaid obligation is cancelled');
select is((select count(*)::int from public.club_dues() where kind='club_event'),0,'no admin bill for cancelled event');
select is((public.club_event_pay(pg_temp.id('event'),pg_temp.id('partial'),30,'Перевод',null,pg_temp.id('paypartial'))->>'debt')::numeric,
  0::numeric,'payment replay respects cancellation of entire event');
select to_regprocedure('public.club_dues_home_branch()') is not null as with_branch \gset
\if :with_branch
with snapshot as (select public.club_dues_home_branch() as v)
select is((v->>'count')::int,jsonb_array_length(v->'rows'),'branch snapshot contains every counted row') from snapshot;
select is((select count(*)::int from jsonb_array_elements(public.club_dues_home_branch()->'rows') x where x->>'kind'='club_event'),0,'branch report also excludes the cancelled event');
\endif
select pg_temp.actor('parent');
select is((select count(*)::int from public.parent_dues() where kind='club_event'),0,'whole event excluded from parent dues');
select is((select count(*)::int from public.parent_dues_with_payment_status() where kind='club_event'),0,'whole event excluded from parent screen');
select pg_temp.actor('otherstaff');
select throws_ok($$select pg_temp.fin()$$,'42501','forbidden','another club cannot inspect event totals');
select throws_ok($$select pg_temp.part('partial')$$,'42501','forbidden','another club cannot inspect a participant');
select throws_ok($$select public.club_event_get(pg_temp.id('event'))$$,'42501','forbidden','[public.club_event_get(uuid)] cross-club');
select throws_ok($$select public.club_event_participants_list(pg_temp.id('event'))$$,'42501','forbidden','[public.club_event_participants_list(uuid,text)] cross-club');
select throws_ok($$select public.club_event_pay(pg_temp.id('event'),pg_temp.id('partial'),30,'Перевод',null,pg_temp.id('foreignpay'))$$,
  '42501','forbidden','[public.club_event_pay(uuid,uuid,numeric,text,date,uuid)] cross-club');
select is((select count(*)::int from public.club_dues() where kind='club_event'),0,'another club cannot inspect consolidated dues');
select pg_temp.actor('otherparent');
select throws_ok($$select public.parent_payment_history(pg_temp.id('partial'),0,10)$$,'42501','forbidden','unrelated guardian cannot inspect the receipt');
select pg_temp.actor('staff');
select public.club_event_participant_cancel(pg_temp.id('regunpaid'));
select public.club_event_set_status(pg_temp.id('event'),'active');
select is((pg_temp.part('unpaid')->>'debt')::numeric,0::numeric,'reactivating the event does not restore a cancelled participant');
select is((pg_temp.part('partial')->>'debt')::numeric,50::numeric,'active partial registration regains only the unpaid remainder');
select is((pg_temp.part('partial')->>'obligation_cancelled')::boolean,false,'reactivation restores collectibility only for active participant');
select public.club_event_participant_restore(pg_temp.id('regunpaid'));
select public.club_event_set_status(pg_temp.id('event'),'finished');
select is(pg_temp.fin(),'{"counted":240,"debt":150,"overpay":10}'::jsonb,'finished is not cancelled');
select pg_temp.actor('parent');
select is((select debt from public.parent_dues_with_payment_status() where kind='club_event'),50::numeric,'restored family balance agrees with the admin');
reset role;
select is((select count(*)::int from public.club_event_price_log where event_id=pg_temp.id('event')),0,'no price modifications');
select is((select count(*)::int from public.service_payments where ref_id=pg_temp.id('event')),3,'no refund, write-off or new receipt on cancellation/restore');
select is((select count(*)::int from public.service_payments where request_id=pg_temp.id('foreignpay')),0,'cross-club denied attempt did not write any receipt');
select is((select count(*)::int from public.club_event_participant_log where event_id=pg_temp.id('event')),6,'ordinary cancellation/restore audit preserved');
select is((select sum(amount) from owner_private.income_rows(array[pg_temp.id('club')],tbilisi_day(now()),tbilisi_day(now())) where player_id in
  (pg_temp.id('partial'),pg_temp.id('full'),pg_temp.id('over'))),240::numeric,'owner income remains actual receipts');
-- Exercise the real optional #1229 RPC; never invent negative payments on old schemas.
select to_regprocedure('public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)') is not null as with_refunds \gset
\if :with_refunds
insert into club_events(id,club_id,name,starts_on,base_price,status)
 values(pg_temp.id('refevent'),pg_temp.id('club'),'Refund fixture',current_date+7,80,'active');
insert into club_event_participants(id,event_id,player_id) values(pg_temp.id('refreg'),pg_temp.id('refevent'),pg_temp.id('partial'));
select pg_temp.actor('staff');
select set_config('test.original1234',(public.club_event_pay(pg_temp.id('refevent'),pg_temp.id('partial'),30,'Перевод',null,pg_temp.id('refpay'))->>'payment_id'),true);
select public.club_event_participant_cancel(pg_temp.id('refreg'));
select public.club_event_record_refund(pg_temp.id('refevent'),pg_temp.id('partial'),current_setting('test.original1234')::uuid,10,'Перевод',
 tbilisi_day(now()),'Actual partial refund',pg_temp.id('returned'));
select is(public.club_event_get(pg_temp.id('refevent'))->'finance','{"counted":20,"debt":0,"overpay":0}'::jsonb,'partial refund reduces receipts, not the zero open debt');
select ok((select (j->>'gross')::numeric=30 and (j->>'refunded')::numeric=10 and (j->>'counted')::numeric=20 and (j->>'debt')::numeric=0
 from jsonb_array_elements(public.club_event_participants_list(pg_temp.id('refevent'))) j),'gross and refunded remain separate on cancelled participant');
select public.club_event_participant_restore(pg_temp.id('refreg'));
select is((public.club_event_get(pg_temp.id('refevent'))->'finance'->>'debt')::numeric,60::numeric,'restored price of 80 minus net 20 leaves 60 due');
select pg_temp.actor('parent');
select is((select debt from public.parent_dues_with_payment_status() where kind='club_event' and title='Refund fixture'),60::numeric,'parent reinstated balance accounts for real refund');
select is((select count(*)::int from jsonb_array_elements(public.parent_payment_history(pg_temp.id('partial'),0,20)->'rows') j
 where j->>'purpose'='Refund fixture'),2,'family history keeps receipt and refund as distinct entries');
\endif
select * from finish();
rollback;
