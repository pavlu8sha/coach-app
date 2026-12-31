-- 0410: synthetic subscription receipts and real cash RPCs only.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('0410:'||k)::uuid $$;
create function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
end $$;
insert into clubs(id,name) values(pg_temp.id('A'),'Synthetic A'),(pg_temp.id('B'),'Synthetic B');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 (pg_temp.id('adminA'),402001,'Admin A',true,pg_temp.id('A')),
 (pg_temp.id('adminA2'),402002,'Admin A2',true,pg_temp.id('A')),
 (pg_temp.id('adminB'),402003,'Admin B',true,pg_temp.id('B')),
 (pg_temp.id('coachA'),402004,'Coach A',false,pg_temp.id('A')),
 (pg_temp.id('ownerA'),402005,'Owner A',false,pg_temp.id('A')),
 (pg_temp.id('noClub'),402006,'No club',true,null);
insert into owner_private.grants(id,user_id,role,club_id,note) values(pg_temp.id('owner-grant'),pg_temp.id('ownerA'),'owner',pg_temp.id('A'),'synthetic');
insert into owner_private.cash_receivers(club_id,user_id) values(pg_temp.id('A'),pg_temp.id('ownerA'));
insert into players(id,club_id,full_name) values(pg_temp.id('playerA'),pg_temp.id('A'),'Synthetic player A'),(pg_temp.id('playerB'),pg_temp.id('B'),'Synthetic player B');
-- Preserve real authors for synthetic historical fixture only; all tested API operations use live triggers.
set local session_replication_role=replica;
insert into payments(id,player_id,amount,paid_on,for_month,method,recorded_by)
select pg_temp.id(k),pg_temp.id(case when k='foreign' then 'playerB' else 'playerA' end),50,'2026-11-01','2026-11-01',
 case when k in ('free','unknown') then 'Перевод' else 'Наличные' end,
 case when k in ('unknown','assigned') then null when k in ('refund_origin','refund_other') then pg_temp.id('adminA2') when k='foreign' then pg_temp.id('adminB') else pg_temp.id('adminA') end
from unnest(array['free','unknown','pending','confirmed','rejected','cancelled','assigned','refund_origin','refund_other','cancel_race','legacy_cancel','temp_cancel','foreign']) k;
set local session_replication_role=origin;
create temp table snap(k text primary key,v jsonb);
grant all on snap to authenticated;
insert into snap select 'free',to_jsonb(p)-'method' from payments p where id=pg_temp.id('free');
insert into snap select 'unknown',to_jsonb(p)-'method' from payments p where id=pg_temp.id('unknown');
insert into snap select 'audit',to_jsonb(count(*)) from audit_log where action='payment_correct';
select pg_temp.as_user(pg_temp.id('adminA'));
select is(payment_set_method(pg_temp.id('free'),'Наличные','Перевод')->>'changed','true','free transfer can change');
select is(payment_set_method(pg_temp.id('free'),'Перевод','Наличные')->>'changed','true','free cash can change back');
select is(payment_set_method(pg_temp.id('unknown'),'Наличные','Перевод')->>'changed','true','unknown legacy author can change');
select is(payment_set_method(pg_temp.id('unknown'),'Перевод','Наличные')->>'changed','true','unknown legacy author can change back');
select is(payment_set_method(pg_temp.id('free'),'Перевод','Перевод')->>'changed','false','same method no-op');
select throws_ok(format($$select payment_set_method(%L,'Перевод','Наличные')$$,pg_temp.id('foreign')),'P0002','payment not found','foreign payment does not reveal existence');
select throws_ok(format($$update payments set method='Наличные' where id=%L$$,pg_temp.id('free')),'42501',null,'direct authenticated update denied');
reset role;
select is((select to_jsonb(p)-'method' from payments p where id=pg_temp.id('free')),(select v from snap where k='free'),'free non-method fields unchanged');
select is((select to_jsonb(p)-'method' from payments p where id=pg_temp.id('unknown')),(select v from snap where k='unknown'),'unknown non-method fields unchanged');
select is((select count(*) from audit_log where action='payment_correct'),(select (v#>>'{}')::bigint+4 from snap where k='audit'),'exactly four correction audits');
-- Hardened function/trigger must ignore caller-controlled temporary payments.
select pg_temp.as_user(pg_temp.id('adminA'));
create temp table payments (like public.payments including defaults);
insert into pg_temp.payments(id,player_id,amount,paid_on,method)
 values(pg_temp.id('free'),pg_temp.id('playerA'),50,'2026-11-01','Перевод'),
       (pg_temp.id('temp_cancel'),pg_temp.id('playerA'),99,'2026-11-01','Перевод');
select is(public.payment_set_method(pg_temp.id('free'),'Наличные','Перевод')->>'changed','true','temp-shadowed correction updates real receipt');
select is((select method from public.payments where id=pg_temp.id('free')),'Наличные','real receipt changed despite temp shadow');
select is((select method from pg_temp.payments where id=pg_temp.id('free')),'Перевод','temporary forged receipt untouched');
select is(public.payment_set_method(pg_temp.id('free'),'Перевод','Наличные')->>'changed','true','real receipt restored');
select lives_ok(format($$insert into public.payments(id,player_id,amount,paid_on,method,cancels) values(%L,%L,-50,'2026-11-05','Наличные',%L)$$,pg_temp.id('temp_negative'),pg_temp.id('playerA'),pg_temp.id('temp_cancel')),'linked cancel reads genuine source despite forged temp table');
drop table pg_temp.payments;
reset role;
select pg_temp.as_user(pg_temp.id('coachA'));
select throws_ok(format($$select payment_set_method(%L,'Наличные','Перевод')$$,pg_temp.id('free')),'42501','forbidden','coach denied');
reset role;
select pg_temp.as_user(pg_temp.id('ownerA'));
select throws_ok(format($$select payment_set_method(%L,'Наличные','Перевод')$$,pg_temp.id('free')),'42501','forbidden','owner-only denied');
reset role;
select pg_temp.as_user(pg_temp.id('noClub'));
select throws_ok(format($$select payment_set_method(%L,'Наличные','Перевод')$$,pg_temp.id('free')),'42501','forbidden','unconfirmed admin with multiple clubs denied');
reset role;
select pg_temp.as_user(pg_temp.id('adminA'));
insert into snap select 'h_'||k,cash_handover_create(jsonb_build_array(jsonb_build_object('type','payments','id',pg_temp.id(k),'amount',50)),null,pg_temp.id('key_'||k))
from unnest(array['pending','confirmed','rejected','cancelled']) k;
select cash_handover_cancel((select (v->>'id')::uuid from snap where k='h_cancelled'),pg_temp.id('cancel_key'));
reset role;
select pg_temp.as_user(pg_temp.id('ownerA'));
select cash_handover_decide((select (v->>'id')::uuid from snap where k='h_confirmed'),true,null,null,pg_temp.id('confirm_key'));
select cash_handover_decide((select (v->>'id')::uuid from snap where k='h_rejected'),false,null,'synthetic rejection',pg_temp.id('reject_key'));
select cash_handover_assign('payments',pg_temp.id('assigned'),pg_temp.id('adminA'),'synthetic holder');
reset role;
-- Verify all historic handover states, including rejected/cancelled; no change to any journal rows.
insert into snap select 'before_cash',jsonb_build_object(
 'payments',(select jsonb_agg(to_jsonb(p) order by p.id) from payments p),
 'items',(select jsonb_agg(to_jsonb(i) order by i.id) from owner_private.cash_handover_items i),
 'assignments',(select jsonb_agg(to_jsonb(a) order by a.source_id) from owner_private.cash_holder_assignments a),
 'audits',(select count(*) from audit_log where action='payment_correct'));
select pg_temp.as_user(pg_temp.id('adminA'));
select throws_ok(format($$select payment_set_method(%L,'Перевод','Наличные')$$,pg_temp.id(k)),'55000','payment cash handover','handover blocks '||k)
from unnest(array['pending','confirmed','rejected','cancelled']) k;
select is(payment_set_method(pg_temp.id('confirmed'),'Наличные','Наличные')->>'changed','false','linked same-method no-op unchanged');
select throws_ok(format($$select payment_set_method(%L,'Перевод','Наличные')$$,pg_temp.id('assigned')),'55000','payment cash holder assigned','manual holder assignment blocks edit');
reset role;
select is(jsonb_build_object(
 'payments',(select jsonb_agg(to_jsonb(p) order by p.id) from payments p),
 'items',(select jsonb_agg(to_jsonb(i) order by i.id) from owner_private.cash_handover_items i),
 'assignments',(select jsonb_agg(to_jsonb(a) order by a.source_id) from owner_private.cash_holder_assignments a),
 'audits',(select count(*) from audit_log where action='payment_correct')),
 (select v from snap where k='before_cash'),'all denied method changes preserve payments, items, assignments and audits');
-- Admin A2 has only two receipts; hand over origin, then actual refund consumes the other source.
select pg_temp.as_user(pg_temp.id('adminA2'));
insert into snap select 'h_refund',cash_handover_create(jsonb_build_array(jsonb_build_object('type','payments','id',pg_temp.id('refund_origin'),'amount',50)),null,pg_temp.id('refund_hkey'));
reset role;
select pg_temp.as_user(pg_temp.id('ownerA'));
select cash_handover_decide((select (v->>'id')::uuid from snap where k='h_refund'),true,null,null,pg_temp.id('refund_dkey'));
reset role;
select pg_temp.as_user(pg_temp.id('adminA2'));
insert into payments(id,player_id,amount,paid_on,method,cancels) values(pg_temp.id('refund_cancel'),pg_temp.id('playerA'),-50,'2026-11-05','Наличные',pg_temp.id('refund_origin'));
insert into snap select 'funding',cash_refund_issue('payments',pg_temp.id('refund_cancel'),50,null,pg_temp.id('refund_fkey'));
reset role;
select is((select sum(a.amount) from owner_private.cash_refund_allocations a where a.kind='source' and a.source_type='payments' and a.source_id=pg_temp.id('refund_other')),50::numeric,'real refund allocated other source');
insert into snap select 'refund_snapshot',jsonb_build_object('payment',(select to_jsonb(p) from payments p where id=pg_temp.id('refund_other')),'allocations',(select jsonb_agg(to_jsonb(a) order by a.id) from owner_private.cash_refund_allocations a),'audit',(select count(*) from audit_log where action='payment_correct'));
select pg_temp.as_user(pg_temp.id('adminA2'));
select throws_ok(format($$select payment_set_method(%L,'Перевод','Наличные')$$,pg_temp.id('refund_other')),'55000','payment cash refund allocation','refund allocation blocks change');
select cash_refund_void((select (v->>'id')::uuid from snap where k='funding'),'synthetic void',pg_temp.id('refund_vkey'));
select throws_ok(format($$select payment_set_method(%L,'Перевод','Наличные')$$,pg_temp.id('refund_other')),'55000','payment cash refund allocation','voided refund allocation still blocks change');
reset role;
select is(jsonb_build_object('payment',(select to_jsonb(p) from payments p where id=pg_temp.id('refund_other')),'allocations',(select jsonb_agg(to_jsonb(a) order by a.id) from owner_private.cash_refund_allocations a),'audit',(select count(*) from audit_log where action='payment_correct')),(select v from snap where k='refund_snapshot'),'refund denial preserves receipt, allocation and method audit');
select pg_temp.as_user(pg_temp.id('adminA'));
select is(payment_set_method(pg_temp.id('cancel_race'),'Перевод','Наличные')->>'changed','true','correct before linked cancel');
select throws_ok(format($$insert into payments(id,player_id,amount,paid_on,method,cancels) values(%L,%L,-50,'2026-11-05','Наличные',%L)$$,pg_temp.id('r_cancel_race'),pg_temp.id('playerA'),pg_temp.id('cancel_race')),'40001','payment changed','stale canonical linked cancellation refused');
select lives_ok(format($$insert into payments(id,player_id,amount,paid_on,method,cancels) values(%L,%L,-50,'2026-11-05','Перевод',%L)$$,pg_temp.id('r_cancel_race'),pg_temp.id('playerA'),pg_temp.id('cancel_race')),'current method cancellation succeeds');
select throws_ok(format($$select payment_set_method(%L,'Наличные','Перевод')$$,pg_temp.id('cancel_race')),'22023','payment cancelled','correct after linked cancellation refused');
select lives_ok(format($$insert into payments(id,player_id,amount,paid_on,method,cancels) values(%L,%L,-50,'2026-11-05','Отмена',%L)$$,pg_temp.id('legacy_negative'),pg_temp.id('playerA'),pg_temp.id('legacy_cancel')),'legacy noncanonical marker preserved');
select lives_ok(format($$insert into payments(id,player_id,amount,paid_on,method) values(%L,%L,-10,'2026-11-05','Исправление')$$,pg_temp.id('old_negative'),pg_temp.id('playerA')),'unlinked historical correction unaffected');
reset role;
select is((select method from payments where id=pg_temp.id('r_cancel_race')),'Перевод','linked correction method matches original');
select is((select count(*)::int from payments where cancels=pg_temp.id('cancel_race')),1,'one linked negative only');
-- The shared history trigger is inherited from 0179. Caller temp table cannot
-- silently redirect its real audit; refuse the actual edit and keep no-op safe.
insert into snap select 'temp_audit_count',to_jsonb(count(*)) from public.audit_log where action='payment_correct';
select pg_temp.as_user(pg_temp.id('adminA'));
create temp table audit_log(actor_id uuid, action text, entity text, entity_id uuid, before jsonb, after jsonb);
select is(public.payment_set_method(pg_temp.id('free'),'Перевод','Перевод')->>'changed','false','temp audit collision does not change no-op');
select throws_ok(format($$select public.payment_set_method(%L,'Наличные','Перевод')$$,pg_temp.id('free')),'55000','payment history audit shadowed','temp audit collision refuses actual edit');
select is((select count(*)::int from pg_temp.audit_log),0,'forged audit remains untouched');
drop table pg_temp.audit_log;
reset role;
select is((select method from public.payments where id=pg_temp.id('free')),'Перевод','temp audit collision leaves method unchanged');
select is((select to_jsonb(count(*)) from public.audit_log where action='payment_correct'),(select v from snap where k='temp_audit_count'),'genuine audit count unchanged on refusal');
select pg_temp.as_user(pg_temp.id('adminA'));
select is(public.payment_set_method(pg_temp.id('free'),'Наличные','Перевод')->>'changed','true','drop temp audit allows ordinary real correction');
select is(public.payment_set_method(pg_temp.id('free'),'Перевод','Наличные')->>'changed','true','ordinary correction can restore method');
reset role;
select is((select count(*) from public.audit_log where action='payment_correct'),(select (v#>>'{}')::bigint+2 from snap where k='temp_audit_count'),'ordinary successful edits add genuine audit rows');
alter function public.payment_history_audit() set search_path=public,pg_temp;
select pg_temp.as_user(pg_temp.id('adminA'));
select throws_ok(format($$select payment_set_method(%L,'Наличные','Перевод')$$,pg_temp.id('free')),'55000','payment history audit not installed','changed audit function metadata refuses edit');
reset role;
alter function public.payment_history_audit() set search_path=public;
-- Dropped/conditional or replica-only audit cannot authorize an ordinary correction.
-- Отложенный триггер «Спасибо» (0437) не дает менять таблицу, пока его события ждут.
set constraints all immediate;
alter table public.payments enable replica trigger payments_history_audit;
select pg_temp.as_user(pg_temp.id('adminA'));
select throws_ok(format($$select payment_set_method(%L,'Наличные','Перевод')$$,pg_temp.id('free')),'55000','payment history audit not installed','replica-only audit refuses');
reset role;
alter table public.payments enable trigger payments_history_audit;
drop trigger payments_history_audit on public.payments;
create trigger payments_history_audit after update on public.payments for each row when (false) execute function public.payment_history_audit();
select pg_temp.as_user(pg_temp.id('adminA'));
select throws_ok(format($$select payment_set_method(%L,'Наличные','Перевод')$$,pg_temp.id('free')),'55000','payment history audit not installed','conditional fake audit refuses');
reset role;
drop trigger payments_history_audit on public.payments;
create trigger payments_history_audit after update on public.payments for each row execute function public.payment_history_audit();
select * from finish();
rollback;
