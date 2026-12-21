-- Only run against a throwaway PostgreSQL database seeded exclusively for tests.
begin;
create extension if not exists pgtap;
select plan(29);

insert into public.clubs(id,name) values
 ('35000000-0000-0000-0000-000000000001','Synthetic club A'),
 ('35000000-0000-0000-0000-000000000002','Synthetic club B');
insert into public.users(id,telegram_id,display_name,is_admin,club_id) values
 ('35000000-0000-0000-0000-000000000011',73511,'Synthetic Admin A',true,'35000000-0000-0000-0000-000000000001'),
 ('35000000-0000-0000-0000-000000000012',73512,'Synthetic Admin B',true,'35000000-0000-0000-0000-000000000002'),
 ('35000000-0000-0000-0000-000000000013',73513,'Synthetic Coach A',false,'35000000-0000-0000-0000-000000000001'),
 ('35000000-0000-0000-0000-000000000014',73514,'Synthetic Parent A',false,null),
 ('35000000-0000-0000-0000-000000000015',73515,'Synthetic Location Admin B',false,'35000000-0000-0000-0000-000000000002');
insert into public.location_admins(user_id,location) values
 ('35000000-0000-0000-0000-000000000015','Shared venue');
insert into public.groups(id,club_id,name,location,has_subscription) values
 ('35000000-0000-0000-0000-000000000021','35000000-0000-0000-0000-000000000001','Synthetic group A','Shared venue',false);
insert into public.players(id,club_id,group_id,full_name,status) values
 ('35000000-0000-0000-0000-000000000031','35000000-0000-0000-0000-000000000001','35000000-0000-0000-0000-000000000021','Synthetic Player A','active');
insert into public.coach_groups(user_id,group_id) values
 ('35000000-0000-0000-0000-000000000013','35000000-0000-0000-0000-000000000021');
insert into public.player_guardians(user_id,player_id,consent_version,consent_given_at) values
 ('35000000-0000-0000-0000-000000000014','35000000-0000-0000-0000-000000000031','synthetic',now());
insert into public.club_settings(club_id,key,value) values
 ('35000000-0000-0000-0000-000000000001','parent_debt_enabled','true');
insert into public.extra_sessions(id,club_id,starts_on,place,amount) values
 ('35000000-0000-0000-0000-000000000041','35000000-0000-0000-0000-000000000001',public.tbilisi_day(now())-1,'Shared venue',30),
 ('35000000-0000-0000-0000-000000000043','35000000-0000-0000-0000-000000000001',public.tbilisi_day(now())+1,'Shared venue',30);
insert into public.extra_bookings(session_id,player_id) values
 ('35000000-0000-0000-0000-000000000041','35000000-0000-0000-0000-000000000031'),
 ('35000000-0000-0000-0000-000000000043','35000000-0000-0000-0000-000000000031');
insert into public.sessions(id,group_id,starts_at,kind,source_key,class) values
 ('35000000-0000-0000-0000-000000000042','35000000-0000-0000-0000-000000000021',(public.tbilisi_day(now())-1)::timestamp at time zone 'Asia/Tbilisi','training','synthetic','regular');
insert into public.own_visits(session_id,player_id,amount) values
 ('35000000-0000-0000-0000-000000000042','35000000-0000-0000-0000-000000000031',20);
create function pg_temp.as_actor(n text) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims', json_build_object('sub','35000000-0000-0000-0000-0000000000' || n,'role','authenticated')::text,true);
end $$;
create function pg_temp.wstate(k text, sid uuid, details boolean) returns jsonb language sql stable as $$
  select public.service_waive_state(k, array[sid], details)
$$;

select ok(not has_table_privilege('authenticated', 'owner_private.own_visit_waivers', 'SELECT, INSERT, UPDATE, DELETE')
          and not has_table_privilege('authenticated', 'owner_private.extra_waivers', 'SELECT, INSERT, UPDATE, DELETE')
          and not has_table_privilege('authenticated', 'owner_private.service_waiver_audit', 'SELECT'), 'Private waiver state and audit are not granted directly');
select ok(not has_function_privilege('anon', 'public.service_waive_state(text,uuid[],boolean,boolean)', 'EXECUTE')
          and not has_function_privilege('service_role', 'public.service_waive_state(text,uuid[],boolean,boolean)', 'EXECUTE')
          and has_function_privilege('authenticated', 'public.service_waive_state(text,uuid[],boolean,boolean)', 'EXECUTE'), 'Only authenticated app roles can enter the checked read RPC');
select pg_temp.as_actor('11');
select results_eq('select * from public.attention_debt_summary()', 'values (1::bigint,50.00::numeric)', '0350 asks for the two unpaid visits');
select lives_ok($$select public.extra_waive('35000000-0000-0000-0000-000000000041','35000000-0000-0000-0000-000000000031','individual','Synthetic Extra reason')$$, 'Admin can waive own club Extra');
select lives_ok($$select public.own_visit_waive('35000000-0000-0000-0000-000000000042','35000000-0000-0000-0000-000000000031','individual','Synthetic Own reason')$$, 'Admin can waive own club own visit');
select results_eq('select * from public.attention_debt_summary()', 'values (0::bigint,0.00::numeric)', '0350 no longer collects either waived debt');
select is((pg_temp.wstate('extra','35000000-0000-0000-0000-000000000041',true)->'rows'->0->>'waived_comment'),'Synthetic Extra reason','Eligible Extra admin sees details via projection');
select is((pg_temp.wstate('own_visit','35000000-0000-0000-0000-000000000042',true)->'rows'->0->'waiver'->>'display_name'),'Synthetic Admin A','Eligible visit admin sees author via projection');
select is((pg_temp.wstate('extra','35000000-0000-0000-0000-000000000041',true)->'payments'->0->>'paid')::boolean,
          true,'The waiver summary and its paid flag share one authoritative response');
select is(public.service_waive_state('extra',array['35000000-0000-0000-0000-000000000041']::uuid[],false,false)->'payments',
          '[]'::jsonb,'Debt capability read can omit payment rows');
select is((select row(paid, paid_amount, waived_reason, waived_comment, waived_by, waived_at)::text
          from public.extra_bookings where session_id='35000000-0000-0000-0000-000000000041'),'(t,0.00,,,,)','Legacy authenticated Extra projection resolves and contains no waiver details');
select is((select count(*) from public.audit_log where action='service_waive' and after ? 'comment'),0::bigint,'Visible audit rows do not duplicate private notes');
reset role;
select is((select count(*) from owner_private.service_waiver_audit),2::bigint,'Detailed events remain in private audit');
select is((select count(*) from public.service_payments where player_id='35000000-0000-0000-0000-000000000031'),0::bigint,'No cash/service journal rows');

select pg_temp.as_actor('13');
select is((pg_temp.wstate('own_visit','35000000-0000-0000-0000-000000000042',true)->'rows'->0),
          '{"session_id":"35000000-0000-0000-0000-000000000042","player_id":"35000000-0000-0000-0000-000000000031"}'::jsonb,'Coach sees the status, not the reason/author, even with details requested');
select is(pg_temp.wstate('own_visit','35000000-0000-0000-0000-000000000042',true)->'manageable','[]'::jsonb,'Coach cannot waive visits');
select is((public.player_visit_month('35000000-0000-0000-0000-000000000031',public.tbilisi_day(now())-1)->>'waived')::numeric,
          20::numeric,'Same-club coach sees only the aggregate waived amount for a visit');
select is((select row(paid, paid_amount, waived_reason, waived_comment, waived_by, waived_at)::text
           from public.own_visits where session_id='35000000-0000-0000-0000-000000000042'),'(t,0.00,,,,)','Legacy coach visit projection remains readable, with private fields empty');
select pg_temp.as_actor('14');
select is((select array[sum(waived),sum(debt),sum(confirmed_paid)] from public.parent_dues_with_payment_status()
           where kind in ('extra','own_visit')),array[50,0,0]::numeric[],'Parent still sees only waived amount and no debt or payment');
select throws_ok($$select pg_temp.wstate('own_visit','35000000-0000-0000-0000-000000000042',true)$$,'42501','forbidden','Parent cannot use staff projection');
select lives_ok($$select public.booking_cancel('extra','35000000-0000-0000-0000-000000000043','35000000-0000-0000-0000-000000000031')$$,'Ordinary future cancellation still works');

select pg_temp.as_actor('12');
select is(pg_temp.wstate('own_visit','35000000-0000-0000-0000-000000000042',true)->'readable','[]'::jsonb,'Other-club Admin has no readable rows');
select is((select count(*) from public.audit_log where action='service_waive'),0::bigint,'Other-club Admin cannot read waiver audit rows');
select ok(not (public.player_visit_month('35000000-0000-0000-0000-000000000031',public.tbilisi_day(now())-1) ? 'waived'),
          'Other-club callers never receive the new monthly waived metric');
select pg_temp.as_actor('15');
select is(pg_temp.wstate('extra','35000000-0000-0000-0000-000000000041',true)->'readable','[]'::jsonb,'Same-named venue does not grant other-club access');
select pg_temp.as_actor('11');
select lives_ok($$select public.extra_set_paid('35000000-0000-0000-0000-000000000041','35000000-0000-0000-0000-000000000031',false)$$,'Authorized undo restores Extra debt');
select lives_ok($$select public.own_visit_set_paid('35000000-0000-0000-0000-000000000042','35000000-0000-0000-0000-000000000031',false)$$,'Authorized undo restores own-visit debt');
select is((select array[jsonb_array_length(w->'rows')::text,w->'payments'->0->>'paid']
           from (select pg_temp.wstate('extra','35000000-0000-0000-0000-000000000041',true) w) status),
          array['0','false']::text[],'After undo the current RPC no longer returns the stale paid flag');
select results_eq('select * from public.attention_debt_summary()', 'values (1::bigint,50.00::numeric)', '0350 debt returns; subscription flag remains false');
reset role;
select * from finish();
rollback;
