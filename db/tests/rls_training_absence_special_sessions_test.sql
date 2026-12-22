-- 0404: date-bound absence follows real special slots, not the replaced source.
begin;
create extension if not exists pgtap;
select plan(25);
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-'||lpad(to_hex(n),12,'0'))::uuid $$;
create function dd(n int) returns date language sql stable as $$ select public.tbilisi_day(now())+n $$;
create function as_user(u uuid) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
end $$;
grant execute on function as_user(uuid),tx(int),dd(int) to authenticated;
insert into clubs(id,name) values(tx(1),'Synthetic A'),(tx(2),'Synthetic B');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 (tx(21),404021,'Admin',true,tx(1)),(tx(22),404022,'Parent',false,tx(1)),
 (tx(23),404023,'Foreign parent',false,tx(2)),(tx(24),404024,'Foreign coach',false,tx(2));
insert into groups(id,club_id,name) values(tx(11),tx(1),'U9'),(tx(12),tx(2),'U9');
insert into coach_groups(user_id,group_id) values(tx(24),tx(12));
insert into players(id,club_id,group_id,full_name,status,joined_on) values
 (tx(41),tx(1),tx(11),'Synthetic player','active',dd(-31)),
 (tx(42),tx(2),tx(12),'Foreign player','active',dd(-31));
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
 values(tx(41),tx(22),'fixture',now()),(tx(42),tx(23),'fixture',now());
insert into weekly_schedule(id,group_id,weekday,starts_at,kind) values
 (tx(51),tx(11),extract(isodow from dd(1))::int,'17:00','Групповая'),
 (tx(52),tx(11),extract(isodow from dd(3))::int,'17:00','Групповая'),
 (tx(53),tx(11),extract(isodow from dd(3))::int,'19:00','Групповая'),
 (tx(54),tx(11),extract(isodow from dd(4))::int,'18:00','Групповая'),
 (tx(55),tx(12),extract(isodow from dd(1))::int,'20:00','Групповая');
insert into schedule_day_changes(group_id,day,slot_id,new_starts) values(tx(11),dd(4),tx(54),'20:00');
set local time zone 'America/Los_Angeles';
select is(public.training_day_start(tx(11),dd(1)),time '17:00','ordinary source present before move');
select is(public.training_day_start(tx(11),dd(2)),null::time,'off-schedule target absent before move');
select as_user(tx(22));
select lives_ok($$select public.training_absence_set(tx(41),dd(1),dd(1),true)$$,'parent warning stored on original day');
select as_user(tx(21));
create temp table move1 as select (public.session_move_plan(tx(11),dd(2),'15:00',dd(1),false)->>'id')::uuid id;
grant select on move1 to authenticated;
select lives_ok($$select public.session_move_plan(tx(11),dd(4),'16:00',dd(3),false)$$,'second planned move on day of another ordinary slot');
reset role;
select is(public.training_day_start(tx(11),dd(1)),null::time,'moved-away only slot excluded');
select is(public.training_day_start(tx(11),dd(2)),time '15:00','off-schedule actual target included');
select is(public.training_day_start(tx(11),dd(3)),time '19:00','second ordinary slot survives first-slot move');
select is(public.training_day_start(tx(11),dd(4)),time '16:00','earliest actual target beats ordinary override');
select is(public.training_day_start(tx(12),dd(1)),time '20:00','foreign group unchanged');
insert into schedule_day_changes(group_id,day,slot_id,cancelled) values(tx(11),dd(3),tx(53),true);
select is(public.training_day_start(tx(11),dd(3)),null::time,'cancelled remaining ordinary slot excluded');
select as_user(tx(22));
select is((select count(*)::int from public.training_absence_days(tx(41),dd(1),dd(1))),0,'parent does not see moved-away day');
select ok(exists(select from public.training_absence_days(tx(41),dd(2),dd(2)) where starts_at=time '15:00' and not absent and can_change),'target visible, warning not auto-transferred');
select is((select starts_at from public.training_absence_days(tx(41),dd(4),dd(4))),time '16:00','parent sees actual earliest target');
reset role;
select is((select count(*)::int from public.training_absences where player_id=tx(41) and day=dd(1)),1,'original warning stays date-bound');
select as_user(tx(21));
select lives_ok($$select public.session_special_delete((select id from move1),false)$$,'delete unmarked move restores ordinary source');
select as_user(tx(22));
select ok(exists(select from public.training_absence_days(tx(41),dd(1),dd(1)) where starts_at=time '17:00' and absent),'restored original shows original warning');
select is((select count(*)::int from public.training_absence_days(tx(41),dd(2),dd(2))),0,'deleted target disappears');
select as_user(tx(21));
select lives_ok($$select public.session_special_open(tx(11),dd(0),'00:00','unscheduled',null)$$,'same-day actual unscheduled session');
select as_user(tx(22));
select ok(exists(select from public.training_absence_days(tx(41),dd(0),dd(0)) where starts_at=time '00:00' and not can_change),'started actual unscheduled session closes warning');
select throws_ok($$select public.training_absence_set(tx(41),dd(0),dd(0),true)$$,'22023','training already started','cannot change after actual Tbilisi start');
select throws_ok($$select public.training_day_start(tx(11),dd(0))$$,'42501',null,'parent cannot call internal helper');
select as_user(tx(23));
select throws_ok($$select * from public.training_absence_days(tx(41),dd(0),dd(4))$$,'42501','forbidden','foreign parent denied');
select as_user(tx(24));
select throws_ok($$select * from public.group_absences_on_date(tx(11),dd(1))$$,'42501','forbidden','foreign coach denied');
reset role;
select ok(not has_function_privilege('authenticated','public.training_day_start(uuid,date)','execute') and not has_function_privilege('anon','public.training_day_start(uuid,date)','execute') and not has_function_privilege('service_role','public.training_day_start(uuid,date)','execute'),'internal ACL unchanged');
select ok((select count(*) from attendance)=0 and (select count(*) from point_events)=0 and (select count(*) from own_visits)=0 and (select count(*) from notifications where kind='schedule_change')=0,'no attendance, points, visits or real notification queue writes');
select * from finish();
rollback;
