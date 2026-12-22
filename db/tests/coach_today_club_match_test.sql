-- Only local synthetic clubs and matches. No real players, rosters, messages or payments.
begin;
create extension if not exists pgtap;
select plan(18);
insert into clubs(name) values ('A-test') returning id as a \gset
insert into clubs(name) values ('B-test') returning id as b \gset
insert into users(telegram_id,display_name,is_admin,club_id,chosen_role)
values(3540001,'Coach A',false,:'a','coach') returning id as coach \gset
insert into users(telegram_id,display_name,is_admin,club_id,chosen_role)
values(3540002,'Parent A',false,:'a','parent') returning id as parent \gset
insert into users(telegram_id,display_name,is_admin,club_id,chosen_role)
values(3540003,'Admin B',true,:'b','parent') returning id as admin \gset
insert into groups(club_id,name) values(:'a','U10-A') returning id as group_id \gset
-- The same authenticated coach even has an independent assignment in club B.
-- RLS alone allows reads there; dashboard selection must still use the resolved club A.
insert into groups(club_id,name) values(:'b','U14') returning id as other_group \gset
insert into coach_groups(user_id,group_id) values(:'coach',:'group_id'),(:'coach',:'other_group');
insert into trainers(club_id,user_id,display_name) values(:'a',:'coach','Coach A') returning id as trainer \gset
insert into trainer_groups(club_id,trainer_id,group_id,valid_from) values(:'a',:'trainer',:'group_id',(now() at time zone 'Asia/Tbilisi')::date-1);
insert into matches(club_id,team,played_on,starts_at,lifecycle_status,opponent,venue)
values(:'a','U10',current_date,now()+interval '4 hours','published','Own','Stadium') returning id as own \gset
insert into matches(id,club_id,team,played_on,starts_at,lifecycle_status,opponent,venue)
values('c0560000-0000-0000-0000-000000000002',:'a','U11',current_date,now()+interval '2 hours','published','Second tie','Park'),
      ('c0560000-0000-0000-0000-000000000001',:'a','U12',current_date,now()+interval '2 hours','published','First tie','Park');
insert into matches(club_id,team,played_on,starts_at,lifecycle_status,opponent,technical,goals_for,goals_against,cancelled_at) values
(:'a','U11',current_date,now()-interval '1 second','published','Past',false,null,null,null),
(:'a','U11',current_date,now()+interval '1 hour','draft','Draft',false,null,null,null),
(:'a','U11',current_date,now()+interval '1 hour','cancelled','Cancelled',false,null,null,now()),
(:'a','U11',current_date,now()+interval '1 hour','published','Technical',true,null,null,null),
(:'a','U11',current_date,now()+interval '1 hour','published','Scored',false,0,0,null),
(:'a','U11',current_date,now()+interval '1 hour','published','Revoked',false,null,null,now()),
(:'b','U10',current_date,now()+interval '1 hour','published','Other club',false,null,null,null);
set local role authenticated;
select set_config('request.jwt.claim.sub',:'coach',true);
set local time zone 'America/Los_Angeles';
select ok(public.is_coach_of_club(:'b'),'fixture has an additional club assignment');
select is(coach_today('match')#>>'{items,0,id}',:'own','personal match and openable ID unchanged');
select is(coach_today_club_match()#>>'{items,0,opponent}','First tie','club scope, status/time exclusions and stable tie order');
select is(jsonb_array_length(coach_today_club_match()->'items'),1,'exactly one summary');
select is((select string_agg(key,',' order by key) from jsonb_object_keys(coach_today_club_match()#>'{items,0}') k(key)),
          'day,opponent,team,time,venue','non-personal summary: no ID, roster, invitations, actions or private fields');
select is(coach_today_club_match()#>>'{items,0,day}',to_char((now()+interval '2 hours') at time zone 'Asia/Tbilisi','YYYY-MM-DD'),'club date');
select is(coach_today_club_match()#>>'{items,0,time}',to_char((now()+interval '2 hours') at time zone 'Asia/Tbilisi','HH24:MI'),'club time');
select is(coach_today_club_match()->'day',coach_today('match')->'day','same dashboard date');
reset role;
update matches set cancelled_at=now() where id in ('c0560000-0000-0000-0000-000000000001','c0560000-0000-0000-0000-000000000002');
set local role authenticated;
select is(coach_today_club_match()#>>'{items,0,id}',:'own','personal match still opens when it is first in club');
reset role;
delete from trainer_groups where trainer_id=:'trainer';
set local role authenticated;
select ok(not ((coach_today_club_match()#>'{items,0}') ? 'id'),'revoked team assignment never yields an actionable ID');
select is(coach_today('match')->'items','[]'::jsonb,'no personal match after assignment revoked');
reset role;
update matches set starts_at=now()-interval '1 day' where club_id=:'a';
set local role authenticated;
select is(coach_today_club_match()->'items','[]'::jsonb,'empty club not filled from other club');
select set_config('request.jwt.claim.sub',:'parent',true);
select throws_ok($$select coach_today_club_match()$$,'42501','forbidden','parent not a coach');
select set_config('request.jwt.claim.sub',:'admin',true);
select throws_ok($$select coach_today_club_match()$$,'42501','forbidden','admin without coach assignment denied');
reset role;
update users set chosen_role='child' where id=:'coach';
set local role authenticated;
select set_config('request.jwt.claim.sub',:'coach',true);
select throws_ok($$select coach_today_club_match()$$,'42501','forbidden','child even with an old coach assignment denied');
select ok(not has_function_privilege('anon','public.coach_today_club_match()','execute'),'unauthenticated cannot call');
select ok(not has_function_privilege('service_role','public.coach_today_club_match()','execute'),'service role not granted execute');
select ok((select not prosecdef and provolatile='s' from pg_proc where oid='public.coach_today_club_match()'::regprocedure),'stable invoker, no elevated accesses');
select * from finish();
rollback;
