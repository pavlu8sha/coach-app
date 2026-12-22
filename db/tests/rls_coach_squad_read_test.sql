-- 0400: synthetic current assignment intersection and roster history. No real data.
begin;
create extension if not exists pgtap;
select plan(29);
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-'||lpad(to_hex(n),12,'0'))::uuid $$;
insert into clubs(id,name) values(tx(1),'Synthetic A'),(tx(2),'Synthetic B');
insert into groups(id,club_id,name) values(tx(11),tx(1),'Own'),(tx(12),tx(1),'Permission only'),(tx(13),tx(1),'Assignment only'),(tx(14),tx(2),'Foreign');
insert into users(id,telegram_id,display_name,is_admin,club_id,chosen_role) values
  (tx(21),400021,'Coach',false,tx(1),'coach'),
  (tx(22),400022,'Parent',false,tx(1),'parent'),
  (tx(23),400023,'Admin',true,tx(1),null);
insert into coach_groups(user_id,group_id) values(tx(21),tx(11)),(tx(21),tx(12)),(tx(21),tx(14));
insert into trainers(id,club_id,user_id,display_name) values(tx(31),tx(1),tx(21),'Coach');
insert into trainer_groups(club_id,trainer_id,group_id,valid_from) values
  (tx(1),tx(31),tx(11),public.tbilisi_day(now())),(tx(1),tx(31),tx(13),public.tbilisi_day(now()));
insert into players(id,club_id,group_id,full_name,status,joined_on) values
  (tx(41),tx(1),tx(11),'Active', 'active',public.tbilisi_day(now())-31),
  (tx(42),tx(1),tx(11),'Inactive','inactive',public.tbilisi_day(now())-31),
  (tx(43),tx(1),tx(12),'Other','active',public.tbilisi_day(now())-31);
insert into player_profiles(player_id,jersey_number) values(tx(41),7) on conflict(player_id) do update set jersey_number=excluded.jersey_number;
insert into sessions(id,group_id,starts_at,source_key) select tx(n),tx(g),((public.tbilisi_day(now())-days)+time '12:00') at time zone 'Asia/Tbilisi','ATT|'||(public.tbilisi_day(now())-days)
from (values(51,11,29),(52,11,0),(53,11,30),(54,11,1),(55,12,0)) v(n,g,days);
insert into attendance(session_id,player_id,status) values
  (tx(51),tx(41),'present'),(tx(52),tx(41),'absent'),(tx(53),tx(41),'present'),(tx(55),tx(41),'present');
-- Only the disposable legacy fixture bypasses the new-excused guard.
set constraints all immediate;
alter table attendance disable trigger attendance_no_new_excused;
insert into attendance(session_id,player_id,status) values(tx(54),tx(41),'excused');
set constraints all immediate;
alter table attendance enable trigger attendance_no_new_excused;
set local role authenticated;
select set_config('request.jwt.claim.sub',tx(21)::text,true);
set local time zone 'America/Los_Angeles';
select is(jsonb_array_length(public.coach_squad(tx(11))),1,'only active current own player');
select is(public.coach_squad(tx(11))#>>'{0,id}',tx(41)::text,'own player');
select is(public.coach_squad(tx(11))#>>'{0,number}','7','jersey number');
-- Simulate a historical season and stale team without weakening live writes.
reset role;
set constraints all immediate;
alter table player_profiles disable trigger player_profiles_jersey_guard;
update player_profiles set jersey_season_start=(public.current_season_start(public.tbilisi_day(now()))-interval '1 year')::date where player_id=tx(41);
set constraints all immediate;
alter table player_profiles enable trigger player_profiles_jersey_guard;
set local role authenticated;
select is(public.coach_squad(tx(11))#>'{0,number}','null'::jsonb,'number from old season hidden');
reset role;
set constraints all immediate;
alter table player_profiles disable trigger player_profiles_jersey_guard;
update player_profiles set jersey_team='STALE TEAM',jersey_season_start=public.current_season_start(public.tbilisi_day(now())) where player_id=tx(41);
set constraints all immediate;
alter table player_profiles enable trigger player_profiles_jersey_guard;
set local role authenticated;
select is(public.coach_squad(tx(11))#>'{0,number}','null'::jsonb,'number from other team hidden');
reset role;
update player_profiles set jersey_number=7 where player_id=tx(41);
set local role authenticated;
select is(public.coach_squad(tx(11))#>>'{0,present}','1','only own present within 30 Tbilisi days');
select is(public.coach_squad(tx(11))#>>'{0,absent}','1','only own absent; excused ignored');
select is(public.coach_squad(tx(11))#>'{0,history}','null'::jsonb,'summary only');
select is(jsonb_array_length(public.coach_squad(tx(11),tx(41))#>'{0,history}'),2,'selected child history');
select is(public.coach_squad(tx(11),tx(41))#>>'{0,history,0,status}','absent','newest first');
select is(public.coach_squad(tx(11),tx(41))#>>'{0,history,0,day}',public.tbilisi_day(now())::text,'Tbilisi day unaffected by SQL timezone');
select is((select array_agg(k order by k) from jsonb_object_keys(public.coach_squad(tx(11))->0) k),array['absent','full_name','history','id','number','present']::text[],'exact safe fields, no contacts/finance');
select throws_ok($$select public.coach_squad(tx(11),tx(42))$$,'42501','forbidden','inactive child denied');
select throws_ok($$select public.coach_squad(tx(11),tx(43))$$,'42501','forbidden','other player denied');
select throws_ok($$select public.coach_squad(tx(12))$$,'42501','forbidden','permission alone denied');
select throws_ok($$select public.coach_squad(tx(13))$$,'42501','forbidden','assignment alone denied');
select throws_ok($$select public.coach_squad(tx(14))$$,'42501','forbidden','foreign club denied');
select set_config('request.jwt.claim.sub',tx(22)::text,true);
select throws_ok($$select public.coach_squad(tx(11))$$,'42501','forbidden','parent denied');
select set_config('request.jwt.claim.sub',tx(23)::text,true);
select throws_ok($$select public.coach_squad(tx(11))$$,'42501','forbidden','admin alone denied');
reset role;
select set_config('request.jwt.claim.sub',tx(21)::text,true);
update users set chosen_role='child' where id=tx(21);
set local role authenticated;
select throws_ok($$select public.coach_squad(tx(11))$$,'42501','forbidden','child role denied');
reset role;
update users set chosen_role='coach' where id=tx(21);
insert into child_links(user_id,player_id) values(tx(21),tx(41));
set local role authenticated;
select throws_ok($$select public.coach_squad(tx(11))$$,'42501','forbidden','child link denies even coach role');
reset role;
delete from child_links where user_id=tx(21);
update trainers set status='inactive' where id=tx(31);
set local role authenticated;
select throws_ok($$select public.coach_squad(tx(11))$$,'42501','forbidden','inactive trainer denied');
reset role;
update trainers set status='active' where id=tx(31);
update trainer_groups set valid_from=public.tbilisi_day(now())-2,valid_to=public.tbilisi_day(now())-1,ended_at=now() where trainer_id=tx(31) and group_id=tx(11);
set local role authenticated;
select throws_ok($$select public.coach_squad(tx(11))$$,'42501','forbidden','expired assignment denied');
reset role;
update trainer_groups set valid_to=null,ended_at=null where trainer_id=tx(31) and group_id=tx(11);
update trainers set user_id=null where id=tx(31);
set local role authenticated;
select throws_ok($$select public.coach_squad(tx(11))$$,'42501','forbidden','unlinked trainer denied');
reset role;
update trainers set user_id=tx(21) where id=tx(31);
delete from coach_groups where user_id=tx(21) and group_id=tx(11);
set local role authenticated;
select throws_ok($$select public.coach_squad(tx(11))$$,'42501','forbidden','revoked coach group permission denied');
select set_config('request.jwt.claim.sub','',true);
select throws_ok($$select public.coach_squad(tx(11))$$,'42501','forbidden','no actor denied');
reset role;
select ok(not has_function_privilege('anon','public.coach_squad(uuid,uuid)','execute'),'anon cannot execute');
select ok(not has_function_privilege('service_role','public.coach_squad(uuid,uuid)','execute'),'service role cannot execute');
select is((select count(*)::int from attendance where player_id=tx(41)),5,'read calls never changed attendance');
select * from finish();
rollback;
