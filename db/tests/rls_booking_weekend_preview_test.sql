begin;
create extension if not exists pgtap;
select plan(18);
create function pg_temp.id(s text) returns uuid language sql immutable as $$ select md5(s)::uuid $$;
create function pg_temp.sw(s text) returns void language plpgsql as $$begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(s), 'role', 'authenticated')::text, true);
end$$;
insert into clubs(id,name) select pg_temp.id(s),s from unnest(array['A','B']) s;
insert into users(id,club_id,telegram_id,display_name,is_admin,notifications_enabled)
select pg_temp.id(s), pg_temp.id(case when s in ('foreign','otheradmin') then 'B' else 'A' end),
9800+row_number() over(),s,s in ('admin','otheradmin'),s<>'disabled'
from unnest(array['admin','otheradmin','owner','normal','undecided','unsubscribed','disabled','revoked','foreign','booked','former']) s;
insert into owner_private.grants(user_id,club_id,role) values(pg_temp.id('owner'),pg_temp.id('A'),'owner');
insert into groups(id,club_id,name) values(pg_temp.id('team'),pg_temp.id('A'),'U10');
insert into players(id,club_id,group_id,full_name,status)
select pg_temp.id('p'||s),pg_temp.id('A'),pg_temp.id('team'),'Demo '||s,case when s='former' then 'inactive' else 'active' end
from unnest(array['normal','sibling','undecided','unsubscribed','disabled','revoked','foreign','booked','former']) s;
insert into player_guardians(user_id,player_id,consent_version,consent_given_at,consent_revoked_at)
select pg_temp.id(case when s='sibling' then 'normal' else s end), pg_temp.id('p'||s), 'test',now(),case when s='revoked' then now() end
from unnest(array['normal','sibling','undecided','unsubscribed','disabled','revoked','foreign','booked','former']) s;
insert into notification_prefs(user_id,direction,enabled,source)
select pg_temp.id(s),d,s<>'unsubscribed','self' from unnest(array['normal','unsubscribed','disabled','revoked','foreign','booked','former']) s
cross join unnest(array['ind_sun','goalkeeper']) d;
delete from notification_prefs where user_id=pg_temp.id('normal') and direction='goalkeeper';
-- Active child but no eligible slot in either direction.
create temp table dt as select date_trunc('week', statement_timestamp() at time zone 'Asia/Tbilisi')::date+5 sat;
insert into individual_sessions(id,club_id,external_id,starts_at,goalkeepers,capacity)
 select pg_temp.id(s),pg_temp.id(case when s='foreignslot' then 'B' else 'A' end),s,
 sat+case s when 'nextweek' then 8 when 'past' then -6 else 1 end+time '23:59:59.999999',
 s='goal',case when s='full' then 1 else 5 end
 from dt cross join unnest(array['sun','goal','queued','full','past','nextweek','foreignslot']) s;
insert into individual_bookings(player_id,session_id)
select pg_temp.id('p'||p),pg_temp.id(s) from (values ('booked','full'),('booked','goal'),('normal','sun')) k(p,s);
insert into booking_waitlist(club_id,kind,session_id,user_id,player_id) values
(pg_temp.id('A'),'individual',pg_temp.id('queued'),pg_temp.id('normal'),pg_temp.id('psibling'));
insert into club_settings(club_id,key,value,scope) values(pg_temp.id('A'),'booking.notify','on','');
create temp table baseline as select (select count(*) from notifications) notices,(select count(*) from booking_notice_log) logs,(select count(*) from booking_waitlist) waits,(select count(*) from individual_bookings) bookings;
select is(has_function_privilege('anon','public.booking_weekend_preview()','execute'),false,'anonymous cannot preview');
select is(has_function_privilege('service_role','public.booking_weekend_preview()','execute'),false,'not a service-role delivery or preview API');
select ok(not exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
 where p.oid='public.booking_weekend_preview()'::regprocedure and a.grantee=0),'no public function grant');
select is((select provolatile::text from pg_proc where oid='public.booking_weekend_preview()'::regprocedure),'s','read-only stable RPC');
set local role authenticated;
select pg_temp.sw('undecided');
select throws_ok($$select public.booking_weekend_preview()$$,'42501','forbidden','a parent cannot preview');
select pg_temp.sw('admin');
select is(public.booking_weekend_preview()->>'weekend_start',
 (date_trunc('week', statement_timestamp() at time zone 'Asia/Tbilisi')::date+5)::text,
 'cutoff follows Saturday in Asia/Tbilisi');
select is((public.booking_weekend_preview()->>'enabled_count')::int,1,'only eligible parent with enabled preference; booked sibling does not hide eligible sibling');
select is((public.booking_weekend_preview()->>'unset_only_count')::int,1,'missing settings counted separately; one parent in two directions counted once');
select is(jsonb_array_length(public.booking_weekend_preview()->'slots'),2,'no full, queued, past, next week or foreign slots');
select is((select (item->>'free')::int from jsonb_array_elements(public.booking_weekend_preview()->'slots') item where item->>'direction'='ind_sun'),4,'session override minus current bookings');
select is((select array_agg(k order by k) from jsonb_object_keys(public.booking_weekend_preview()) k),array['enabled_count','notify_enabled','slots','unset_only_count','weekend_end','weekend_start'],'only anonymized summary');
select is((select array_agg(k order by k) from jsonb_object_keys(public.booking_weekend_preview()->'slots'->0) k),array['direction','free','starts_at'],'no identifying data in slots');
select pg_temp.sw('owner');
select is((public.booking_weekend_preview()->>'enabled_count')::int,1,'owner of current club sees same summary');
select pg_temp.sw('otheradmin');
select is(jsonb_array_length(public.booking_weekend_preview()->'slots'),1,'other club sees its own slot only');
select is(public.booking_weekend_preview()->>'notify_enabled','false','different club has its own switch');
reset role;
update club_settings set value='off' where club_id=pg_temp.id('A') and key='booking.notify';
set local role authenticated;select pg_temp.sw('admin');
select is((public.booking_weekend_preview()->>'enabled_count')::int,0,'club OFF: no enabled recipients');
select is((public.booking_weekend_preview()->>'unset_only_count')::int,0,'club OFF: no undecided candidates');
reset role;
select ok((select notices=(select count(*) from notifications) and logs=(select count(*) from booking_notice_log)
 and waits=(select count(*) from booking_waitlist) and bookings=(select count(*) from individual_bookings) from baseline),'repeated previews do not send, log, reserve or modify queues');
select * from finish();
rollback;
