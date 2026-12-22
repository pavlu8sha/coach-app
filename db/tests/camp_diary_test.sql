begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('90500000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.login(i int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub',pg_temp.k(i)::text,true); end $$;
insert into clubs(id,name) values(pg_temp.k(1),'Test'),(pg_temp.k(2),'Other');
insert into users(id,telegram_id,club_id,is_admin,display_name)
select pg_temp.k(i),905000+i,pg_temp.k(case when i=17 then 2 else 1 end),i in(10,17),'User '||i from generate_series(10,17)i;
insert into club_settings(club_id,key,scope,value) values(pg_temp.k(1),'camps.notify','','on');
insert into owner_private.grants(user_id,role,club_id) values(pg_temp.k(11),'owner',pg_temp.k(1));
insert into trainers(id,user_id,club_id,display_name) select pg_temp.k(i+20),pg_temp.k(i),pg_temp.k(1),'Coach '||i from generate_series(12,13)i;
insert into camps(id,club_id,name,starts_on,ends_on) select pg_temp.k(i),pg_temp.k(1),'Camp '||i,'2025-01-02','2025-01-04' from generate_series(20,21)i;
insert into players(id,club_id,full_name) values(pg_temp.k(40),pg_temp.k(1),'Child');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values(pg_temp.k(40),pg_temp.k(14),'lawyer-2026-11-v1',now());
insert into camp_participants(id,camp_id,player_id) values(pg_temp.k(50),pg_temp.k(20),pg_temp.k(40));
-- Deliberately inconsistent historical foreign-club participant; must never enter diary.
insert into players(id,club_id,full_name) values(pg_temp.k(41),pg_temp.k(2),'Foreign synthetic child');
insert into camp_participants(id,camp_id,player_id) values(pg_temp.k(52),pg_temp.k(20),pg_temp.k(41));
insert into camp_participants(id,camp_id,guest_name,owner_user_id) values(pg_temp.k(51),pg_temp.k(20),'Secret guest',pg_temp.k(15));
create function pg_temp.act(op text, body jsonb default '{}') returns void language plpgsql as $$
begin perform camp_diary_write(pg_temp.k(20), (camp_diary_read(pg_temp.k(20))->>'revision')::int,gen_random_uuid(),op,body); end $$;
set local role authenticated;
select pg_temp.login(10);
select pg_temp.act('create');
select is((select x->>'role' from jsonb_array_elements(camp_diary_list()) x where x->>'id'=pg_temp.k(20)::text),'admin','[public.camp_diary_list()] direct');
select ok(camp_diary_read(pg_temp.k(20))::text not like '%Foreign synthetic child%','[public.camp_diary_read(uuid)] direct');
select throws_ok($$select pg_temp.act('presence',jsonb_build_object('participant',pg_temp.k(52),'day','2025-01-02','present',true))$$,'P0001','invalid participant','foreign participant cannot be marked present');
select throws_ok($$select pg_temp.act('assign',jsonb_build_object('participant',pg_temp.k(52),'day','2025-01-02','kind','room'))$$,'P0001','invalid participant','foreign participant cannot be assigned');
select pg_temp.act('staff',jsonb_build_object('id',pg_temp.k(32),'enabled',true));
select pg_temp.act('staff',jsonb_build_object('id',pg_temp.k(33),'enabled',true));
select pg_temp.act('group','{"name":"A"}');
select pg_temp.act('room','{"name":"101"}');
select (camp_diary_read(pg_temp.k(20))#>>'{units,0,id}')::uuid as grp \gset
select (camp_diary_read(pg_temp.k(20))#>>'{units,1,id}')::uuid as room \gset
select pg_temp.act('assign',jsonb_build_object('participant',pg_temp.k(50),'unit',:'grp','kind','group','day','2025-01-02'));
select pg_temp.act('assign',jsonb_build_object('participant',pg_temp.k(50),'unit',:'room','kind','room','day','2025-01-02'));
select throws_ok($$select pg_temp.act('publish')$$,'42501','forbidden','admin cannot publish');
select pg_temp.login(17);
select throws_ok($$select camp_diary_read(pg_temp.k(20))$$,'42501','forbidden','[public.camp_diary_read(uuid)] cross-club');
select is(camp_diary_list(),'[]'::jsonb,'[public.camp_diary_list()] cross-club');
select is(camp_diary_family(pg_temp.k(20))->'children','[]'::jsonb,'[public.camp_diary_family(uuid)] cross-club');
select throws_ok($$select camp_diary_write(pg_temp.k(20),0,pg_temp.k(93),'create','{}')$$,'42501','forbidden','[public.camp_diary_write(uuid,integer,uuid,text,jsonb)] cross-club');
select pg_temp.login(12);
select is((select x->>'role' from jsonb_array_elements(camp_diary_list()) x where x->>'id'=pg_temp.k(20)::text),'coach','assigned coach list retains own role');
select throws_ok($$select camp_diary_read(pg_temp.k(21))$$,'42501','forbidden','other camp');
select throws_ok($$select * from diary.marks$$,'42501',null,'no direct access');
select pg_temp.act('presence',jsonb_build_object('participant',pg_temp.k(50),'day',date '2025-01-02'+i,'present',true)) from generate_series(0,2)i;
create function pg_temp.score(v int,d int default 0) returns jsonb language sql as $$
 select jsonb_build_object('subject',pg_temp.k(50),'nomination',camp_diary_read(pg_temp.k(20))#>>'{categories,0,id}','day',date '2025-01-02'+d,'value',v)
$$;
select pg_temp.act('score',pg_temp.score(5));
select pg_temp.login(13);
select throws_ok($$select pg_temp.act('score',pg_temp.score(1)||jsonb_build_object('author',pg_temp.k(12)))$$,'42501','forbidden','other author');
select pg_temp.act('score',pg_temp.score(3));
select pg_temp.act('score',pg_temp.score(2,1));
select throws_ok($$select pg_temp.act('score',pg_temp.score(6))$$,'23514',null,'score above scale');
select pg_temp.act('presence',jsonb_build_object('participant',pg_temp.k(51),'day','2025-01-02','present',true));
create function pg_temp.win(i int) returns jsonb language sql as $$
 select pg_temp.score(1)||jsonb_build_object('subject',pg_temp.k(i),'nomination',camp_diary_read(pg_temp.k(20))#>>'{categories,5,id}')
$$;
select pg_temp.act('score',pg_temp.win(50));
select pg_temp.act('score',pg_temp.win(51));
select pg_temp.login(12);
select pg_temp.act('score',pg_temp.win(50));
select pg_temp.act('score',pg_temp.win(50));
reset role;
select is((select count(*) from jsonb_array_elements(diary.ranking(pg_temp.k(20))) x
 where x->>'nid'=(select id::text from diary.categories where name='Лучший игрок дня') and x->>'place'='1' and (x->>'value')::int=1),
 2::bigint,'two winners, repeat and second author do not add wins');
set local role authenticated;
select pg_temp.login(12);
select pg_temp.act('presence',jsonb_build_object('participant',pg_temp.k(51),'day','2025-01-02','present',false));
select throws_ok($$select pg_temp.act('score',pg_temp.win(51))$$,'P0001','not eligible','absence prevents scoring');
select pg_temp.login(10);
select pg_temp.act('assign',jsonb_build_object('participant',pg_temp.k(50),'unit',null,'kind','group','day','2025-01-04'));
reset role;
select is(diary.place(pg_temp.k(20),pg_temp.k(50),'group','2025-01-03'),:'grp'::uuid,'prior assignment retained');
select is(diary.place(pg_temp.k(20),pg_temp.k(50),'group','2025-01-04'),null::uuid,'move starts on selected date');
set local role authenticated;
select pg_temp.login(14);
select ok(camp_diary_family(pg_temp.k(20))::text not like '%Secret guest%','family privacy');
select is(camp_diary_family(pg_temp.k(20))#>'{children,0,results}','null'::jsonb,'family sees no draft results before first publication');
select throws_ok($$select camp_diary_read(pg_temp.k(20))$$,'42501','forbidden','parent cannot read staff');
select pg_temp.login(11);
select is((select x->>'role' from jsonb_array_elements(camp_diary_list()) x where x->>'id'=pg_temp.k(20)::text),'owner','owner list role is authoritative');
select ok(camp_diary_list()::text like '%Camp 20%','owner-only account can read own camp list');
select ok((camp_diary_read(pg_temp.k(20))#>>'{warnings,missing_scores}')::int>0,'owner sees missing rating slots');
select throws_ok($$select pg_temp.act('publish')$$,'22023','publication warnings require confirmation','owner must acknowledge incomplete results');
select pg_temp.act('publish','{"acknowledge_warnings":true}');
select is((camp_diary_read(pg_temp.k(20))->>'version')::int,1,'published');
select pg_temp.act('correct','{"reason":"Test"}');
select pg_temp.login(14);
select is((camp_diary_family(pg_temp.k(20))->>'version')::int,1,'[public.camp_diary_family(uuid)] direct');
select is((camp_diary_family(pg_temp.k(20))#>>'{children,0,results,0,value}')::numeric,3::numeric,'approved snapshot contains own score during correction');
select ok(not ((camp_diary_family(pg_temp.k(20))#>'{children,0,results,0}') ? 'average') and not ((camp_diary_family(pg_temp.k(20))#>'{children,0,results,0}') ? 'best'),'comparison fields withheld pending privacy decision');
reset role;
select is((select count(*) from diary.outbox),1::bigint,'guest has not opted in');
select is((select (x->>'value')::numeric from jsonb_array_elements(diary.ranking(pg_temp.k(20))) x
 where x->>'nid'=(select id::text from diary.categories where name='Дисциплина')),3::numeric,'daily means weighted equally');
select is((select count(*) from diary.daily(pg_temp.k(20)) where subject=:'room'),6::bigint,'two room categories across three days');
set local role authenticated;
select pg_temp.login(11);
select throws_ok($$select pg_temp.act('score',pg_temp.score(null)||jsonb_build_object('author',pg_temp.k(12)))$$,'P0001','invalid score','reason required');
select pg_temp.act('score',pg_temp.score(null)||jsonb_build_object('author',pg_temp.k(12),'reason','duplicate'));
select pg_temp.login(15);
select camp_diary_consent(pg_temp.k(51),true);
select pg_temp.login(11);
select pg_temp.act('publish','{"acknowledge_warnings":true}');
select throws_ok($$select pg_temp.act('score',pg_temp.score(5))$$,'P0001','diary locked','locked after approval');
select pg_temp.login(14);
select is((camp_diary_family(pg_temp.k(20))#>>'{children,0,results,0,value}')::numeric,2.5,'recalculated publication');
select throws_ok($$select camp_diary_consent(pg_temp.k(51),false)$$,'42501','forbidden','foreign guest consent');
select pg_temp.login(15);
select camp_diary_consent(pg_temp.k(51),false);
reset role;
select is((select count(*) from diary.outbox),3::bigint,'one notification per publication and recipient');
update notifications set claimed_at=now(),claim_token=pg_temp.k(87) where user_id=pg_temp.k(15) and kind='camp_diary';
select is(renew_notifications((select notification from diary.outbox where recipient=pg_temp.k(15)),pg_temp.k(87)),false,'old worker cannot send diary');
select is((select state from notifications where id=(select notification from diary.outbox where recipient=pg_temp.k(15))),'pending','old worker never changes diary state');
select is(renew_notifications_v2((select notification from diary.outbox where recipient=pg_temp.k(15)),pg_temp.k(87),905015),false,'guest revoked before delivery');
select is((select state from notifications where id=(select notification from diary.outbox where recipient=pg_temp.k(15))),'skipped','revoked guest diary terminally skipped');
update notifications set claimed_at=now(),claim_token=pg_temp.k(87) where id in (select notification from diary.outbox where recipient=pg_temp.k(14));
select is(renew_notifications_v2((select notification from diary.outbox where recipient=pg_temp.k(14) and version=1),pg_temp.k(89),905014),false,'wrong token cannot renew diary');
select is(renew_notifications_v2((select notification from diary.outbox where recipient=pg_temp.k(14) and version=1),pg_temp.k(87),905014),true,'exact current claimed chat renews diary');
update users set telegram_id=905114 where id=pg_temp.k(14);
select is(renew_notifications_v2((select notification from diary.outbox where recipient=pg_temp.k(14) and version=2),pg_temp.k(87),905014),false,'changed Telegram chat refuses old claim');
select is((select state from notifications where id=(select notification from diary.outbox where recipient=pg_temp.k(14) and version=2)),'skipped','changed chat terminally skipped');
select is(renew_notifications_v2((select notification from diary.outbox where recipient=pg_temp.k(14) and version=2),pg_temp.k(87),905114),false,'changed chat not automatically retargeted');
update users set telegram_id=905014 where id=pg_temp.k(14);
select ok(not has_function_privilege('authenticated','public.renew_notifications_v2(uuid,uuid,bigint)','execute')
 and not has_function_privilege('anon','public.renew_notifications_v2(uuid,uuid,bigint)','execute')
 and has_function_privilege('service_role','public.renew_notifications_v2(uuid,uuid,bigint)','execute'),'v2 lease service-only');
select is((select count(*) from diary.snapshots where participant=pg_temp.k(52)),0::bigint,'foreign participant never published');
-- Inconsistent historical snapshot is not eligible even when the player id still matches.
insert into diary.publications(camp,version,actor) values(pg_temp.k(20),99,pg_temp.k(11));
insert into diary.snapshots(camp,version,participant,player,guest_owner,results)
 values(pg_temp.k(20),99,pg_temp.k(50),pg_temp.k(40),pg_temp.k(15),'[]');
select is(diary.notify_allowed(pg_temp.k(20),99,pg_temp.k(14)),false,'snapshot identity mismatch refuses renewal');
insert into public.notifications(id,user_id,kind,text,claimed_at,claim_token)
 values(pg_temp.k(88),pg_temp.k(14),'synthetic_other','Test only',now(),pg_temp.k(89));
select is(public.renew_notifications(pg_temp.k(88),pg_temp.k(87)),false,'non-diary wrong token does not renew');
select is(public.renew_notifications(pg_temp.k(88),pg_temp.k(89)),true,'non-diary correct token still renews');
select is(public.renew_notifications_v2(pg_temp.k(88),pg_temp.k(87),null),false,'v2 ordinary wrong token remains false');
select is(public.renew_notifications_v2(pg_temp.k(88),pg_temp.k(89),null),true,'v2 ordinary exact legacy semantics, no chat restriction');
-- Global service worker may renew only the exact claimed ID/token; it may not retarget a foreign claim.
insert into public.notifications(id,user_id,kind,text,claimed_at,claim_token)
 values(pg_temp.k(94),pg_temp.k(17),'synthetic_other','Test foreign only',now(),pg_temp.k(95));
select notification as own_diary_notification from diary.outbox where recipient=pg_temp.k(14) and version=1 \gset
set local role service_role;
select is(public.renew_notifications(pg_temp.k(88),pg_temp.k(89)),true,'[public.renew_notifications(uuid,uuid)] direct');
select is(public.renew_notifications(:'own_diary_notification'::uuid,pg_temp.k(87)),false,'[public.renew_notifications(uuid,uuid)] legacy');
select is(public.renew_notifications(pg_temp.k(94),pg_temp.k(89)),false,'[public.renew_notifications(uuid,uuid)] cross-club');
select is(public.renew_notifications_v2(:'own_diary_notification'::uuid,pg_temp.k(87),905014),true,'[public.renew_notifications_v2(uuid,uuid,bigint)] direct');
select is(public.renew_notifications_v2(pg_temp.k(94),pg_temp.k(89),905014),false,'[public.renew_notifications_v2(uuid,uuid,bigint)] cross-club');
reset role;
select is((select claim_token from public.notifications where id=pg_temp.k(94)),pg_temp.k(95),'wrong token did not alter foreign claim');
update player_guardians set consent_revoked_at=now() where user_id=pg_temp.k(14);
set local role authenticated;
select pg_temp.login(14);
select is(camp_diary_family(pg_temp.k(20))->'children','[]'::jsonb,'revoked guardian loses archive');
select pg_temp.login(10);
select is(camp_diary_write(pg_temp.k(21),0,pg_temp.k(90),'create','{}'),1,'[public.camp_diary_write(uuid,integer,uuid,text,jsonb)] direct');
select is(camp_diary_write(pg_temp.k(21),0,pg_temp.k(90),'create','{}'),1,'retry');
select throws_ok($$select camp_diary_write(pg_temp.k(21),0,pg_temp.k(91),'create','{}')$$,'P0001','diary changed','conflict');
reset role;
insert into camps(id,club_id,name,starts_on,ends_on,active) values(pg_temp.k(22),pg_temp.k(1),'Future',current_date+2,current_date+5,true);
insert into camp_tariffs(id,camp_id,name,price) values(pg_temp.k(23),pg_temp.k(22),'Base',100);
set local role authenticated;
select pg_temp.login(16);
select throws_ok($$select camp_diary_apply(pg_temp.k(22),'Test Child','2016-01-01','Test Parent','000000',pg_temp.k(23),false)$$,'42501',null,'stage A guest admission wrapper dormant');
reset role;
select camp_diary_apply(pg_temp.k(22),'Test Child','2016-01-01','Test Parent','000000',pg_temp.k(23),false) as aid \gset
set local role authenticated;
select is(camp_diary_pending(pg_temp.k(22))#>>'{0,notify}','false','[public.camp_diary_pending(uuid)] direct');
select lives_ok(format('select public.camp_diary_consent(%L::uuid,true)', :'aid'),'[public.camp_diary_consent(uuid,boolean)] direct');
select is(camp_diary_pending(pg_temp.k(22))#>>'{0,notify}','true','own consent is visible');
select pg_temp.login(17);
select is(camp_diary_pending(pg_temp.k(22)),'[]'::jsonb,'[public.camp_diary_pending(uuid)] cross-club');
select throws_ok(format('select public.camp_diary_consent(%L::uuid,false)', :'aid'),'42501','forbidden','[public.camp_diary_consent(uuid,boolean)] cross-club');
-- Existing 0161 application RLS lets admins read; a regular non-owner cannot.
select pg_temp.login(15);
select is((select count(*)::int from public.camp_applications where id=:'aid'::uuid),0,'[public.camp_applications] rls');
reset role;
select throws_ok($$update public.camp_applications set owner_user_id=null where camp_id=pg_temp.k(22)$$,
 '23502',null,'[public.camp_applications] constraint');
set local role authenticated;
select pg_temp.login(10);
select camp_application_decide(:'aid',true,null);
select pg_temp.login(16);
select is(camp_diary_family(pg_temp.k(22))#>>'{children,0,notify}','true','guest approval transfers preference');
select * from finish();
rollback;
