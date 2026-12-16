begin;
create extension if not exists pgtap;
select plan(21);
insert into clubs (id,name) values ('84600000-0000-0000-0000-000000000001','Fixture club');
insert into users (id,telegram_id,display_name,is_admin,club_id) values
 ('84600000-0000-0000-0000-000000000011', 84601, 'Fixture admin', true, '84600000-0000-0000-0000-000000000001'),
 ('84600000-0000-0000-0000-000000000012', 84602, 'Fixture parent', false, '84600000-0000-0000-0000-000000000001');
insert into players (id,club_id,full_name,status) values ('84600000-0000-0000-0000-000000000019','84600000-0000-0000-0000-000000000001','Fixture player','active');
insert into matches (id,club_id,team,played_on,lifecycle_status,starts_at) values
 ('84600000-0000-0000-0000-000000000021','84600000-0000-0000-0000-000000000001','Draft with invitation','2026-10-01','draft','2026-10-01 16:00Z'),
 ('84600000-0000-0000-0000-000000000022','84600000-0000-0000-0000-000000000001','Published','2026-10-01','published','2026-10-01 16:00Z'),
 ('84600000-0000-0000-0000-000000000023','84600000-0000-0000-0000-000000000001','Cancelled','2026-10-01','cancelled','2026-10-01 16:00Z'),
 ('84600000-0000-0000-0000-000000000024','84600000-0000-0000-0000-000000000001','Historical','2026-10-01','legacy',null),
 ('84600000-0000-0000-0000-000000000025','84600000-0000-0000-0000-000000000001','Draft with revisions','2026-10-01','draft','2026-10-01 16:00Z'),
 ('84600000-0000-0000-0000-000000000026','84600000-0000-0000-0000-000000000001','Draft with fee','2026-10-01','draft','2026-10-01 16:00Z');
insert into match_fees (match_id,player_id,amount) values
 ('84600000-0000-0000-0000-000000000026','84600000-0000-0000-0000-000000000019',25);
insert into match_invitations (match_id,club_id,player_id,status) values
 ('84600000-0000-0000-0000-000000000021','84600000-0000-0000-0000-000000000001','84600000-0000-0000-0000-000000000019','removed');
update matches set opponent='Fixture opponent changed' where id='84600000-0000-0000-0000-000000000025';
create temp table fixture(name text,id uuid);
grant all on fixture to authenticated;
select set_config('request.jwt.claims','{"sub":"84600000-0000-0000-0000-000000000011","role":"authenticated"}',true);
set local role authenticated;
insert into fixture select 'a', match_rsvp_create_draft('84600000-0000-0000-0000-000000000001','friendly','Fixture empty draft A',null,now()+interval '2 days',null,null,null);
insert into fixture select 'b', match_rsvp_create_draft('84600000-0000-0000-0000-000000000001','friendly','Fixture empty draft B',null,now()+interval '2 days',null,null,null);
select throws_ok($$select set_match_technical('84600000-0000-0000-0000-000000000021',true)$$, '55000','match is a draft','no technical result on a draft');
select throws_ok($$select set_match_technical('84600000-0000-0000-0000-000000000023',true)$$, '55000','match is cancelled','no technical result on a cancelled match');
select lives_ok($$select set_match_technical('84600000-0000-0000-0000-000000000022',true)$$,'published technical result still allowed');
select lives_ok($$select set_match_technical('84600000-0000-0000-0000-000000000024',true)$$,'historical technical result still allowed');
select throws_ok($$select delete_match('84600000-0000-0000-0000-000000000022')$$,'55000','published match cannot be deleted','published match remains');
select throws_ok($$select delete_match('84600000-0000-0000-0000-000000000023')$$,'55000','published match cannot be deleted','cancelled match remains');
select throws_ok($$select delete_match('84600000-0000-0000-0000-000000000024')$$,'55000','only draft can be deleted','historical match remains');
select throws_ok($$select delete_match('84600000-0000-0000-0000-000000000021')$$,'55000','draft has related data','even removed invitation blocks deletion');
select throws_ok($$select match_rsvp_delete_draft('84600000-0000-0000-0000-000000000025')$$,'55000','draft has related data','separate RSVP entry cannot delete revised draft');
select throws_ok($$delete from matches where id='84600000-0000-0000-0000-000000000021'$$,'55000','draft has related data','direct table deletion obeys linked-data guard');
select throws_ok($$select delete_match('84600000-0000-0000-0000-000000000026')$$,'55000','draft has related data','linked fee prevents even a draft deletion');
select throws_ok($$delete from matches where id='84600000-0000-0000-0000-000000000024'$$,'55000','only draft can be deleted','direct authenticated delete cannot remove history');
select lives_ok($$select delete_match((select id from fixture where name='a'))$$,'normal empty draft with creation markers can be deleted');
select lives_ok($$select match_rsvp_delete_draft((select id from fixture where name='b'))$$,'RSVP empty draft with creation markers can be deleted');
select set_config('request.jwt.claims','{"sub":"84600000-0000-0000-0000-000000000012","role":"authenticated"}',true);
select throws_ok($$select set_match_technical('84600000-0000-0000-0000-000000000022',false)$$,'42501','forbidden','parent still cannot modify results');
select throws_ok($$select delete_match('84600000-0000-0000-0000-000000000021')$$,'42501','forbidden','parent still cannot delete');
reset role;
select is((select count(*)::int from match_revisions r join fixture f on f.id=r.match_id where r.entity='match' and r.action in ('insert','delete')),4,'immutable creation and deletion revisions remain');
select is((select count(*)::int from audit_log a join fixture f on f.id=a.entity_id where a.action in ('delete_match','delete_match_draft')),2,'global audit retains both deletions');
set local role service_role;
select throws_ok($$delete from matches where id='84600000-0000-0000-0000-000000000024'$$,'42501',null,'API service role has no direct delete privilege');
reset role;
select throws_ok($$delete from matches where id='84600000-0000-0000-0000-000000000022'$$,'55000','published match cannot be deleted','even owner SQL cannot delete a published match');
select lives_ok($$delete from matches where id='84600000-0000-0000-0000-000000000024'$$,'trusted owner SQL retains existing targeted maintenance path (synthetic fixture)');
select * from finish();
rollback;
