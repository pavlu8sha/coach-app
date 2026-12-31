-- Disposable local synthetic DB only. No real data, real Telegram, or production.
begin;
create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('90510000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.login(i int) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub',pg_temp.k(i)::text,true); end $$;
insert into public.clubs(id,name) values(pg_temp.k(1),'Synthetic diary club'),(pg_temp.k(2),'Synthetic other club');
insert into public.users(id,telegram_id,club_id,is_admin,display_name)
 values(pg_temp.k(11),9051011,pg_temp.k(1),false,'Synthetic owner'),
 (pg_temp.k(14),9051014,pg_temp.k(1),false,'Synthetic guardian'),(pg_temp.k(17),9051017,pg_temp.k(2),true,'Synthetic other');
insert into owner_private.grants(user_id,role,club_id) values(pg_temp.k(11),'owner',pg_temp.k(1));
insert into public.club_settings(club_id,key,scope,value) values(pg_temp.k(1),'camps.notify','','on');
insert into public.camps(id,club_id,name,starts_on,ends_on)
 values(pg_temp.k(20),pg_temp.k(1),'Synthetic diary camp','2025-01-02','2025-01-02');
insert into public.players(id,club_id,full_name) values(pg_temp.k(40),pg_temp.k(1),'Synthetic child');
insert into public.player_guardians(player_id,user_id,consent_version,consent_given_at)
 values(pg_temp.k(40),pg_temp.k(14),'lawyer-2026-11-v1',now());
insert into public.camp_participants(id,camp_id,player_id) values(pg_temp.k(50),pg_temp.k(20),pg_temp.k(40));
create function pg_temp.act(op text, body jsonb default '{}') returns void language plpgsql as $$
begin perform public.camp_diary_write(pg_temp.k(20),(public.camp_diary_read(pg_temp.k(20))->>'revision')::int,gen_random_uuid(),op,body); end $$;
set local role authenticated;
select pg_temp.login(11);
select pg_temp.act('create');
select pg_temp.act('presence',jsonb_build_object('participant',pg_temp.k(50),'day','2025-01-02','present',true));
select pg_temp.act('score',jsonb_build_object('subject',pg_temp.k(50),'nomination',public.camp_diary_read(pg_temp.k(20))#>>'{categories,0,id}','day','2025-01-02','value',3));
select pg_temp.act('publish','{"acknowledge_warnings":true}');
select pg_temp.act('correct','{"reason":"Synthetic correction"}');
select pg_temp.act('score',jsonb_build_object('subject',pg_temp.k(50),'nomination',public.camp_diary_read(pg_temp.k(20))#>>'{categories,0,id}','day','2025-01-02','value',4));
select pg_temp.act('publish','{"acknowledge_warnings":true}');
select pg_temp.login(14);
do $$ begin
 if (public.camp_diary_family(pg_temp.k(20))->>'version')::int<>2 or
    (public.camp_diary_family(pg_temp.k(20))#>>'{children,0,results,0,value}')::numeric<>4 then
   raise exception 'synthetic published family fixture invalid';
 end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from diary.publications where camp=pg_temp.k(20))<>2
 or (select count(*) from diary.snapshots where camp=pg_temp.k(20))<>2
 or (select count(*) from diary.outbox where camp=pg_temp.k(20))<>2
 or (select count(*) from diary.audit where camp=pg_temp.k(20))<>7
 or (select (results#>>'{0,value}')::numeric from diary.snapshots where camp=pg_temp.k(20) and version=1)<>3
 or (select (results#>>'{0,value}')::numeric from diary.snapshots where camp=pg_temp.k(20) and version=2)<>4
 then raise exception 'synthetic diary history fixture invalid'; end if;
end $$;
commit;
