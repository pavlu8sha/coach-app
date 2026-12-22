begin;
create extension if not exists pgtap;
select plan(15);

create function uid924(i integer) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad(i::text,12,'0'))::uuid
$$;
create function as924(i integer) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims', json_build_object('sub',uid924(i),'role','authenticated')::text,true);
end $$;
insert into clubs(id,name) values (uid924(1),'Test club A'),(uid924(2),'Test club B');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 (uid924(10),92410,'Admin',true,uid924(1)),(uid924(11),92411,'Local',false,uid924(1)),
 (uid924(12),92412,'Unscoped admin',true,null),(uid924(13),92413,'Parent',false,uid924(1)),
 (uid924(14),92414,'Coach',false,uid924(1)),(uid924(15),92415,'Self',false,uid924(1)),
 (uid924(16),92416,'Other admin',true,uid924(2));
insert into groups(id,club_id,name,location) values (uid924(20),uid924(1),'U10-A','Fixture'),(uid924(21),uid924(2),'U10-B','Fixture');
insert into location_admins(user_id,location) values (uid924(11),'Fixture');
insert into coach_groups(user_id,group_id) values (uid924(14),uid924(20));
insert into players(id,club_id,group_id,full_name) select uid924(n),uid924(case when n=39 then 2 else 1 end),
  uid924(case when n=39 then 21 else 20 end),'Player '||n from generate_series(30,39) n;
insert into player_guardians(user_id,player_id,consent_given_at,consent_version) values (uid924(13),uid924(30),now(),'v1');
insert into child_links(user_id,player_id) values (uid924(15),uid924(30));
insert into sessions(id,group_id,starts_at,source_key) values
 (uid924(50),uid924(20),'2020-02-01 22:30+00','history-start-1'),
 (uid924(51),uid924(20),'2019-06-20 11:00+04','history-start-2'),
 (uid924(52),uid924(20),'2018-03-01 11:00+04','history-start-3'),
 (uid924(53),uid924(20),'2019-03-01 11:00+04','history-start-4');
-- Recreate a mark already present before 0296; only inside this rolled-back fixture.
set constraints all immediate;
alter table attendance disable trigger attendance_no_new_excused;
insert into attendance(session_id,player_id,status) values
 (uid924(50),uid924(30),'excused'),(uid924(50),uid924(31),'present'),
 (uid924(52),uid924(35),'present'),(uid924(53),uid924(31),'present');
alter table attendance enable trigger attendance_no_new_excused;
delete from player_group_history where player_id=uid924(35);
insert into player_group_history(player_id,group_id,valid_from) values (uid924(35),uid924(20),'2018-01-01');
insert into session_guests(session_id,player_id,amount) values (uid924(51),uid924(30),20);
insert into individual_sessions(id,club_id,external_id,starts_at,goalkeepers) values
 (uid924(60),uid924(1),'history-start-ind','2019-04-04 17:00',false),
 (uid924(61),uid924(1),'history-start-gk','2019-05-05 17:00',true),
 (uid924(62),uid924(1),'history-start-future','2099-01-01 17:00',true);
insert into individual_bookings(session_id,player_id,amount,paid,attended) values
 (uid924(60),uid924(32),50,false,null),(uid924(61),uid924(33),50,false,false),
 (uid924(62),uid924(38),50,false,true);
insert into extra_sessions(id,club_id,starts_on,amount,place,cancelled_at) values
 (uid924(70),uid924(1),'2019-02-07',30,'Test',null),(uid924(71),uid924(1),'2019-01-07',30,'Test',now());
insert into extra_bookings(session_id,player_id,attended) values
 (uid924(70),uid924(32),false),(uid924(71),uid924(32),true),(uid924(71),uid924(38),true);

select as924(10);
select is(player_training_history_start(uid924(30)),date '2019-06-20','guest before first regular mark');
select is(player_training_history_start(uid924(31)),date '2019-03-01','earliest marked session');
select is(player_training_history_start(uid924(32)),date '2019-02-07','extra before individual; ignore canceled');
select is(player_training_history_start(uid924(33)),date '2019-05-05','keeper-only history');
select is(player_training_history_start(uid924(35)),date '2019-03-01','legacy mark before floor; first visible is unmarked');
select is(player_training_history_start(uid924(35)),(select min(day) from player_training_history(uid924(35),'2019-01-01','2019-12-31')),'same first row as history in legacy window');
select is(player_training_history_start(uid924(38)),null::date,'future and canceled not history');
select throws_ok('select player_training_history_start(uid924(39))','42501','forbidden','other club');
select throws_ok('select player_training_history_start(uid924(99))','42501','forbidden','unknown id fails like unauthorized');
select as924(11);
select throws_ok('select player_training_history_start(uid924(30))','42501','forbidden','local admin has no staff tab');
select as924(12);
select throws_ok('select player_training_history_start(uid924(30))','42501','forbidden','no fallback in multi-club');
select as924(13);
select throws_ok('select player_training_history_start(uid924(30))','42501','forbidden','parent denied');
select as924(14);
select throws_ok('select player_training_history_start(uid924(30))','42501','forbidden','coach denied');
select as924(15);
select throws_ok('select player_training_history_start(uid924(30))','42501','forbidden','child denied');
reset role;
select ok(not has_function_privilege('anon','public.player_training_history_start(uuid)','EXECUTE') and not has_function_privilege('service_role','public.player_training_history_start(uuid)','EXECUTE'),'no execute for anon or service role');
select * from finish();
rollback;
