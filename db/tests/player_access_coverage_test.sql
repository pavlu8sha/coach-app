begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.k(n int) returns uuid language sql as $$
 select ('09010000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
 perform set_config('role','authenticated',true);
 perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.k(n),'role','authenticated')::text,true);
end $$;
insert into clubs(id,name) values(pg_temp.k(1),'A');
insert into clubs(id,name) values(pg_temp.k(2),'B');
insert into users(id,telegram_id,club_id,is_admin,chosen_role)
select pg_temp.k(n),90000+n,pg_temp.k(case when n=25 then 2 else 1 end),n in (20,25),
 case when n in (22,23,24) then 'child' end from generate_series(20,25) n;
insert into players(id,club_id,full_name,status)
select pg_temp.k(n),pg_temp.k(1),'Test '||n,'active' from generate_series(30,32) n;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
select pg_temp.k(n),pg_temp.k(21),'v1',now() from generate_series(30,32) n;
insert into child_codes(code,player_id,created_by,expires_at) values
 ('ABC123',pg_temp.k(30),pg_temp.k(21),now()+interval '1 day'),
 ('ABC124',pg_temp.k(31),pg_temp.k(21),now()-interval '1 day');
select ok(not has_function_privilege('anon','player_access_coverage()','execute'),'anonymous denied');
select ok(not has_function_privilege('service_role','player_access_coverage()','execute'),'service role denied');
select pg_temp.login(20);
select is(jsonb_path_query_array(player_access_coverage(),'$.players[*].child_active'),'[false,false,false]'::jsonb,'issued, expired and absent codes do not activate access');
select pg_temp.login(22);
select throws_ok('select player_access_coverage()','42501',null,'child denied');
select is(redeem_child_code('ABC123'),pg_temp.k(30),'child completes the real activation flow');
select pg_temp.login(21);
select throws_ok('select player_access_coverage()','42501',null,'parent denied');
select pg_temp.login(20);
select is(jsonb_path_query_array(player_access_coverage(),'$.players[*].child_active'),'[true,false,false]'::jsonb,'only confirmed access counts');
select is((player_access_coverage()->'players'->0)-'child_active',guardian_coverage()->'players'->0,'no user or code fields');
select pg_temp.login(25);
select is(player_access_coverage()->'players','[]'::jsonb,'other club isolated');
reset role;
update player_guardians set consent_revoked_at=now() where player_id=pg_temp.k(30);
select pg_temp.login(20);
select is(player_access_coverage()->'players'->0->>'child_active','false','revoked consent removes child access');
reset role;
update player_guardians set consent_revoked_at=null where player_id=pg_temp.k(30);
update users set club_id=pg_temp.k(2) where id=pg_temp.k(22);
select pg_temp.login(20);
select is(player_access_coverage()->'players'->0->>'child_active','false','foreign child profile ignored');
reset role;
update users set club_id=null, chosen_role=null where id=pg_temp.k(22);
select pg_temp.login(20);
select is(player_access_coverage()->'players'->0->>'child_active','false','incomplete profile ignored');
reset role;
update users set chosen_role='child' where id=pg_temp.k(22);
select pg_temp.login(20);
select is(player_access_coverage()->'players'->0->>'child_active','true','child with no explicit club can access linked card');
reset role;
delete from child_links where player_id=pg_temp.k(30);
select pg_temp.login(20);
select is(player_access_coverage()->'players'->0->>'child_active','false','used code without current link is ignored');
select * from finish();
rollback;
