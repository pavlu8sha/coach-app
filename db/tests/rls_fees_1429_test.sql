begin;
create extension if not exists pgtap;
select plan(27);
\ir fees_1429.sql

create temp table operations(seq int primary key, signature text, stmt text) on commit drop;
insert into operations values
(1,'camp_pay(uuid,numeric,text,date,text,text)',
 $$select camp_pay(pg_temp.uid(61),50,'payment',current_date,'Наличные',null)$$),
(2,'camp_pay(uuid,numeric,text,date,text,text,uuid)',
 $$select camp_pay(pg_temp.uid(61),40,'payment',current_date,'Наличные',null,pg_temp.uid(91))$$),
(3,'camp_refund(uuid,numeric,date,text,uuid,text)',
 $$select camp_refund(pg_temp.uid(61),20,current_date,null,pg_temp.uid(92),'Наличные')$$),
(4,'event_pay(uuid,uuid[],numeric,date,text,text)',
 $$select event_pay(pg_temp.uid(41),array[pg_temp.uid(31)],10,current_date,'Наличные',null)$$),
(5,'event_pay_req(uuid,uuid,uuid[],numeric,date,text,text)',
 $$select event_pay_req(pg_temp.uid(93),pg_temp.uid(41),array[pg_temp.uid(31)],15,current_date,'Наличные',null)$$),
(6,'camp_cancel_payment(uuid)', $$select camp_cancel_payment(pg_temp.uid(83))$$),
(7,'event_cancel_payment(uuid)', $$select event_cancel_payment(pg_temp.uid(82))$$),
(8,'match_cancel_payment(uuid)', $$select match_cancel_payment(pg_temp.uid(81))$$);
grant select on operations to authenticated;
set local role authenticated;
select set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(12),'role','authenticated')::text,true);
select throws_ok(stmt,'42501',null,'[public.'||signature||'] cross-club') from operations order by seq;

select set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(11),'role','authenticated')::text,true);
select lives_ok(stmt,'[public.'||signature||'] direct') from operations order by seq;
-- Сбор отклоняет дубль без ключа, турнир допускает вторую оплату. Повтор с ключом идемпотентен.
select throws_ok(stmt,'22023','duplicate payment','[public.'||signature||'] legacy') from operations where seq=1;
select lives_ok(stmt,'[public.'||signature||'] legacy') from operations where seq between 2 and 5 order by seq;
select throws_ok(stmt,case when seq=6 then '23505' else '22023' end,
 case when seq=6 then 'already cancelled' else 'not cancellable' end,
 '[public.'||signature||'] legacy') from operations where seq>5 order by seq;
reset role;
select is((select sum(amount) from camp_payments where participant_id=pg_temp.uid(61)),70::numeric,'Сбор после возврата и отмены');
select is((select sum(amount) from tournament_payments where tournament_id=pg_temp.uid(41)),35::numeric,'Турнир после отмены');
select is((select sum(amount) from match_payments where match_id=pg_temp.uid(71)),0::numeric,'Матч после отмены');
select * from finish();
rollback;
