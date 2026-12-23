-- 0427: scoped equipment identity, all fixtures are synthetic and rolled back.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.eid(s text) returns uuid language sql immutable as $$ select md5('0427-'||s)::uuid $$;
create function pg_temp.login(s text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub',pg_temp.eid(s),'role','authenticated')::text,true);
end;
$$;
create temp table iday on commit drop as select (statement_timestamp() at time zone 'Asia/Tbilisi')::date as d;
grant select on iday to authenticated;
insert into public.clubs(id,name) select pg_temp.eid(s),'0427 '||s from unnest(array['a','b']) s;
insert into public.users(id,club_id,telegram_id,display_name,is_admin)
select pg_temp.eid(s), case when s='nulladmin' then null when s in ('adminb','parentb') then pg_temp.eid('b') else pg_temp.eid('a') end,
  427100+row_number() over(order by s),'0427 '||s,s in ('admina','adminb','nulladmin')
from unnest(array['admina','adminb','nulladmin','parenta','parentb','unlinked','coach','child','local','owner','revoked']) s;
update public.users set chosen_role='coach' where id=pg_temp.eid('coach');
update public.users set chosen_role='child' where id=pg_temp.eid('child');
insert into public.location_admins(user_id,location) values(pg_temp.eid('local'),'0427 loc');
insert into owner_private.grants(user_id,club_id,role) values(pg_temp.eid('owner'),pg_temp.eid('a'),'owner');
insert into public.players(id,club_id,full_name,status)
select pg_temp.eid(s),case when s='pb' then pg_temp.eid('b') else pg_temp.eid('a') end,'0427 '||s,case when s='inactive' then 'inactive' else 'active' end
from unnest(array['pa','pb','inactive','unrelated','revokedp']) s;
insert into public.player_guardians(user_id,player_id,consent_version,consent_given_at,consent_revoked_at)
values (pg_temp.eid('parenta'),pg_temp.eid('pa'),'test',now(),null),
       (pg_temp.eid('parenta'),pg_temp.eid('inactive'),'test',now(),null),
       (pg_temp.eid('parenta'),pg_temp.eid('pb'),'test',now(),null),
       (pg_temp.eid('parentb'),pg_temp.eid('pb'),'test',now(),null),
       (pg_temp.eid('revoked'),pg_temp.eid('revokedp'),'test',now(),now());
insert into public.equipment_catalog(id,club_id,kit,price,valid_from)
select pg_temp.eid(x.name),pg_temp.eid(x.club),x.kit,x.price,iday.d+x.days_delta
from iday cross join (values ('old','a','Same',20,-2),('current','a','Same',25,0),
 ('future','a','Same',35,1),('foreign','b','Same',50,0),('distinct','a',' Same ',28,0),
 ('onlyfuture','a','Future',99,1),('retired','a','Retired',10,-1)) x(name,club,kit,price,days_delta);
delete from public.equipment_catalog where id=pg_temp.eid('retired');
create temp table bridge_ids on commit drop as select club_id,catalog_key,id from public.equipment_products where club_id in (pg_temp.eid('a'),pg_temp.eid('b'));
grant select on bridge_ids to authenticated;
create temp table bridge_baseline on commit drop as
select md5(jsonb_build_array(
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_products t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_catalog t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_orders t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_order_lines t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_sizes t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.service_payments t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.audit_log t)
)::text) as digest;
select ok(not has_function_privilege('anon','public.equipment_catalog_identity(uuid,uuid)','execute'),'anonymous denied');
select ok(not has_function_privilege('service_role','public.equipment_catalog_identity(uuid,uuid)','execute'),'service denied');
select ok(to_regprocedure('public.equipment_catalog_identity()') is null,'no legacy endpoint');
select ok(to_regprocedure('public.equipment_catalog_identity(uuid)') is null,'both arguments required');
select ok(not has_table_privilege('authenticated','public.equipment_products','select'),'identity table remains closed');
set local role authenticated;
select pg_temp.login('admina');
select is(public.equipment_catalog_identity(pg_temp.eid('a'),null)->>'club_id',pg_temp.eid('a')::text,'[public.equipment_catalog_identity(uuid,uuid)] direct');
select is(public.equipment_catalog_identity(pg_temp.eid('a'),null)->'player_id','null'::jsonb,'admin scope attested');
select is(public.equipment_catalog_identity(pg_temp.eid('a'),null)->>'catalog_on',(select d::text from iday),'club date uses Tbilisi');
select is(jsonb_array_length(public.equipment_catalog_identity(pg_temp.eid('a'),null)->'rows'),2,'future-only and retired excluded; exact whitespace key remains distinct');
select is((select item->>'product_id' from jsonb_array_elements(public.equipment_catalog_identity(pg_temp.eid('a'),null)->'rows') item where item->>'catalog_key'='Same'),
 (select id::text from bridge_ids where club_id=pg_temp.eid('a') and catalog_key='Same'),'stable identity, not price row UUID');
select is((select item->>'price_row_id' from jsonb_array_elements(public.equipment_catalog_identity(pg_temp.eid('a'),null)->'rows') item where item->>'catalog_key'='Same'),
 pg_temp.eid('current')::text,'latest valid dated price, not future');
select is((select item->>'price' from jsonb_array_elements(public.equipment_catalog_identity(pg_temp.eid('a'),null)->'rows') item where item->>'catalog_key'='Same')::numeric,25::numeric,'price evidence from same row');
select is((select array_agg(k order by k) from jsonb_object_keys(public.equipment_catalog_identity(pg_temp.eid('a'),null)) k),array['catalog_on','club_id','player_id','rows'],'minimal envelope');
select is((select array_agg(k order by k) from jsonb_object_keys(public.equipment_catalog_identity(pg_temp.eid('a'),null)->'rows'->0) k),array['catalog_key','price','price_row_id','product_id','valid_from'],'minimal row');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('b'),null)$$,'42501','forbidden','[public.equipment_catalog_identity(uuid,uuid)] cross-club denial');
select throws_ok($$select public.equipment_catalog_identity(null,null)$$,'42501','forbidden','null expected club denied');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),pg_temp.eid('pa'))$$,'42501','forbidden','admin not guardian cannot use parent path');
select pg_temp.login('adminb');
select is((public.equipment_catalog_identity(pg_temp.eid('b'),null)->'rows'->0)->>'product_id',
 (select id::text from bridge_ids where club_id=pg_temp.eid('b') and catalog_key='Same'),'[public.equipment_catalog_identity(uuid,uuid)] cross-club');
select is(jsonb_array_length(public.equipment_catalog_identity(pg_temp.eid('b'),null)->'rows'),1,'club B same key has its own UUID');
select pg_temp.login('nulladmin');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),null)$$,'42501','forbidden','unconfirmed admin denied');
select pg_temp.login('parenta');
select is(public.equipment_catalog_identity(pg_temp.eid('a'),pg_temp.eid('pa'))->>'player_id',pg_temp.eid('pa')::text,'own consented active child attested');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('b'),pg_temp.eid('pb'))$$,'42501','forbidden','foreign child even with historical link denied');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),pg_temp.eid('pb'))$$,'42501','forbidden','foreign child not relabeled as A');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),pg_temp.eid('inactive'))$$,'42501','forbidden','inactive child denied');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),pg_temp.eid('unrelated'))$$,'42501','forbidden','unrelated child denied');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),null)$$,'42501','forbidden','parent cannot use admin branch');
create temp table player_guardians(fake int);
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),pg_temp.eid('pa'))$$,'55000','equipment identity temporary shadow','legacy helper shadow rejected');
drop table pg_temp.player_guardians;
select pg_temp.login('revoked');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),pg_temp.eid('revokedp'))$$,'42501','forbidden','revoked consent denied');
select pg_temp.login('unlinked');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),pg_temp.eid('pa'))$$,'42501','forbidden','unlinked parent denied');
select pg_temp.login('coach');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),null)$$,'42501','forbidden','coach not catalog admin');
select pg_temp.login('child');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),null)$$,'42501','forbidden','child not catalog admin');
select pg_temp.login('local');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),null)$$,'42501','forbidden','location admin not global catalog admin');
select pg_temp.login('owner');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),null)$$,'42501','forbidden','owner grant alone is not catalog admin right');
select pg_temp.login('missing');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),null)$$,'42501','forbidden','unknown profile denied');
reset role;
update public.users set club_id=pg_temp.eid('b') where id=pg_temp.eid('admina');
set local role authenticated; select pg_temp.login('admina');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),null)$$,'42501','forbidden','same UID moved B cannot use stale A');
select is(public.equipment_catalog_identity(pg_temp.eid('b'),null)->>'club_id',pg_temp.eid('b')::text,'same UID moved B attested');
reset role;
update public.users set club_id=pg_temp.eid('a') where id=pg_temp.eid('admina');
set local role authenticated; select pg_temp.login('admina');
select is(public.equipment_catalog_identity(pg_temp.eid('a'),null)->>'club_id',pg_temp.eid('a')::text,'same UID moved back A attested');
reset role;
select is((select digest from bridge_baseline),md5(jsonb_build_array(
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_products t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_catalog t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_orders t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_order_lines t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.equipment_sizes t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.service_payments t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.audit_log t)
)::text),'no product, price, size, order, payment or audit writes');
delete from public.equipment_products where club_id=pg_temp.eid('a') and catalog_key='Same';
set local role authenticated; select pg_temp.login('admina');
select throws_ok($$select public.equipment_catalog_identity(pg_temp.eid('a'),null)$$,'55000','equipment identity incomplete','missing mapping refuses partial identity association');
reset role;
select * from finish();
rollback;
