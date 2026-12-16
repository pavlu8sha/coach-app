begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('98700000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.login(i int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub',pg_temp.k(i)::text,true); end $$;
insert into clubs(id,name) values(pg_temp.k(1),'Home'),(pg_temp.k(2),'Other');
insert into users(id,telegram_id,club_id,is_admin,display_name)
select pg_temp.k(i),987000+i,pg_temp.k(case when i=17 then 2 else 1 end),i in (10,17),'User '||i from generate_series(10,17)i;
insert into players(id,club_id,full_name) select pg_temp.k(i),pg_temp.k(1),'Kid '||i from generate_series(20,22)i;
insert into player_guardians(player_id,user_id,consent_version,consent_given_at)
select pg_temp.k(20),pg_temp.k(i),'lawyer-2026-11-v1',now() from generate_series(11,12)i;
create function pg_temp.send(rev int, loc text default 'A') returns jsonb language sql as $$
 select competition_api('publish',jsonb_build_object('id',pg_temp.k(30),'revision',rev,'stamp',competition_api('admin')->>'stamp',
 'players',array[pg_temp.k(20),pg_temp.k(21)],'info',jsonb_build_object('name','Cup','kind','cup','place',loc,
 'terms','Test','start',current_date+3,'end',current_date+4)),pg_temp.k(50+rev))
$$;
create function pg_temp.reply(v int) returns jsonb language sql as $$
 select competition_api('answer',jsonb_build_object('id',pg_temp.k(30),'player',pg_temp.k(20),'answer','yes','rev',v),gen_random_uuid())
$$;
set local role authenticated;
select pg_temp.login(10);
select pg_temp.send(0);
select pg_temp.send(0);
select is(jsonb_array_length(competition_api('admin')#>'{events,0,rows}'),2,'one invitation per child after retry');
select pg_temp.login(17);
select throws_ok('select pg_temp.send(1)','42501','forbidden','foreign admin');
select pg_temp.login(13);
select throws_ok('select pg_temp.reply(1)','42501','forbidden','foreign parent');
select pg_temp.login(11);
select throws_ok($$select competition_api('admin')$$,'42501','forbidden','staff only');
select is(jsonb_array_length(competition_api('family')->'rows'),1,'only own child');
select is((select count(*) from parent_calendar_additions(pg_temp.k(20),current_date,current_date+7) where event_type='competition'),2::bigint,'one row per day');
select pg_temp.reply(1);
select pg_temp.login(12);
select throws_ok('select pg_temp.reply(1)','PT409','conflict','second parent sees conflict');
select is(competition_api('family')#>>'{rows,0,answer}','yes','shared answer');
select pg_temp.login(10);
select pg_temp.send(1,'B');
select pg_temp.login(11);
select is(competition_api('family')#>>'{rows,0,answer}',null,'venue change resets');
reset role;
select is((select count(*) from competition.delivery),4::bigint,'two recipients per version');
select is((select count(*) from tournament_fees),0::bigint,'no fees');
select id as nid from notifications where kind='competition_invite' and user_id=pg_temp.k(11) and state='pending' limit 1 \gset
update notifications set claimed_at=now(),claim_token=pg_temp.k(77) where id=:'nid';
update player_guardians set consent_revoked_at=now() where user_id=pg_temp.k(11);
select is(renew_notifications(:'nid',pg_temp.k(77)),false,'delivery blocked after revocation');
set local role authenticated;
select is(competition_api('family')->'rows','[]'::jsonb,'revoked access');
select pg_temp.login(10);
create function pg_temp.remind(n int) returns jsonb language sql as $$
 select competition_api('remind',jsonb_build_object('id',pg_temp.k(30),'revision',n,'stamp',competition_api('admin')->>'stamp',
 'players',array[pg_temp.k(20)]),gen_random_uuid())
$$;
select pg_temp.remind(2);
select throws_ok('select pg_temp.remind(3)','PT409','conflict','reminder cooldown');
select competition_api('cancel',jsonb_build_object('id',pg_temp.k(30),'revision',3,'reason','rain'),gen_random_uuid());
select pg_temp.login(12);
select throws_ok('select pg_temp.reply(3)','P0001','closed','cancelled');
select is((select count(*) from parent_calendar_additions(pg_temp.k(20),current_date,current_date+7) where event_type='competition'),0::bigint,'cancelled dates removed');
select throws_ok('select * from competition.history','42501',null,'private history');
select is(has_function_privilege('anon','public.competition_api(text,jsonb,uuid)','execute'),false,'no anonymous access');
select * from finish();
rollback;
