-- #1365. Disposable, synthetic clubs, trainer assignments, and schedules only.
begin;
create extension if not exists pgtap;
select no_plan();
set local time zone 'America/Los_Angeles';
select is(public.coach_today_week_start('2027-01-03 19:59:59+00'), date '2026-12-28',
  'Sunday 23:59:59 in Tbilisi still belongs to the old ISO week');
select is(public.coach_today_week_start('2027-01-03 20:00:00+00'), date '2027-01-04',
  'Monday 00:00 in Tbilisi starts a new week despite a Sunday device timezone');
select ok(not has_function_privilege('anon','public.coach_today_week_matches(text)','execute'),'anon denied');
select ok(not has_function_privilege('service_role','public.coach_today_week_matches(text)','execute'),'service has no client execute grant');
select ok(not has_function_privilege('authenticated','public.coach_today_week_start(timestamptz)','execute'),'clock helper is private');
insert into clubs(name) values ('W-A') returning id as a \gset
insert into clubs(name) values ('W-B') returning id as b \gset
insert into users(telegram_id,display_name,is_admin,club_id,chosen_role) values
  (3640001,'Coach A',false,:'a','coach') returning id as coach \gset
insert into users(telegram_id,display_name,is_admin,club_id,chosen_role) values
  (3640002,'Parent A',false,:'a','parent') returning id as parent \gset
insert into users(telegram_id,display_name,is_admin,club_id,chosen_role) values
  (3640003,'Child with old assignment',false,:'a','child') returning id as child \gset
insert into users(telegram_id,display_name,is_admin,club_id,chosen_role) values
  (3640004,'Unassigned staff group',false,:'a','coach') returning id as unassigned \gset
insert into users(telegram_id,display_name,is_admin,club_id,chosen_role) values
  (3640005,'Coach B',false,:'b','coach') returning id as coach_b \gset
insert into groups(club_id,name) values (:'a','U10-A') returning id as g \gset
insert into groups(club_id,name) values (:'a','U10-B') returning id as g2 \gset
insert into groups(club_id,name) values (:'a','U14-A') returning id as g3 \gset
insert into groups(club_id,name) values (:'b','U10-A') returning id as g_other \gset
insert into coach_groups(user_id,group_id) values
  (:'coach',:'g'),(:'coach',:'g2'),(:'coach',:'g3'),(:'coach',:'g_other'),(:'child',:'g'),(:'unassigned',:'g');
insert into coach_groups(user_id,group_id) values (:'coach_b',:'g_other'),(:'coach_b',:'g');
insert into trainers(club_id,user_id,display_name) values (:'b',:'coach_b','Coach B') returning id as trainer_b \gset
insert into trainer_groups(club_id,trainer_id,group_id,valid_from,valid_to,ended_at) values
  (:'b',:'trainer_b',:'g_other',(now() at time zone 'Asia/Tbilisi')::date,null,null);
insert into trainers(club_id,user_id,display_name) values (:'a',:'coach','Coach A') returning id as trainer \gset
insert into trainer_groups(club_id,trainer_id,group_id,valid_from,valid_to,ended_at) values
  (:'a',:'trainer',:'g',(now() at time zone 'Asia/Tbilisi')::date,null,null),
  (:'a',:'trainer',:'g2',(now() at time zone 'Asia/Tbilisi')::date,null,null),
  (:'a',:'trainer',:'g3',(now() at time zone 'Asia/Tbilisi')::date-1,(now() at time zone 'Asia/Tbilisi')::date,now());
select ((public.coach_today_week_start(now())+7)::timestamp at time zone 'Asia/Tbilisi') as cutoff,
  (((now() at time zone 'Asia/Tbilisi')::date+1)::timestamp at time zone 'Asia/Tbilisi') as tomorrow \gset
create temp table week_fixtures as select now() as t0, :'cutoff'::timestamptz as tend;
insert into matches(id,club_id,team,played_on,starts_at,lifecycle_status,opponent,venue,technical,goals_for,goals_against,cancelled_at)
select spec.id::uuid, spec.c::uuid, spec.team, (spec.at at time zone 'Asia/Tbilisi')::date,
  spec.at,spec.state,spec.opponent,'Synthetic venue',spec.technical,spec.gf,spec.ga,spec.cancelled
from week_fixtures w cross join lateral (values
  ('c0640000-0000-0000-0000-000000000002',:'a','U10',w.t0+(w.tend-w.t0)/3,'published','Own first',false,null::int,null::int,null::timestamptz),
  ('c0640000-0000-0000-0000-000000000003',:'a','U10-A',w.t0+(w.tend-w.t0)*2/3,'published','Own second',false,null,null,null),
  ('c0640000-0000-0000-0000-000000000001',:'a','U11',w.t0+(w.tend-w.t0)/3,'published','Other tie first',false,null,null,null),
  ('c0640000-0000-0000-0000-000000000004',:'a','U12',w.t0,'published','Kickoff now',false,null,null,null),
  ('c0640000-0000-0000-0000-000000000005',:'a','U10',w.t0-interval '1 second','published','Past',false,null,null,null),
  ('c0640000-0000-0000-0000-000000000006',:'a','U10',w.t0+(w.tend-w.t0)/4,'draft','Draft',false,null,null,null),
  ('c0640000-0000-0000-0000-000000000007',:'a','U10',w.t0+(w.tend-w.t0)/4,'cancelled','Cancelled',false,null,null,w.t0),
  ('c0640000-0000-0000-0000-000000000008',:'a','U10',w.t0+(w.tend-w.t0)/4,'published','Technical',true,null,null,null),
  ('c0640000-0000-0000-0000-000000000009',:'a','U10',w.t0+(w.tend-w.t0)/4,'published','Scored',false,0,0,null),
  ('c0640000-0000-0000-0000-000000000010',:'a','U10',w.t0+(w.tend-w.t0)/4,'published','Revoked publication',false,null,null,w.t0),
  ('c0640000-0000-0000-0000-000000000011',:'a','U10',w.tend,'published','Next Monday midnight',false,null,null,null),
  ('c0640000-0000-0000-0000-000000000012',:'b','U10',w.t0+(w.tend-w.t0)/4,'published','Other club',false,null,null,null)
) spec(id,c,team,at,state,opponent,technical,gf,ga,cancelled);
set local role authenticated;
select set_config('request.jwt.claim.sub',:'coach',true);
select is((select jsonb_agg(x->>'opponent') from jsonb_array_elements(coach_today_week_matches('mine')->'items') x),
  '["Own first","Own second"]'::jsonb,'[public.coach_today_week_matches(text)] direct');
select is(coach_today_week_matches('mine')->>'club_id',:'a','mine snapshot attests club A');
select is(coach_today_week_matches('club')->>'club_id',:'a','club snapshot attests club A');
select is((select jsonb_agg(x->>'opponent') from jsonb_array_elements(coach_today_week_matches('club')->'items') x),
  '["Kickoff now","Other tie first","Own first","Own second"]'::jsonb,
  '[public.coach_today_week_matches(text)] cross-club');
select is((select string_agg(k,',' order by k) from jsonb_object_keys(coach_today_week_matches('club')#>'{items,0}') AS key(k)),
  'day,opponent,team,time,venue','other local team contains only the five summary fields');
select is(coach_today_week_matches('club')#>>'{items,2,id}','c0640000-0000-0000-0000-000000000002','first own row actionable in club');
select is(coach_today_week_matches('club')#>>'{items,3,id}','c0640000-0000-0000-0000-000000000003','second own row actionable in club');
select is(coach_today_week_matches('club')#>>'{items,0,time}',to_char(now() at time zone 'Asia/Tbilisi','HH24:MI'),'kickoff is rendered in Tbilisi');
select is(coach_today_week_matches('mine')->>'day',coach_today('match')->>'day','legacy dashboard day unchanged');
select is(coach_today('match')#>>'{items,0,opponent}','Own first','0318 still returns only nearest personal match');
select is(coach_today_club_match()#>>'{items,0,opponent}','Kickoff now','0356 still returns only nearest club match');
select ok(not (coach_today('match') ? 'club_id') and not (coach_today_club_match() ? 'club_id'),'legacy endpoint shape unchanged');
select is(coach_today_week_matches('mine')->>'week_end',((:'cutoff'::timestamptz at time zone 'Asia/Tbilisi')::date-1)::text,'inclusive Sunday label');
select set_config('request.jwt.claim.sub',:'coach_b',true);
select is(coach_today_week_matches('mine')->>'club_id',:'b','mine snapshot attests club B');
select is(coach_today_week_matches('club')->>'club_id',:'b','club snapshot attests club B');
select is((select jsonb_agg(x->>'id') from jsonb_array_elements(coach_today_week_matches('mine')->'items') x),
  '["c0640000-0000-0000-0000-000000000012"]'::jsonb,'club B same team name sees only own club match');
select is((select jsonb_agg(x->>'opponent') from jsonb_array_elements(coach_today_week_matches('club')->'items') x),
  '["Other club"]'::jsonb,'club B cannot enumerate club A even with stale coach_group');
select set_config('request.jwt.claim.sub',:'coach',true);
select throws_ok($$select coach_today_week_matches('unknown')$$,'22023','invalid match scope','unsupported scope is not mapped to club');
select set_config('request.jwt.claim.sub',:'parent',true);
select throws_ok($$select coach_today_week_matches('club')$$,'42501','forbidden','parent denied via 0318 guard');
select set_config('request.jwt.claim.sub',:'child',true);
select throws_ok($$select coach_today_week_matches('mine')$$,'42501','forbidden','child with former coach group denied');
select set_config('request.jwt.claim.sub',:'unassigned',true);
select is(coach_today_week_matches('mine')->'items','[]'::jsonb,'fallback role without verified current appointment has no personal actions');
select ok(not ((coach_today_week_matches('club')#>'{items,2}') ? 'id'),'fallback role can read club summaries, no action IDs');
reset role;
insert into matches(id,club_id,team,played_on,starts_at,lifecycle_status,opponent)
values ('c0640000-0000-0000-0000-000000000013',:'a','U14',(:'tomorrow'::timestamptz at time zone 'Asia/Tbilisi')::date,:'tomorrow','published','Assignment ends today');
set local role authenticated;
select set_config('request.jwt.claim.sub',:'coach',true);
select ok(not exists (select from jsonb_array_elements(coach_today_week_matches('mine')->'items') x
  where x->>'opponent'='Assignment ends today'),'appointment ending today is not accepted for a later match');
select case when :'tomorrow'::timestamptz >= :'cutoff'::timestamptz then skip('today is Sunday; the later appointment is already outside this week')
  else ok(exists (select from jsonb_array_elements(coach_today_week_matches('club')->'items') x
    where x->>'opponent'='Assignment ends today' and not (x ? 'id')),'later match is a read-only club summary') end;
reset role;
update matches set starts_at=:'cutoff' where club_id=:'a' and starts_at>=now();
set local role authenticated;
select is(coach_today_week_matches('club')->'items','[]'::jsonb,'successful empty week never borrows next week or another club');
select * from finish();
rollback;
