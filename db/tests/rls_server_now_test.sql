-- 0358 (#887): scalar instant only; no information about users or clubs.
begin;
create extension if not exists pgtap;
select plan(14);
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists public.server_now();
\i db/migrations/0358_server_now.sql
select ok(to_regprocedure('public.server_now()') is not null, 'server_now() exists');
select ok((select not prosecdef and prorettype='timestamptz'::regtype and not proretset from pg_proc where oid=to_regprocedure('public.server_now()')), 'scalar security invoker');
select ok((select proconfig=array['search_path=""'] from pg_proc where oid=to_regprocedure('public.server_now()')), 'empty search_path');
select ok((select provolatile='v' from pg_proc where oid=to_regprocedure('public.server_now()')), 'volatile clock');
select ok(has_function_privilege('authenticated','public.server_now()','execute'),'authenticated allowed');
select ok(not has_function_privilege('anon','public.server_now()','execute'),'anon denied');
select ok(not has_function_privilege('service_role','public.server_now()','execute'),'service role denied');
select ok(not exists(select 1 from pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=to_regprocedure('public.server_now()') and a.privilege_type='EXECUTE' and (a.grantee=0 or (a.grantee<>p.proowner and a.is_grantable))), 'PUBLIC and grant option denied');
insert into public.clubs(id,name) values('00000000-0000-0000-0000-000000035801','Synthetic clock A'),('00000000-0000-0000-0000-000000035802','Synthetic clock B');
insert into public.users(id,telegram_id,display_name,is_admin,club_id,chosen_role) values
('00000000-0000-0000-0000-000000035811',35811,'Clock A',false,'00000000-0000-0000-0000-000000035801','coach'),
('00000000-0000-0000-0000-000000035812',35812,'Clock B',false,'00000000-0000-0000-0000-000000035802','parent');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000035811',true);
select ok(abs(extract(epoch from (public.server_now()-pg_catalog.clock_timestamp())))<5,'[public.server_now()] direct');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000035812',true);
select ok(abs(extract(epoch from (public.server_now()-pg_catalog.clock_timestamp())))<5,'[public.server_now()] cross-club');
set local time zone 'America/Los_Angeles';
select ok(abs(extract(epoch from (public.server_now()-pg_catalog.clock_timestamp())))<5,'timezone changes representation not instant');
reset role;
set local role anon;
select throws_ok($$select public.server_now()$$,'42501',null,'anon direct call denied');
reset role;
set local role service_role;
select throws_ok($$select public.server_now()$$,'42501',null,'service direct call denied');
reset role;
select is((select count(*)::int from public.users where id in ('00000000-0000-0000-0000-000000035811','00000000-0000-0000-0000-000000035812') and club_id in ('00000000-0000-0000-0000-000000035801','00000000-0000-0000-0000-000000035802')),2,'synthetic membership unchanged');
select * from finish();
rollback;
