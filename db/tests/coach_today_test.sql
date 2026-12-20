begin;
insert into clubs(id,name) values
 ('10000000-0000-0000-0000-000000000001','A'), ('10000000-0000-0000-0000-000000000002','B');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 ('20000000-0000-0000-0000-000000000001',910001,'Admin A',true,'10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000002',910002,'Admin B',true,'10000000-0000-0000-0000-000000000002'),
 ('20000000-0000-0000-0000-000000000003',910003,'User A',false,'10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000004',910004,'Unknown',true,null);
insert into groups(id,club_id,name) values
 ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','U10'),
 ('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','U11'),
 ('30000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000002','U12');
create extension if not exists pgtap;
select plan(19);
select (now() at time zone 'Asia/Tbilisi')::date as d \gset
select id as g from groups where name='U10' \gset
select club_id as c from groups where id=:'g' \gset
select id as u from users where telegram_id=910003 \gset
insert into coach_groups(user_id,group_id) values (:'u',:'g');
insert into trainers(club_id,user_id,display_name) values (:'c',:'u','Test') returning id as t \gset
insert into trainer_groups(club_id,trainer_id,group_id,valid_from) values (:'c',:'t',:'g',date :'d'-6);
insert into weekly_schedule(group_id,weekday,starts_at) select id,extract(isodow from date :'d'),'23:59:59.999999' from groups;
insert into weekly_schedule(group_id,weekday,starts_at) values (:'g',extract(isodow from date :'d'-1),'10:00') returning id as slot \gset
insert into schedule_day_changes(group_id,day,slot_id,new_starts,new_location) values (:'g',date :'d'-1,:'slot','11:00','Pitch');
insert into players(club_id,group_id,full_name,joined_on) values (:'c',:'g','Test',date :'d'-5) returning id as pid \gset
update player_group_history set valid_from=date :'d'-5 where player_id=:'pid';
insert into matches(club_id,team,played_on,starts_at,lifecycle_status,opponent)
select :'c',team,date :'d'+1,now()+n*interval '1 hour',st,opp from (values
 ('U10',1,'cancelled','Cancelled'),('U11',2,'published','Other'),('U10',3,'published','Next'),('U10',4,'published','Later')) v(team,n,st,opp);
set local role authenticated;
select set_config('request.jwt.claim.sub',:'u',true);
select is(jsonb_array_length(coach_today('day')->'items'),2,'club only');
select is((select count(*) from jsonb_array_elements(coach_today('day')->'items') i where i->>'mine'='true'),1::bigint,'own only');
select ok(not exists(select from jsonb_array_elements(coach_today('day')->'items') i where i->>'name'='U11' and i->>'gid' is not null),'no foreign drilldown');
select is(coach_today('match')#>>'{items,0,opponent}','Next','nearest published match');
select is(coach_today('pending')#>>'{items,0,time}','11:00','changed time');
select is(coach_today('pending')#>>'{items,0,missing}','1','unmarked');
set local time zone 'America/Los_Angeles';
select is(coach_today('day')->>'day',(now() at time zone 'Asia/Tbilisi')::date::text,'club date irrespective of SQL session timezone');
select ok(not exists(select from jsonb_array_elements(coach_today('day')->'items') i
  where i->>'name'='U11' and (i->>'missing' is not null or i->>'total' is not null)),'other same-club group never has roster counts');
select ok(not exists(select from jsonb_array_elements(coach_today('pending')->'items') i
  where (i->>'day')::date not between (now() at time zone 'Asia/Tbilisi')::date-6 and (now() at time zone 'Asia/Tbilisi')::date),'pending window is seven club days');
select throws_ok($$select coach_today('not-a-block')$$,'22023','invalid block','unknown block produces safe error');
select set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',true);
select throws_ok($$select coach_today('day')$$,'42501','forbidden','other-club admin does not implicitly get coach dashboard');
select set_config('request.jwt.claim.sub',:'u',true);
reset role;
insert into sessions(group_id,starts_at,source_key) values (:'g',now()-interval '1 day','ATT|'||(date :'d'-1)) returning id as sid \gset
insert into attendance(session_id,player_id,status) values (:'sid',:'pid','absent');
select is(jsonb_array_length(coach_today('pending')->'items'),0,'absence closes');
delete from attendance where session_id=:'sid';
update schedule_day_changes set cancelled=true where slot_id=:'slot';
select is(jsonb_array_length(coach_today('pending')->'items'),0,'cancelled excluded');
insert into weekly_schedule(group_id,weekday,starts_at) values (:'g',extract(isodow from date :'d'),'13:00');
select ok(not exists(select from jsonb_array_elements(coach_today('day')->'items') i where i->>'gid' is not null),'ambiguous slots');
update trainers set status='inactive' where id=:'t';
select is(jsonb_array_length(coach_today('match')->'items'),0,'archived');
update users set chosen_role='child' where id=:'u';
select throws_ok($$select coach_today('day')$$,'42501','forbidden','child');
update users set chosen_role='parent' where id=:'u';
delete from coach_groups where user_id=:'u';
select throws_ok($$select coach_today('day')$$,'42501','forbidden','parent');
select ok(not has_function_privilege('anon','coach_today(text)','execute'),'anon');
select ok(not has_function_privilege('service_role','coach_today(text)','execute'),'service');
select * from finish();
rollback;
