begin;
create extension if not exists pgtap;
select no_plan();
insert into clubs(id,name) values ('00000000-0000-0000-0000-000000000991','Club');
insert into groups(id,club_id,name) select '00000000-0000-0000-0000-000000000992',id,'U10' from clubs;
insert into users(id,telegram_id,is_admin) values
 ('00000000-0000-0000-0000-000000000001',99101,true),
 ('00000000-0000-0000-0000-000000000002',99102,false),
 ('00000000-0000-0000-0000-000000000003',99103,false);
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
 perform set_config('role','authenticated',true);
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000'||n,true);
end $$;
create temp table fixture(id uuid, offer jsonb);
grant select,insert on fixture to authenticated;
select pg_temp.login(2);
insert into fixture select lead_submit_app('Parent','Test Player',extract(year from now())::int-9,'+995555000000','private note',true),
 jsonb_build_object('group','00000000-0000-0000-0000-000000000992','time',(now() at time zone 'Asia/Tbilisi')+interval '3 hours','instructions','Stadium');
select is((select stage from my_trials()),'initial','family sees their application');
select ok(not exists(select from trials),'no direct access');
select throws_ok($$select trial_move(id,0,'accept') from fixture$$,'42501',null,'family cannot accept');
select pg_temp.login(3);
select is_empty('select * from my_trials()','other family sees nothing');
select throws_ok($$select trial_move(id,0,'withdraw') from fixture$$,'42501',null,'other family cannot withdraw');
select pg_temp.login(1);
select throws_ok($$select lead_set_status(id,'joined','') from fixture$$,'22023',null,'no legacy bypass');
select trial_move(id,0,'invite',offer) from fixture;
select trial_move(id,1,'invite',offer) from fixture;
select pg_temp.login(2);
select throws_ok($$select trial_move(id,1,'confirm') from fixture$$,'22023',null,'old invite rejected');
select trial_move(id,2,'reschedule') from fixture;
select pg_temp.login(1);
select trial_move(id,3,'invite',offer) from fixture;
select pg_temp.login(2);
select trial_move(id,4,'confirm') from fixture;
select throws_ok($$select trial_reminders()$$,'42501',null,'worker only');
reset role;
select trial_reminders();
select trial_reminders();
select is((select count(*) from notifications where text like 'Скоро пробная%'),1::bigint,'one reminder');
select pg_temp.login(1);
select throws_ok($$select trial_move(id,5,'present') from fixture$$,'22023',null,'future visit rejected');
reset role;
update trials set starts_at=now()-interval '2 hours';
select pg_temp.login(1);
select trial_move(id,5,'present') from fixture;
select trial_move(id,6,'accept') from fixture;
select pg_temp.login(2);
select throws_ok($$select trial_move(id,7,'apply','{"name":"Test Player","birth":"1900-01-01"}') from fixture$$,'22023',null,'year checked');
select trial_move(id,7,'apply',jsonb_build_object('name','Test Player','birth',(now()-interval '9 years')::date)) from fixture;
select pg_temp.login(1);
select is_empty('select * from players','no premature profile');
select trial_move(id,8,'enroll',jsonb_build_object('joined',tbilisi_day(now()))) from fixture;
select lives_ok($$select trial_move(id,8,'enroll',jsonb_build_object('joined',tbilisi_day(now()))) from fixture$$,'no duplicate on retry');
select is((select count(*) from players p join trials t on t.enrolled_player=p.id and t.trial_group=p.group_id where t.status='joined'),1::bigint,'enrolled in group');
select pg_temp.login(2);
select throws_ok($$select trial_move(id,9,'link','{"consent":"wrong"}') from fixture$$,'P0001','consent required','separate consent');
select trial_move(id,9,'link','{"consent":"lawyer-2026-11-v2"}') from fixture;
select is((select link_state from my_trials()),'pending','admin must verify');
reset role;
select is_empty('select * from player_guardians','still no access');
select pg_temp.login(1);
select decide_link(id,true) from link_requests;
select pg_temp.login(2);
select is((select link_state from my_trials()),'linked','guardian approved');
-- Another child, missed visit, cancellation and withdrawal.
select lead_submit_app('Parent','Second Player',extract(year from now())::int-7,'+995555000000',null,true);
select is((select count(*) from my_trials()),2::bigint,'second child has a distinct application');
reset role;
update fixture set id=(select id from trials where stage='initial');
select pg_temp.login(1);
select trial_move(id,0,'invite',offer) from fixture;
select trial_move(id,1,'cancel') from fixture;
select pg_temp.login(2);
select throws_ok($$select trial_move(id,1,'confirm') from fixture$$,'22023',null,'cancel invalidates offer');
select pg_temp.login(1);
select trial_move(id,2,'invite',offer) from fixture;
select pg_temp.login(2);
select trial_move(id,3,'confirm') from fixture;
reset role;
update trials set starts_at=now()-interval '1 hour' where stage='confirmed';
select pg_temp.login(1);
select trial_move(id,4,'absent') from fixture;
select throws_ok($$select trial_move(id,5,'accept') from fixture$$,'22023',null,'no admission after missed visit');
select trial_move(id,5,'invite',offer) from fixture;
select pg_temp.login(2);
select trial_move(id,6,'withdraw') from fixture;
select is((select stage from my_trials() where full_name='Second Player'),'closed','withdrawal closes only this application');
-- Retry after commit and intentional fresh submission after withdrawal perform different operations.
-- Start in a later application window, leaving the historical copy untouched.
reset role;
update trials set created_at=now()-interval '2 days' where telegram_id=99102;
select pg_temp.login(2);
select lead_submit_trial('00000000-0000-0000-0000-000000000771','Parent','Second Player',extract(year from now())::int-7,'+995555000000',null,true);
select is((select count(*) from my_trials() where full_name='Second Player' and stage='initial'),1::bigint,'new operation opens with fresh consent');
select trial_move(id,revision,'withdraw') from my_trials() where full_name='Second Player' and stage='initial';
select is((lead_submit_trial('00000000-0000-0000-0000-000000000771','Parent','Second Player',extract(year from now())::int-7,'+995555000000',null,true)->>'closed'),
 'true','lost response uses original closed application and does not create another');
select isnt(lead_submit_trial('00000000-0000-0000-0000-000000000772','Parent','Second Player',extract(year from now())::int-7,'+995555000000',null,true)->>'id',
 lead_submit_trial('00000000-0000-0000-0000-000000000771','Parent','Second Player',extract(year from now())::int-7,'+995555000000',null,true)->>'id','intentional new key creates fresh request');
select is((select count(*) from my_trials() where full_name='Second Player' and stage='initial'),1::bigint,'one active application after resubmission');
-- Same birth date and group do not identify a child. An exact same-name candidate still needs an explicit check.
reset role;
insert into players (id,club_id,group_id,full_name,birth_date,status,joined_on) values
 ('00000000-0000-0000-0000-000000000781','00000000-0000-0000-0000-000000000991','00000000-0000-0000-0000-000000000992','Other Child','2017-01-01','active','2026-01-01'),
 ('00000000-0000-0000-0000-000000000782','00000000-0000-0000-0000-000000000991','00000000-0000-0000-0000-000000000992','Matched   Child','2017-01-01','active','2026-01-01');
update trials set stage='ready', applicant_name='Matched Child', applicant_birth='2017-01-01', trial_group='00000000-0000-0000-0000-000000000992'
 where full_name='Second Player' and stage='initial';
select pg_temp.login(1);
select throws_ok($$select trial_move(id,revision,'enroll',jsonb_build_object('joined',tbilisi_day(now()))) from trials where applicant_name='Matched Child'$$,
 '22023','check existing player','create cannot duplicate a same-name card with repeated interior spaces');
select throws_ok($$select trial_move(id,revision,'enroll','{"player":"00000000-0000-0000-0000-000000000781","verified":true}') from trials where applicant_name='Matched Child'$$,'22023','check existing player','same birthday alone is not a match');
select throws_ok($$select trial_move(id,revision,'enroll','{"player":"00000000-0000-0000-0000-000000000782"}') from trials where applicant_name='Matched Child'$$,'22023','check existing player','matching card still requires explicit verification');
select lives_ok($$select trial_move(id,revision,'enroll','{"player":"00000000-0000-0000-0000-000000000782","verified":true}') from trials where applicant_name='Matched Child'$$,'verified matching card can be selected');
reset role;
select ok(not exists (select from player_guardians where player_id='00000000-0000-0000-0000-000000000782'),'selection does not grant access');

reset role;
create temp table linked_player as select enrolled_player as id from trials where full_name='Test Player';
grant select on linked_player to authenticated;
select pg_temp.login(2);
select lives_ok($$select revoke_consent(id) from linked_player$$,'parent can revoke their player consent');
select ok(not exists(select from my_trials() where full_name='Test Player' and link_state='linked'),'withdrawn player consent no longer reports a linked profile');
select is((select stage from my_trials() where full_name='Test Player'),'enrolled','player consent does not rewrite trial enrollment');
reset role;
update users set chosen_role='child' where telegram_id=99102;
select pg_temp.login(2);
select is_empty('select * from my_trials()','child role cannot read applications');
reset role;
insert into clubs(id,name) values ('00000000-0000-0000-0000-000000000995','Other');
update users set club_id='00000000-0000-0000-0000-000000000995' where telegram_id=99101;
select pg_temp.login(1);
select is_empty('select * from trials','admin cannot see another club');
select throws_ok($$select trial_move(id,7,'reject') from fixture$$,'42501',null,'admin cannot modify another club');
select * from finish();
rollback;
