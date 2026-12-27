-- pgTAP 0462 (#556): предпросмотр мест на выходных. Условия М1–М7: docs/acceptance/booking-weekend-preview-0462.md. Вымышленные клубы, в конце откат.
begin;
create extension if not exists pgtap;
select plan(47);
create function pg_temp.id(s text) returns uuid language sql immutable as $$ select md5(s)::uuid $$;
create function pg_temp.sw(s text) returns void language plpgsql as $$begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(s), 'role', 'authenticated')::text, true);
end$$;
insert into clubs(id,name) select pg_temp.id(s),s from unnest(array['A','B']) s;
insert into users(id,club_id,telegram_id,display_name,is_admin,notifications_enabled)
select pg_temp.id(s), case when s='nulladmin' then null else pg_temp.id(case when s in ('foreign','otheradmin','wrongowner') then 'B' else 'A' end) end,
9800+row_number() over(),s,s in ('admin','otheradmin','nulladmin'),s<>'disabled'
from unnest(array['admin','otheradmin','owner','normal','undecided','unsubscribed','disabled','revoked','foreign','booked','former','nulladmin','coach','wrongowner','child']) s;
insert into owner_private.grants(user_id,club_id,role) values(pg_temp.id('owner'),pg_temp.id('A'),'owner'),(pg_temp.id('wrongowner'),pg_temp.id('A'),'owner');
insert into groups(id,club_id,name) values(pg_temp.id('team'),pg_temp.id('A'),'U10');
update users set chosen_role='coach' where id=pg_temp.id('coach');
update users set chosen_role='child' where id=pg_temp.id('child');
insert into coach_groups(user_id,group_id) values(pg_temp.id('coach'),pg_temp.id('team'));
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
select pg_temp.id('p'||p),pg_temp.id(s) from (values ('former','full'),('booked','goal'),('normal','sun')) k(p,s);
insert into booking_waitlist(club_id,kind,session_id,user_id,player_id) values
(pg_temp.id('A'),'individual',pg_temp.id('queued'),pg_temp.id('normal'),pg_temp.id('psibling'));
insert into club_settings(club_id,key,value,scope) values(pg_temp.id('A'),'booking.notify','on','');
create temp table baseline as select (select count(*) from notifications) notices,(select count(*) from booking_notice_log) logs,(select count(*) from booking_waitlist) waits,(select count(*) from individual_bookings) bookings;
select ok(to_regprocedure('public.booking_weekend_preview()') is null,'no unscoped legacy endpoint');
select is(has_function_privilege('anon','public.booking_weekend_preview(uuid)','execute'),false,'anonymous cannot preview');
select is(has_function_privilege('service_role','public.booking_weekend_preview(uuid)','execute'),false,'not a service-role delivery or preview API');
select ok(not exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
 where p.oid='public.booking_weekend_preview(uuid)'::regprocedure and a.grantee=0),'no public function grant');
select is((select provolatile::text from pg_proc where oid='public.booking_weekend_preview(uuid)'::regprocedure),'s','read-only stable RPC');
set local role authenticated;
select pg_temp.sw('undecided');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'42501','forbidden','a parent cannot preview');
select pg_temp.sw('nulladmin');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'42501','forbidden','admin without explicit club denied');
select pg_temp.sw('coach');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'42501','forbidden','ordinary coach denied');
select pg_temp.sw('child');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'42501','forbidden','child denied');
select pg_temp.sw('wrongowner');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'42501','forbidden','owner of different club denied');
select pg_temp.sw('missing');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'42501','forbidden','nonexistent profile denied');
select pg_temp.sw('admin');
select throws_ok($$select public.booking_weekend_preview(null)$$,'42501','forbidden','explicit club argument required');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('B'))$$,'42501','forbidden','staff cannot request a different club');
select is(public.booking_weekend_preview(pg_temp.id('A'))->>'club_id',pg_temp.id('A')::text,'same-snapshot club A attested');
select is(public.booking_weekend_preview(pg_temp.id('A'))->>'weekend_start',
 (date_trunc('week', statement_timestamp() at time zone 'Asia/Tbilisi')::date+5)::text,
 'cutoff follows Saturday in Asia/Tbilisi');
select is((public.booking_weekend_preview(pg_temp.id('A'))->>'enabled_count')::int,1,'[public.booking_weekend_preview(uuid)] direct');
select is((public.booking_weekend_preview(pg_temp.id('A'))->>'enabled_count')::int,1,'М6: записанный только на вратарскую не считается и для индивидуальных');
select is((public.booking_weekend_preview(pg_temp.id('A'))->>'unset_only_count')::int,1,'missing settings counted separately; one parent in two directions counted once');
select is(jsonb_array_length(public.booking_weekend_preview(pg_temp.id('A'))->'slots'),3,'М5: без заполненного, прошедшего, следующей недели и чужого; занятие с очередью и свободным местом показано');
select is((select array_agg((item->>'free')::int order by (item->>'free')::int) from jsonb_array_elements(public.booking_weekend_preview(pg_temp.id('A'))->'slots') item where item->>'direction'='ind_sun'),array[4,5],'session override minus current bookings');
select is((select array_agg(k order by k) from jsonb_object_keys(public.booking_weekend_preview(pg_temp.id('A'))) k),array['club_id','enabled_count','notify_enabled','slots','unset_only_count','weekend_end','weekend_start'],'only anonymized summary');
select is((select array_agg(k order by k) from jsonb_object_keys(public.booking_weekend_preview(pg_temp.id('A'))->'slots'->0) k),array['direction','free','starts_at'],'no identifying data in slots');
select pg_temp.sw('owner');
select is((public.booking_weekend_preview(pg_temp.id('A'))->>'enabled_count')::int,1,'owner of current club sees same summary');
select pg_temp.sw('otheradmin');
select is(jsonb_array_length(public.booking_weekend_preview(pg_temp.id('B'))->'slots'),1,'other club sees its own slot only');
-- B's sole slot has five places; both available A slots have four. The exact
-- shape and count distinguish the authorized club's rows, not just a count.
select is((public.booking_weekend_preview(pg_temp.id('B'))->'slots'->0) - 'starts_at',
  '{"direction":"ind_sun","free":5}'::jsonb,'[public.booking_weekend_preview(uuid)] cross-club');
select is(public.booking_weekend_preview(pg_temp.id('B'))->>'notify_enabled','false','different club has its own switch');
select is(public.booking_weekend_preview(pg_temp.id('B'))->>'club_id',pg_temp.id('B')::text,'same-snapshot club B attested');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'42501','forbidden','club B admin cannot request A');
select pg_temp.sw('wrongowner');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('B'))$$,'42501','forbidden','owner grant for A is not permission in B');
reset role;
update users set club_id=pg_temp.id('B') where id=pg_temp.id('admin');
set local role authenticated; select pg_temp.sw('admin');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'42501','forbidden','same UID reassigned to B cannot use stale expected A');
select is(public.booking_weekend_preview(pg_temp.id('B'))->>'club_id',pg_temp.id('B')::text,'new same-UID expected B is attested');
reset role;
update users set club_id=pg_temp.id('A') where id=pg_temp.id('admin');
set local role authenticated; select pg_temp.sw('admin');
select is(public.booking_weekend_preview(pg_temp.id('A'))->>'club_id',pg_temp.id('A')::text,'same UID only sees A after reassignment back');
-- Each held temporary shadow fails closed even for the authorized actor.
select pg_temp.sw('admin');
create temporary table club_settings (fake int);
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'55000','booking preview temporary shadow','temporary club settings cannot falsify the club switch or capacity');
select pg_temp.sw('undecided');
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'42501','forbidden','temporary shadow does not change actor authorization');
drop table pg_temp.club_settings;
select pg_temp.sw('admin');
create temporary table individual_sessions (fake int);
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'55000','booking preview temporary shadow','temporary sessions cannot falsify availability');
drop table pg_temp.individual_sessions;
create temporary table individual_bookings (fake int);
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'55000','booking preview temporary shadow','temporary bookings cannot falsify free places');
drop table pg_temp.individual_bookings;
create temporary table extra_sessions (fake int);
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'55000','booking preview temporary shadow','temporary extra rowtype cannot alter nested helper');
drop table pg_temp.extra_sessions;
create temporary table extra_bookings (fake int);
select throws_ok($$select public.booking_weekend_preview(pg_temp.id('A'))$$,'55000','booking preview temporary shadow','other nested helper relation rejected');
drop table pg_temp.extra_bookings;
create temporary table preview_unrelated (fake int);
select is((public.booking_weekend_preview(pg_temp.id('A'))->>'enabled_count')::int,1,'unrelated temporary relation does not block preview');
drop table pg_temp.preview_unrelated;
reset role;
update club_settings set value='off' where club_id=pg_temp.id('A') and key='booking.notify';
set local role authenticated;select pg_temp.sw('admin');
select is((public.booking_weekend_preview(pg_temp.id('A'))->>'enabled_count')::int,0,'club OFF: no enabled recipients');
select is((public.booking_weekend_preview(pg_temp.id('A'))->>'unset_only_count')::int,0,'club OFF: no undecided candidates');
reset role;
select ok((select notices=(select count(*) from notifications) and logs=(select count(*) from booking_notice_log)
 and waits=(select count(*) from booking_waitlist) and bookings=(select count(*) from individual_bookings) from baseline),'repeated previews do not send, log, reserve or modify queues');
-- М4: пояс клуба, а не постоянный Тбилиси
insert into club_profile(club_id,title,bot_username,invite_code,time_zone) values
 (pg_temp.id('A'),'A','bot0462a','inv-0462-a','Asia/Kamchatka'),(pg_temp.id('B'),'B','bot0462b','inv-0462-b','America/Los_Angeles');
set local role authenticated;
select pg_temp.sw('admin');
select is(public.booking_weekend_preview(pg_temp.id('A'))->>'weekend_start',(date_trunc('week',statement_timestamp() at time zone 'Asia/Kamchatka')::date+5)::text,'М4: клуб на Камчатке');
select pg_temp.sw('otheradmin');
select is(public.booking_weekend_preview(pg_temp.id('B'))->>'weekend_start',(date_trunc('week',statement_timestamp() at time zone 'America/Los_Angeles')::date+5)::text,'М4: клуб в Лос-Анджелесе');
reset role;
select ok((select prosrc not like '%Asia/Tbilisi%' and prosrc like '%club_tz_of(c)%' from pg_proc where oid='public.booking_weekend_preview(uuid)'::regprocedure),'М4: постоянного пояса в функции нет');
select ok((select prosrc !~* 'insert into|update public|delete from|enqueue|booking_notice_once' from pg_proc where oid='public.booking_weekend_preview(uuid)'::regprocedure),'М1: отправки и записи в функции нет');
select is((select count(*)::int from pg_proc where proname='booking_weekend_preview'),1,'М2: одна версия функции');
select * from finish();
rollback;
