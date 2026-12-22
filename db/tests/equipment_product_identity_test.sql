-- 0405 foundation. Isolated fixture; no production data or images.
begin;
create extension if not exists pgtap;
select plan(25);

insert into public.clubs (id, name) values
 ('00000000-0000-0000-0000-000000004051', 'Synthetic 0405 A'),
 ('00000000-0000-0000-0000-000000004052', 'Synthetic 0405 B');
insert into public.users (id, telegram_id, display_name, is_admin, club_id) values
 ('00000000-0000-0000-0000-000000004053', 398003, 'Synthetic admin', true, '00000000-0000-0000-0000-000000004051'),
 ('00000000-0000-0000-0000-000000004054', 398004, 'Synthetic user', false, '00000000-0000-0000-0000-000000004051');

select ok(not has_table_privilege('anon','public.equipment_products','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  and not has_table_privilege('authenticated','public.equipment_products','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  and not has_table_privilege('service_role','public.equipment_products','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), 'private table: no client grants');
select ok((select relrowsecurity from pg_class where oid='public.equipment_products'::regclass)
  and not exists(select 1 from pg_policy where polrelid='public.equipment_products'::regclass), '[public.equipment_products] rls');
select ok(not has_function_privilege('anon','public.equipment_product_identity_sync()','execute')
  and not has_function_privilege('authenticated','public.equipment_product_identity_sync()','execute')
  and not has_function_privilege('service_role','public.equipment_product_identity_sync()','execute'), 'trigger cannot be invoked by clients');
select ok((select prosecdef and proconfig = array['search_path=""']
  from pg_proc where oid='public.equipment_product_identity_sync()'::regprocedure), 'private trigger fixed search_path');

insert into public.equipment_catalog (id,club_id,kit,price,valid_from) values
 ('00000000-0000-0000-0000-000000004055','00000000-0000-0000-0000-000000004051','Synthetic cap',20,'2026-01-01'),
 ('00000000-0000-0000-0000-000000004056','00000000-0000-0000-0000-000000004051','Synthetic cap',25,'2027-01-01'),
 ('00000000-0000-0000-0000-000000004057','00000000-0000-0000-0000-000000004052','Synthetic cap',50,'2026-01-01'),
 ('00000000-0000-0000-0000-000000004058','00000000-0000-0000-0000-000000004051',' Synthetic cap ',30,'2026-01-01');
create temp table product_snapshot as select id,club_id,catalog_key from public.equipment_products
  where club_id in ('00000000-0000-0000-0000-000000004051','00000000-0000-0000-0000-000000004052');
select is((select count(*) from product_snapshot),3::bigint,'one identity per exact legacy key and club');
select is((select count(distinct id) from product_snapshot where catalog_key='Synthetic cap'),2::bigint,'same key in two clubs has different UUIDs');
select is((select count(*) from public.equipment_products where club_id='00000000-0000-0000-0000-000000004051' and catalog_key='Synthetic cap'),1::bigint,'two dated prices share one product');
select is((select count(*) from public.equipment_products where club_id='00000000-0000-0000-0000-000000004051' and catalog_key=' Synthetic cap '),1::bigint,'historical key not normalized');
select is((select count(*) from public.equipment_catalog where id in ('00000000-0000-0000-0000-000000004055','00000000-0000-0000-0000-000000004056','00000000-0000-0000-0000-000000004057','00000000-0000-0000-0000-000000004058')),4::bigint,'price rows unchanged');
select is((select price from public.equipment_catalog where id='00000000-0000-0000-0000-000000004055'),20::numeric,'price preserved');
update public.equipment_catalog set price=22 where id='00000000-0000-0000-0000-000000004055';
select is((select id from public.equipment_products where club_id='00000000-0000-0000-0000-000000004051' and catalog_key='Synthetic cap'),
 (select id from product_snapshot where club_id='00000000-0000-0000-0000-000000004051' and catalog_key='Synthetic cap'),'price-only update preserves UUID');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000004053","role":"authenticated"}',true);
select lives_ok($$insert into public.equipment_catalog(id,club_id,kit,price,valid_from) values ('00000000-0000-0000-0000-000000004059','00000000-0000-0000-0000-000000004051','Synthetic new',18,'2026-01-01')$$,'legacy admin insert remains permitted');
select throws_ok('select * from public.equipment_products','42501',null,'admin cannot read private table directly');
reset role;
select is((select count(*) from public.equipment_products where club_id='00000000-0000-0000-0000-000000004051' and catalog_key='Synthetic new'),1::bigint,'admin insert creates internal identity');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000004054","role":"authenticated"}',true);
select lives_ok($$select kit from public.equipment_catalog where id='00000000-0000-0000-0000-000000004055'$$,'legacy read remains permitted');
select throws_ok($$insert into public.equipment_catalog(club_id,kit,price,valid_from) values ('00000000-0000-0000-0000-000000004051','Synthetic forbidden',18,'2026-01-01')$$,'42501',null,'[public.equipment_catalog] rls');
select throws_ok($$select * from public.equipment_products$$,'42501',null,'non-admin cannot read private table');
reset role;
select is((select count(*) from public.equipment_products where catalog_key='Synthetic forbidden'),0::bigint,'denied write creates no product');
-- Direct legacy edits of key or club are not a product rename. They create/resolve
-- an identity for the new exact pair; old UUID never moves to the other club.
create temp table new_snapshot as select id from public.equipment_products
 where club_id='00000000-0000-0000-0000-000000004051' and catalog_key='Synthetic new';
update public.equipment_catalog set kit='Synthetic renamed legacy'
 where id='00000000-0000-0000-0000-000000004059';
select is((select id from public.equipment_products where club_id='00000000-0000-0000-0000-000000004051' and catalog_key='Synthetic new'),
 (select id from new_snapshot),'legacy key change does not rewrite old identity');
select isnt((select id from public.equipment_products where club_id='00000000-0000-0000-0000-000000004051' and catalog_key='Synthetic renamed legacy'),
 (select id from new_snapshot),'changed legacy key resolves a distinct product');
update public.equipment_catalog set club_id='00000000-0000-0000-0000-000000004052'
 where id='00000000-0000-0000-0000-000000004059';
select isnt((select id from public.equipment_products where club_id='00000000-0000-0000-0000-000000004052' and catalog_key='Synthetic renamed legacy'),
 (select id from public.equipment_products where club_id='00000000-0000-0000-0000-000000004051' and catalog_key='Synthetic renamed legacy'),'legacy club change never reuses foreign UUID');
select is((select count(*) from public.equipment_catalog where id='00000000-0000-0000-0000-000000004059' and club_id='00000000-0000-0000-0000-000000004052' and kit='Synthetic renamed legacy'),1::bigint,'legacy price row remains same id across direct edit');
-- Contract evidence: enforce the new mapping's unique club/key constraint and actual FK.
select throws_ok($$insert into public.equipment_products(club_id,catalog_key)
 values ('00000000-0000-0000-0000-000000004051','Synthetic cap')$$,'23505',null,'[public.equipment_products] constraint');
select throws_ok($$insert into public.equipment_products(club_id,catalog_key)
 values ('00000000-0000-0000-0000-000000004099','Synthetic missing club')$$,'23503',null,'product mapping rejects missing club');
-- The original catalog primary key still rejects a duplicate; the new trigger cannot change that behavior.
select throws_ok($$insert into public.equipment_catalog(id,club_id,kit,price,valid_from) values
 ('00000000-0000-0000-0000-000000004055','00000000-0000-0000-0000-000000004051','Synthetic collision',99,'2030-01-01')$$,
 '23505',null,'[public.equipment_catalog] constraint');
select * from finish();
rollback;
