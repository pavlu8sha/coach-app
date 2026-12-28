begin;
create extension if not exists pgtap;
select plan(36);
\ir visit_payments_1429.sql

create temp table cases(kind text primary key, fn text, sid uuid, player uuid, amount numeric) on commit drop;
insert into cases values
 ('individual','ind_set_paid',pg_temp.uid(41),pg_temp.uid(31),40),
 ('extra','extra_set_paid',pg_temp.uid(42),pg_temp.uid(31),25),
 ('visit','session_guest_set_paid',pg_temp.uid(51),pg_temp.uid(33),20),
 ('own_visit','own_visit_set_paid',pg_temp.uid(51),pg_temp.uid(31),15);
create temp view calls1429 as
select *,
 '[public.'||fn||'(uuid,uuid,boolean,text,'||case when kind='individual' then '' else 'numeric,' end||'date)] ' as label,
 format('select public.%I(%L,%L,true,%L,%scurrent_date)',fn,sid,player,'Наличные',
        case when kind='individual' then '' else amount||',' end) as pay,
 format('select public.%I(%L,%L,false)',fn,sid,player) as undo
from cases;
grant select on calls1429 to authenticated;

set local role authenticated;
select set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(12),'role','authenticated')::text,true);
select throws_ok(pay,'42501',null,label||'cross-club') from calls1429;
select set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(11),'role','authenticated')::text,true);
select lives_ok(pay,label||'direct') from calls1429;
select lives_ok(pay,kind||' повтор оплаты') from calls1429;
select set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(12),'role','authenticated')::text,true);
select throws_ok(undo,'42501',null,kind||' чужой администратор не отменяет оплату') from calls1429;
select set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(13),'role','authenticated')::text,true);
select throws_ok(undo,'42501',null,kind||' тренер не отменяет оплату') from calls1429;
reset role;
select is((select array_agg(p.amount) from service_payments p
           where p.ref_id=c.sid and p.player_id=c.player and p.kind=c.kind),
          array[c.amount],c.kind||' одна оплата на верную сумму') from cases c;

set local role authenticated;
select set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(11),'role','authenticated')::text,true);
select lives_ok(undo,label||'legacy') from calls1429;
select lives_ok(undo,kind||' повтор отмены') from calls1429;
reset role;
select ok((select count(*)=2 and sum(p.amount)=0 and count(p.cancels)=1
           from service_payments p where p.ref_id=c.sid and p.player_id=c.player and p.kind=c.kind),
          c.kind||' одна отмена и нулевой итог') from cases c;
select * from finish();
rollback;
