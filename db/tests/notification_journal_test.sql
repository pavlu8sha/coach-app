begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('71200000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.login(i int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub',pg_temp.k(i)::text,true); end $$;
insert into clubs(id,name) values(pg_temp.k(1),'A'),(pg_temp.k(2),'B');
insert into users(id,telegram_id,club_id,is_admin,display_name)
select pg_temp.k(i),712000+i,pg_temp.k(case when i=14 then 2 else 1 end),i=10,'Example' from generate_series(10,15)i;
insert into location_admins(user_id,location) values(pg_temp.k(11),'Исани');
insert into owner_private.grants(user_id,role,club_id) values(pg_temp.k(12),'owner',pg_temp.k(1));
insert into notifications(id,user_id,kind,text,created_at,state,last_error,attempts)
select pg_temp.k(i),pg_temp.k(case when i=100 then 13 else 14 end),'rsvp_invite',
 E'Код: 1234\nhttps://example.invalid/?sig=hidden\n' || repeat('a ',60),
 '2026-05-01 00:00+04',case when i=100 then 'failed' when i=101 then 'skipped' else 'pending' end,
 case when i=100 then 'unknown private error' when i=101 then 'consent' end,case when i=102 then 3 else 0 end
from generate_series(100,150)i;
insert into notifications(id,user_id,kind,text,created_at) values
(pg_temp.k(151),pg_temp.k(14),'future_kind','Test','2026-05-02 00:00+04');
create temp table untouched as select * from notifications;
create function pg_temp.page(c jsonb default null) returns jsonb language sql as $$
 select notification_journal_page('2026-05-01','2026-05-01',p_cursor=>c)
$$;
select ok(not has_function_privilege('anon','public.notification_journal_detail(uuid)','execute'),'anonymous blocked');
set local role authenticated;
select pg_temp.login(11);
select throws_ok('select pg_temp.page()','42501','forbidden','location admin');
select throws_ok('select notification_journal_detail(pg_temp.k(100))','42501','forbidden','no detail by id');
select pg_temp.login(12);
select throws_ok('select pg_temp.page()','42501','forbidden','owner alone');
select pg_temp.login(13);
select throws_ok('select notification_journal_detail(pg_temp.k(100))','42501','forbidden','recipient alone');
select pg_temp.login(10);
select throws_ok('select * from notifications','42501',null,'no direct select');
select is(pg_temp.page()#>>'{summary,total}','51','two clubs and local midnight');
select is(pg_temp.page()#>>'{summary,stalled}','1','stalled subset');
select is(pg_temp.page()#>>'{summary,old}','49','old subset');
select is(jsonb_array_length(pg_temp.page()->'rows'),25,'first batch');
select is(pg_temp.page(pg_temp.page()->'next_cursor')#>>'{rows,0,id}',pg_temp.k(125)::text,'stable cursor');
select is(jsonb_array_length(pg_temp.page(pg_temp.page(pg_temp.page()->'next_cursor')->'next_cursor')->'rows'),1,'last batch');
select ok(not ((pg_temp.page()#>'{rows,0}') ?| array['body','diagnostic','buttons','claim_token','player_ids']),'safe projection');
select is(length(pg_temp.page()#>>'{rows,0,preview}'),80,'preview length');
select ok(notification_journal_detail(pg_temp.k(100))::text !~ '1234|hidden|private error','sensitive content removed');
select is(notification_journal_detail(pg_temp.k(101))->>'reason','consent','skip reason');
select is(notification_journal_detail(pg_temp.k(888)),null::jsonb,'gone');
select is(jsonb_array_length(notification_journal_page('2026-05-01','2026-05-01',name_query=>'ex')->'people'),2,'namesakes');
select is(notification_journal_page('2026-05-01','2026-05-01',recipient_id=>pg_temp.k(13),p_state=>'failed')#>>'{summary,total}','1','recipient');
select throws_ok($$select pg_temp.page('{}')$$,'22023','invalid cursor','invalid cursor');
select throws_ok($$select notification_journal_page('2026-05-01','2026-06-01')$$,'22023','invalid filters','range');
reset role;
select ok(not exists((table notifications except table untouched) union all (table untouched except table notifications)),'no mutations');
select is(notification_journal.clean(E'Код:\nABCD'),'•••','multiline code');
select ok(notification_journal.clean('https://example.invalid/test?sig=private') not like '%private%','signed link');
select ok(notification_journal.clean('Example test@example.invalid +000 000 000') !~ '@|000','contacts');
select is(notification_journal.reason('403'),'unknown','403 alone is inconclusive');
select is(notification_journal.reason('stalled: timeout'),'stalled','lease expired');
select * from finish();
rollback;
