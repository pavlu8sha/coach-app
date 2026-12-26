-- #1429. Оплата, возврат и сторно заказа в двух клубах.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13690000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role',session_user,true);
  perform set_config('request.jwt.claims','',true);
end $$;

-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б); игроки 31, 33 (А).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1369011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1369012,pg_temp.uid(2),true,'Админ Б');
insert into players(id,club_id,full_name,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А','active'), (pg_temp.uid(33),pg_temp.uid(1),'Игрок А2','active');
insert into equipment_catalog(club_id,kit,price,valid_from) values
  (pg_temp.uid(1),'Форма',300,'2026-09-01'), (pg_temp.uid(2),'Форма',500,'2026-09-01');

-- Заказ клуба А с оплатой — от имени администратора А.
create temp table ids(k text primary key, id uuid) on commit drop;
grant all on ids to authenticated;
select pg_temp.login(11);
insert into ids select 'order', public.eq_create_order(pg_temp.uid(31), '[{"kit":"Форма"}]', null, null, false, null);
create function pg_temp.ord() returns uuid language sql as $$select id from ids where k='order'$$;
select is(public.eq_add_payment(pg_temp.ord(),100,null,'Наличные',pg_temp.uid(41)),100::numeric,
  '[public.eq_add_payment(uuid,numeric,date,text,uuid)] direct');
select is(public.eq_add_payment(pg_temp.ord(),50,null,'Наличные'),150::numeric,
  '[public.eq_add_payment(uuid,numeric,date,text,uuid)] legacy');
select pg_temp.logout();
insert into ids select 'payment',id from service_payments where ref_id=pg_temp.ord() and amount=50;
create function pg_temp.payment() returns uuid language sql as $$select id from ids where k='payment'$$;
select pg_temp.login(12);
select throws_ok($$select public.eq_add_payment(pg_temp.ord(),10,null,'Наличные',pg_temp.uid(42))$$,'42501',null,
  '[public.eq_add_payment(uuid,numeric,date,text,uuid)] cross-club');
select throws_ok($$select public.eq_refund(pg_temp.ord(),10,null,'Наличные','возврат',pg_temp.uid(43))$$,'42501',null,
  '[public.eq_refund(uuid,numeric,date,text,text,uuid)] cross-club');
select throws_ok($$select public.eq_reverse_payment(pg_temp.payment(),'ошибка',pg_temp.uid(44))$$,'42501',null,
  '[public.eq_reverse_payment(uuid,text,uuid)] cross-club');
select pg_temp.logout();
select is((select count(*) from service_payments where ref_id=pg_temp.ord()),2::bigint,'После отказов в журнале только две оплаты');
select pg_temp.login(11);
select is(public.eq_refund(pg_temp.ord(),20,null,'Наличные','возврат',pg_temp.uid(43)),130::numeric,
  '[public.eq_refund(uuid,numeric,date,text,text,uuid)] direct');
select is(public.eq_refund(pg_temp.ord(),10,null,'Наличные','возврат'),120::numeric,
  '[public.eq_refund(uuid,numeric,date,text,text,uuid)] legacy');
select is(public.eq_reverse_payment(pg_temp.payment(),'ошибка',pg_temp.uid(44)),70::numeric,
  '[public.eq_reverse_payment(uuid,text,uuid)] direct');
select is(public.eq_reverse_payment(pg_temp.payment(),'ошибка',pg_temp.uid(44)),70::numeric,'Повтор сторно с тем же ключом');
select throws_ok($$select public.eq_reverse_payment(pg_temp.payment(),'ошибка')$$,'22023','already reversed',
  '[public.eq_reverse_payment(uuid,text,uuid)] legacy');
select pg_temp.logout();
select is((select paid from equipment_orders where id=pg_temp.ord()),70::numeric,'Остаток оплаты');
select is((select sum(amount) from service_payments where ref_id=pg_temp.ord()),70::numeric,'Сумма журнала');
select * from finish();
rollback;
