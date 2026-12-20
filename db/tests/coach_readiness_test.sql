-- #911. Сверка и исходная матрица до переключения прав.
\set audit_sql `sed -e '/^[[:space:]]*--/d' -e 's/;[[:space:]]*$//' db/ops/readonly-coach-readiness-911.sql`
begin;
create extension if not exists pgtap;
select plan(33);
create function pg_temp.k(n integer) returns uuid language sql immutable as $$
  select ('91100000-0000-0000-0000-' || lpad(n::text,12,'0'))::uuid
$$;
insert into clubs(id,name) values (pg_temp.k(1),'A'),(pg_temp.k(2),'B');
insert into groups(id,club_id,name)
select pg_temp.k(i),pg_temp.k(case when i=15 then 2 else 1 end),'Test '||i
from generate_series(11,15) i;
insert into users(id,telegram_id,display_name,is_admin,club_id)
select pg_temp.k(i),911000+i,'Test',i=23,pg_temp.k(1) from generate_series(21,25) i;
insert into trainers(id,club_id,user_id,display_name,status)
select pg_temp.k(i),pg_temp.k(1),case when i<>36 then pg_temp.k(i-10) end,
       'Same name',case when i=34 then 'inactive' else 'active' end
from unnest(array[31,32,34,36]) i;
insert into trainer_groups(club_id,trainer_id,group_id,valid_from,valid_to,ended_at)
select pg_temp.k(1),pg_temp.k(t),pg_temp.k(g),d+b,d+e,case when e is not null then now() end
from (values (31,11,0,0),(31,12,-2,-1),(31,13,1,null),(31,14,0,null),
             (32,11,0,null),(34,11,0,0),(36,11,0,null)) a(t,g,b,e)
cross join (select (now() at time zone 'Asia/Tbilisi')::date d) day_of_check;
insert into coach_groups(user_id,group_id)
select pg_temp.k(u),pg_temp.k(g) from (values (21,11),(21,12),(24,11),(25,11),(25,15)) a(u,g);

create temp table audit_result as :audit_sql;
select is((select array_agg(finding order by group_id) from audit_result where user_id=pg_temp.k(21)),
  array['matched','missing_assignment','club_only','missing_permission'],'both boundaries, expired, future and missing grant');
select is((select finding from audit_result where user_id=pg_temp.k(22) and not club_coverage),
  'missing_permission','assignment alone');
select is((select finding from audit_result where trainer_id=pg_temp.k(36) and user_id is null),'unlinked','no account');
select is((select finding from audit_result where user_id=pg_temp.k(24) and explicit_access),'inactive','archived');
select is((select finding from audit_result where user_id=pg_temp.k(25) and group_id=pg_temp.k(11)),'missing_trainer','grant without registry');
select is((select finding from audit_result where user_id=pg_temp.k(25) and group_id=pg_temp.k(15)),'check_club','foreign grant');
select is((select count(*) from audit_result where user_id=pg_temp.k(21) and club_coverage),4::bigint,'only club A');

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.k(21)::text,true);
select ok(is_coach_of_group(pg_temp.k(11)),'direct group');
select ok(not is_coach_of_group(pg_temp.k(13)),'other group without direct grant');
-- Зафиксировано до смены политики. При её включении заменить ожидание на отказ.
select lives_ok('select * from group_roster_on_date(pg_temp.k(13),current_date)','baseline: same club roster');
select throws_ok('select * from group_roster_on_date(pg_temp.k(15),current_date)','42501','forbidden','other club');
select set_config('request.jwt.claim.sub',pg_temp.k(22)::text,true);
select ok(not is_any_coach(),'registry grants no role');
select throws_ok('select * from group_roster_on_date(pg_temp.k(11),current_date)','42501','forbidden','assignment grants no roster');
select set_config('request.jwt.claim.sub',pg_temp.k(23)::text,true);
select lives_ok('select * from group_roster_on_date(pg_temp.k(11),current_date)','admin own club');
select throws_ok('select * from group_roster_on_date(pg_temp.k(15),current_date)','42501','forbidden','admin other club');
reset role;
update users set chosen_role='child' where id=pg_temp.k(24);
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.k(21)::text,true);
select is(coach_workspace()->'rows',jsonb_build_array(jsonb_build_object('name','Test 11','start',(now() at time zone 'Asia/Tbilisi')::date,'end',(now() at time zone 'Asia/Tbilisi')::date)),'only own confirmed assignment');
select ok((coach_workspace()->>'review')::boolean,'mismatch warning');
select throws_ok('select coach_workspace(true)','42501','forbidden','coach cannot audit');
select set_config('request.jwt.claim.sub',pg_temp.k(22)::text,true);
select throws_ok('select coach_workspace()','42501','forbidden','no permission');
select set_config('request.jwt.claim.sub',pg_temp.k(24)::text,true);
select throws_ok('select coach_workspace()','42501','forbidden','child account');
select set_config('request.jwt.claim.sub',pg_temp.k(23)::text,true);
select ok(not (coach_workspace(true)::text like '%Test 15%'),'admin cannot see foreign club');
select ok(exists(select from jsonb_array_elements(coach_workspace(true)->'rows') r where r->>'finding'='unlinked'),'admin sees unlinked');
select set_config('request.jwt.claim.sub',pg_temp.k(25)::text,true);
select is(coach_workspace()->'rows','[]'::jsonb,'no registry, no assignments');
reset role;
-- A linked child remains excluded even before a child role is chosen.
insert into players(id,club_id,full_name,group_id) values (pg_temp.k(51),pg_temp.k(1),'Synthetic child',pg_temp.k(11));
insert into child_links(user_id,player_id) values (pg_temp.k(25),pg_temp.k(51));
insert into users(id,telegram_id,display_name,is_admin,club_id)
values (pg_temp.k(26),911026,'Other academy private name',true,pg_temp.k(2)),
       (pg_temp.k(27),911027,'No club',true,null);
insert into coach_groups(user_id,group_id) values (pg_temp.k(26),pg_temp.k(11));
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.k(25)::text,true);
select throws_ok('select coach_workspace()','42501','forbidden','linked child without chosen role');
select set_config('request.jwt.claim.sub',pg_temp.k(26)::text,true);
select throws_ok('select coach_workspace()','42501','forbidden','foreign academy permission does not authorize home coach view');
select is(coach_workspace(true)->'rows',
  jsonb_build_array(jsonb_build_object('name','Test 15','start',null,'end',null,'trainer',null,'finding','check_club')),
  'other academy admin sees local group discrepancy but not the foreign account');
select set_config('request.jwt.claim.sub',pg_temp.k(27)::text,true);
select throws_ok('select coach_workspace(true)','42501','club not determined','unassigned admin with multiple clubs');
select set_config('request.jwt.claim.sub',pg_temp.k(23)::text,true);
select ok(not (coach_workspace(true)::text like '%Other academy private name%'),'audit redacts foreign account display name');
select ok(not exists (
  select from jsonb_array_elements(coach_workspace(true)->'rows') row,
      lateral jsonb_object_keys(row) key
  where key not in ('name','start','end','trainer','finding')
),'admin result has only approved fields');
select ok(not has_table_privilege(current_user,'public.trainers','SELECT')
          and not has_table_privilege(current_user,'public.trainer_groups','SELECT'),'registry tables remain private');
select set_config('request.jwt.claim.sub','',true);
select throws_ok('select coach_workspace()','42501','forbidden','authenticated role without identity');
reset role;
select ok((select p.provolatile='s' and p.prosecdef and p.proconfig = array['search_path=""']
          from pg_proc p where p.oid='public.coach_workspace(boolean)'::regprocedure),'read-only function with isolated name resolution');
select ok(not has_function_privilege('anon','coach_workspace(boolean)','execute') and not has_function_privilege('service_role','coach_workspace(boolean)','execute'),'no public execution');
reset role;
select * from finish();
rollback;
