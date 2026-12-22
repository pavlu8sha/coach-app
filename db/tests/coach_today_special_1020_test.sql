begin;
create extension if not exists pgtap;
select plan(21);

insert into public.clubs(id,name) values
 ('02010000-0000-0000-0000-000000000001','Synthetic A'), ('02010000-0000-0000-0000-000000000002','Synthetic B');
insert into public.users(id,telegram_id,display_name,is_admin,club_id) values
 ('02020000-0000-0000-0000-000000000001',192001,'Synthetic Coach',false,'02010000-0000-0000-0000-000000000001');
insert into public.groups(id,club_id,name,location) values
 ('02030000-0000-0000-0000-000000000001','02010000-0000-0000-0000-000000000001','Mine','Ground'),
 ('02030000-0000-0000-0000-000000000002','02010000-0000-0000-0000-000000000001','Same club','Other pitch'),
 ('02030000-0000-0000-0000-000000000003','02010000-0000-0000-0000-000000000002','Other club','Other pitch');
select (now() at time zone 'Asia/Tbilisi')::date as d \gset
select id as g, club_id as c from public.groups where name='Mine' \gset
select id as other from public.groups where name='Same club' \gset
select id as foreign_group from public.groups where name='Other club' \gset
select id as u from public.users where telegram_id=192001 \gset
insert into public.coach_groups(user_id,group_id) values (:'u',:'g');
insert into public.trainers(club_id,user_id,display_name) values (:'c',:'u','Synthetic Coach') returning id as t \gset
insert into public.trainer_groups(club_id,trainer_id,group_id,valid_from) values (:'c',:'t',:'g',date :'d'-6);
insert into public.weekly_schedule(group_id,weekday,starts_at) values
  (:'g',extract(isodow from date :'d'),'09:00'),
  (:'g',extract(isodow from date :'d'),'15:00'),
  (:'g',extract(isodow from date :'d'-1),'14:00'),
  (:'g',extract(isodow from date :'d'-3),'17:00'),
  (:'other',extract(isodow from date :'d'),'16:00');
insert into public.players(club_id,group_id,full_name,joined_on)
values (:'c',:'g','Synthetic Athlete A',date :'d'-6) returning id as p \gset
update public.player_group_history set valid_from=date :'d'-6 where player_id=:'p';
insert into public.matches(club_id,team,opponent,played_on,starts_at,lifecycle_status)
values (:'c','Mine','Synthetic match',date :'d'+1,now()+interval '1 days','published');

-- One ordinary journal and one of two special journals are completed on the same day.
set local role authenticated;
select set_config('request.jwt.claim.sub',:'u',true);
select public.open_session(:'g',date :'d'-1) as regular \gset
select public.session_special_open(:'g',date :'d'-1,time '10:00','moved',:'d') as moved \gset
select public.session_special_open(:'g',date :'d'-1,time '11:00','unscheduled',null) as extra \gset
select public.session_special_open(:'g',date :'d',time '00:00','moved',date :'d'-3) as target \gset
select public.session_special_open(:'g',date :'d'-1,time '12:00','unscheduled',null) as open_extra \gset
select public.session_special_open(:'g',date :'d',time '23:59:59.999999','unscheduled',null) as future \gset
reset role;
insert into public.attendance(session_id,player_id,status) values (:'regular',:'p','present'), (:'extra',:'p','absent');

-- Independent same-/other-club fixtures: no staff login or app activity for them.
insert into public.sessions(group_id,starts_at,kind,class,source_key)
select gid,(date :'d'+time '13:00') at time zone 'Asia/Tbilisi','training','unscheduled','ATT|'||date :'d'||'|unscheduled|1300'
from (values (:'other'::uuid),(:'foreign_group'::uuid)) as groups(gid);

set local role authenticated;
select set_config('request.jwt.claim.sub',:'u',true);
set local time zone 'America/Los_Angeles';
select is(public.coach_today_schedule('day')->>'day',:'d','[public.coach_today_schedule(text)] direct');
select is((select item->>'to_day' from jsonb_array_elements(public.coach_today_schedule('day')->'items') as i(item)
 where item->>'slot_kind'='moved-source'),(date :'d'-1)::text,'move marks its source with target date');
select is((select item->>'to_time' from jsonb_array_elements(public.coach_today_schedule('day')->'items') as i(item)
 where item->>'slot_kind'='moved-source'),'10:00','move source points to actual target time');
select ok(not exists(select from jsonb_array_elements(public.coach_today_schedule('day')->'items') as i(item)
 where item->>'slot_kind'='moved-source' and (item->>'gid' is not null or item ? 'source_key')),'source has no attendance control');
select ok(exists(select from jsonb_array_elements(public.coach_today_schedule('day')->'items') as i(item)
 where item->>'name'='Mine' and item->>'time'='15:00' and item->>'ambiguous'='true' and item->>'gid' is null),
 'additional ordinary slot stays an ambiguous summary, not a second journal');
select ok(not exists(select from jsonb_array_elements(public.coach_today_schedule('pending')->'items') as i(item)
 where item->>'slot_kind'='moved-source' or (item->>'day'=:'d' and item->>'time'='15:00')),
 'no pending regular action when that day was moved');
select ok(exists(select from jsonb_array_elements(public.coach_today_schedule('day')->'items') as i(item)
 where item->>'slot_kind'='moved' and item->>'from_day'=(date :'d'-3)::text and item->>'time'='00:00'),
 'actual target also appears on its destination day');
select is((select item->>'source_key' from jsonb_array_elements(public.coach_today_schedule('pending')->'items') as i(item)
 where item->>'day'=(date :'d'-1)::text and item->>'slot_kind'='moved'),
 'ATT|'||(date :'d'-1)::text||'|moved|1000|'||date :'d','pending points to its specific regular-day sibling key');
select is((select item->>'missing' from jsonb_array_elements(public.coach_today_schedule('pending')->'items') as i(item)
 where item->>'day'=(date :'d'-1)::text and item->>'slot_kind'='moved'),'1',
 'attendance in same-day regular and unscheduled journals does not close the moved journal');
select ok(not exists(select from jsonb_array_elements(public.coach_today_schedule('pending')->'items') as i(item)
 where item->>'day'=(date :'d'-1)::text and (item->>'time' in ('11:00','14:00'))),'completed regular and special each leave pending');
select ok(exists(select from jsonb_array_elements(public.coach_today_schedule('day')->'items') as i(item)
 where item->>'name'='Same club' and item->>'slot_kind'='unscheduled' and item->>'time'='13:00'
   and item->>'gid' is null and item->>'total' is null and item->>'missing' is null and not item ? 'source_key'),
 'same club special is a read-only summary with neither identifiers nor attendance counts');
select ok(not exists(select from jsonb_array_elements(public.coach_today_schedule('day')->'items') as i(item)
 where item->>'name'='Other club'),'[public.coach_today_schedule(text)] cross-club');
select is((select item from jsonb_array_elements(public.coach_today_schedule('day')->'items') as i(item)
 where item->>'name'='Same club' and item->>'time'='16:00'),
 (select item from jsonb_array_elements(public.coach_today('day')->'items') as i(item) where item->>'name'='Same club'),
 'unrelated same-club weekly slot matches the 0318 payload');
select ok(not exists(select from jsonb_array_elements(public.coach_today_schedule('pending')->'items') as i(item)
 where item->>'name'<>'Mine'),'pending only contains own assigned groups');
select is((select item->>'source_key' from jsonb_array_elements(public.coach_today_schedule('pending')->'items') as i(item)
 where item->>'day'=(date :'d'-1)::text and item->>'time'='12:00'),
 'ATT|'||(date :'d'-1)::text||'|unscheduled|1200','unmarked unscheduled session identifies its own journal');
select ok(exists(select from jsonb_array_elements(public.coach_today_schedule('day')->'items') as i(item)
 where item->>'time'='23:59' and item->>'slot_kind'='unscheduled' and not item ? 'source_key')
 and not exists(select from jsonb_array_elements(public.coach_today_schedule('pending')->'items') as i(item)
 where item->>'time'='23:59'),'a scheduled later target is visible without attendance or pending actions');

select is(public.coach_today('match')#>>'{items,0,opponent}','Synthetic match','0318 nearest-match entry point still works');
select is(public.coach_today_club_match()#>>'{items,0,opponent}','Synthetic match','0356 club nearest-match entry point still works');
select ok(not has_function_privilege('anon','public.coach_today_schedule(text)','execute'),'anon cannot execute');
select ok(not has_function_privilege('service_role','public.coach_today_schedule(text)','execute'),'service_role cannot execute');
select throws_ok($$select public.coach_today_schedule('match')$$,'22023','invalid block','new RPC does not service match requests');
select * from finish();
rollback;
