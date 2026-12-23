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
insert into users(id,telegram_id,is_admin,club_id) values(pg_temp.k(25),90025,true,null);
update users set club_id=null where id=pg_temp.k(25); -- 0363: пока клуб один, триггер ставит его сам
select pg_temp.login(25);
select throws_ok('select guardian_coverage()','42501',null,'sole club does not authorize an unconfirmed admin');
reset role;
delete from users where id=pg_temp.k(25);
insert into clubs(id,name) values(pg_temp.k(2),'B');
insert into groups(id,name,club_id) select pg_temp.k(n),'Group '||n,pg_temp.k(case when n=13 then 2 else 1 end)
 from generate_series(10,13) n;
insert into users(id,telegram_id,is_admin,club_id) select pg_temp.k(n),90000+n,n in (20,25,26),
 case when n=25 then null when n=26 then pg_temp.k(2) else pg_temp.k(1) end from generate_series(20,27) n;
update users set chosen_role = 'child' where id = pg_temp.k(27);
insert into coach_groups(user_id,group_id) values(pg_temp.k(23),pg_temp.k(10));
insert into players(id,full_name,club_id,group_id,status) select pg_temp.k(n),'Player '||n,
 pg_temp.k(case when n=38 then 2 else 1 end),case when n=35 then null when n=38 then pg_temp.k(13) else pg_temp.k(10) end,
 case when n=36 then 'paused' when n=37 then 'inactive' else 'active' end from generate_series(30,38) n;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at,consent_revoked_at)
select pg_temp.k(p),pg_temp.k(u),'v1',now(),case when p=31 then now() end from (values (30,21),(30,22),(31,21),(35,21),(36,22)) x(p,u);
insert into link_requests(player_id,user_id,status) select pg_temp.k(p),pg_temp.k(22),s
 from (values(32,'pending'),(33,'rejected'),(34,'pending')) x(p,s);
delete from link_requests where player_id=pg_temp.k(34);

insert into users(id,telegram_id,is_admin,club_id) values(pg_temp.k(28),90028,false,null),(pg_temp.k(29),90029,false,pg_temp.k(2));
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values
  (pg_temp.k(34),pg_temp.k(28),'v1',now()),(pg_temp.k(33),pg_temp.k(29),'v1',now());

select ok(not has_function_privilege('anon','guardian_coverage()','execute'),'anon denied');
select ok(not has_function_privilege('service_role','guardian_coverage()','execute'),'service role has no execute grant');
select pg_temp.login(27);
select throws_ok('select guardian_coverage()','42501',null,'child denied');
select pg_temp.login(21);
select throws_ok('select guardian_coverage()','42501',null,'parent denied');
select pg_temp.login(23);
select throws_ok('select guardian_coverage()','42501',null,'coach denied');
select pg_temp.login(24);
select throws_ok('select guardian_coverage()','42501',null,'guest denied');
select pg_temp.login(25);
select throws_ok('select guardian_coverage()','42501',null,'unconfirmed admin denied');
select pg_temp.login(20);
select is(jsonb_array_length(guardian_coverage()->'groups'),3,'includes empty groups, excludes other club');
select is(jsonb_array_length(guardian_coverage()->'players'),6,'only active players in this club; unlinked accounts do not create players');
select is((select string_agg(k,',' order by k) from jsonb_object_keys(guardian_coverage()) k),
 'groups,players','only count inputs; no account inventory or child activation');
select is((select string_agg(p->>'name',',' order by p->>'name') from jsonb_array_elements(guardian_coverage()->'players') p
 where (p->>'linked')::boolean),'Player 30,Player 34,Player 35','two parents count once, null-club guardian counts, foreign, revoked, pending and rejected do not count');
select is(guardian_coverage()->'players'->5->'group_id','null'::jsonb,'ungrouped retained');
select is((select string_agg(k,',' order by k) from jsonb_object_keys(guardian_coverage()->'players'->0) k),
 'group_id,id,linked,name','no parent details');
reset role;
update players set group_id=pg_temp.k(11) where id=pg_temp.k(30);
select pg_temp.login(20);
select is(guardian_coverage()->'players'->0->>'group_id',pg_temp.k(11)::text,'transfer reflected');
select pg_temp.login(26);
select is(jsonb_array_length(guardian_coverage()->'players'),1,'second club sees only its roster');
reset role;
insert into players(club_id,full_name) select pg_temp.k(1),'Row '||n from generate_series(1,1001) n;
select pg_temp.login(20);
select is(jsonb_array_length(guardian_coverage()->'players'),1007,'no 1000-row truncation');
reset role;
select set_config('request.jwt.claims','',true);
insert into club_settings(club_id,key,scope,value) values(pg_temp.k(1),'consent.mode','','all');
insert into consent_doc_versions(id,consent_type,version,effective_from)
values(pg_temp.k(40),'data_processing','coverage-test',now()-interval '1 day');
select pg_temp.login(20);
select is_empty($$select from jsonb_array_elements(guardian_coverage()->'players') p
 where (p->>'linked')::boolean$$,'new consent model ignores legacy links without consent');
select pg_temp.login(21);
select accept_consent(pg_temp.k(30),'data_processing',pg_temp.k(40));
select pg_temp.login(20);
select is((select count(*) from jsonb_array_elements(guardian_coverage()->'players') p
 where (p->>'linked')::boolean),1::bigint,'one valid consent is sufficient');
select * from finish();
rollback;
