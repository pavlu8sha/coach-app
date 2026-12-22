-- #905. Внутренние таблицы недоступны PostgREST. Все изменения сериализуются на сборе.
begin;
-- Exact prerequisites; never overwrite an unknown notification lease implementation.
-- Accept only differing CRLF/LF line endings in the canonical 0220 body.
do $guard$
begin
 if pg_catalog.to_regprocedure('owner_private.is_owner(uuid)') is null
 or pg_catalog.to_regprocedure('public.parent_access_ok(uuid,uuid)') is null
 or pg_catalog.to_regprocedure('public.club_event_current_club()') is null
 or pg_catalog.to_regprocedure('public.camp_notify_enabled(uuid)') is null
 or pg_catalog.to_regprocedure('public.tbilisi_day(timestamp with time zone)') is null
 or pg_catalog.to_regprocedure('public.camp_apply(uuid,text,date,text,text,uuid,text)') is null
 or pg_catalog.to_regclass('public.trainers') is null
 or pg_catalog.to_regclass('public.child_links') is null
 or not exists(select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.renew_notifications(uuid,uuid)')
   and p.prosecdef and p.proconfig=array['search_path=public'] and pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10))=$old$
begin
  if i is null or token is null then return false; end if;
  update notifications set claimed_at = now()
   where id = i and state = 'pending' and claimed_at is not null and claim_token = token;
  return found;
end $old$
   and pg_catalog.has_function_privilege('service_role',p.oid,'execute')
   and not pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
   and not pg_catalog.has_function_privilege('anon',p.oid,'execute'))
 then raise exception '0324 requires canonical prerequisites and 0220 notification lease'; end if;
end;
$guard$;
create schema diary;
revoke all on schema diary from public,anon,authenticated,service_role;
create table diary.books(
 camp uuid primary key references public.camps(id), club uuid not null references public.clubs(id),
 revision int not null default 0, version int not null default 0,
 phase text not null default 'draft' check(phase in ('draft','ready','published','correction')),
 reason text
);
create table diary.staff(
 camp uuid references diary.books, trainer uuid references public.trainers(id), account uuid not null,
 enabled boolean not null, primary key(camp,trainer)
);
create table diary.units(
 id uuid primary key default gen_random_uuid(),camp uuid not null references diary.books,
 kind text not null check(kind in ('group','room')), name text not null, unique(camp,kind,name)
);
-- Точки смены распределения. Следующая дата исключает предыдущий интервал.
create table diary.moves(
 camp uuid references diary.books,participant uuid references public.camp_participants(id),
 kind text check(kind in ('group','room')),day date,unit uuid references diary.units,
 primary key(camp,participant,kind,day)
);
create table diary.departures(
 camp uuid references diary.books,participant uuid references public.camp_participants(id),
 last_day date,primary key(camp,participant)
);
create table diary.presence(
 camp uuid references diary.books,participant uuid references public.camp_participants(id),day date,
 present boolean not null,primary key(camp,participant,day)
);
create table diary.categories(
 id uuid primary key default gen_random_uuid(),camp uuid not null references diary.books,
 seq bigint generated always as identity, name text not null, winner boolean not null,
 room boolean not null, team uuid references diary.units, enabled boolean not null default true,
 check(not room or team is null),unique(camp,name)
);
create table diary.marks(
 camp uuid references diary.books,nomination uuid references diary.categories,subject uuid,
 day date,author uuid,value int check(value between 1 and 5),
 primary key(camp,nomination,subject,day,author)
);
create table diary.audit(
 camp uuid references diary.books,revision int,actor uuid not null,request uuid not null,
 operation text not null,body jsonb not null,previous jsonb,created timestamptz not null default clock_timestamp(),
 primary key(camp,revision),unique(camp,actor,request)
);
create table diary.publications(
 camp uuid references diary.books,version int,actor uuid not null,created timestamptz not null default clock_timestamp(),
 reason text, primary key(camp,version)
);
create table diary.snapshots(
 camp uuid,version int,participant uuid references public.camp_participants(id),player uuid,guest_owner uuid,
 results jsonb not null,primary key(camp,version,participant),
 foreign key(camp,version) references diary.publications
);
create table diary.preferences(
 participant uuid references public.camp_participants(id),account uuid,enabled boolean not null,
 changed timestamptz not null default now(),primary key(participant,account)
);
create table diary.outbox(
 camp uuid,version int,recipient uuid,notification uuid not null unique default gen_random_uuid(),
 primary key(camp,version,recipient),foreign key(camp,version) references diary.publications
);
do $$
declare t regclass;
begin
 for t in select oid::regclass from pg_class where relnamespace='diary'::regnamespace and relkind='r' loop
   execute format('alter table %s enable row level security',t);
 end loop;
end $$;
revoke all on all tables in schema diary from public,anon,authenticated,service_role;

create function diary.immutable() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'immutable diary history' using errcode='55000'; end $$;
create trigger immutable before update or delete or truncate on diary.audit for each statement execute function diary.immutable();
create trigger immutable before update or delete or truncate on diary.snapshots for each statement execute function diary.immutable();
create trigger immutable before update or delete or truncate on diary.publications for each statement execute function diary.immutable();

create function diary.role_for(c uuid) returns text language sql stable set search_path='' as $$
 select case
   when owner_private.is_owner(k.club_id) then 'owner'
   when public.is_admin() and public.club_event_current_club()=k.club_id then 'admin'
   when exists(select from diary.staff s join public.trainers t on t.id=s.trainer and t.user_id=s.account
     where s.camp=k.id and s.enabled and t.club_id=k.club_id and t.status='active'
       and s.account=auth.uid() and public.club_event_current_club()=k.club_id) then 'coach' end
 from public.camps k join public.users u on u.id=auth.uid()
 where k.id=c and u.chosen_role is distinct from 'child' and not exists(select from public.child_links l where l.user_id=u.id)
 and not exists(select from diary.books b where b.camp=c and b.club<>k.club_id)
$$;

-- One canonical participant predicate for diary reads, writes, rankings and publications.
-- A guest may lack a linked account; staff can still record that participant.
create function diary.eligible(c uuid,p uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.camp_participants x join public.camps k on k.id=x.camp_id
   left join public.players pl on pl.id=x.player_id and pl.club_id=k.club_id
   where x.id=p and x.camp_id=c and x.status='registered' and (x.player_id is null or pl.id is not null)
     and not exists(select from diary.books b where b.camp=c and b.club<>k.club_id))
$$;

create function diary.related(p uuid,u uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.camp_participants x join public.camps c on c.id=x.camp_id
   join public.users a on a.id=u where x.id=p and diary.eligible(x.camp_id,x.id)
   and a.chosen_role is distinct from 'child' and not exists(select from public.child_links l where l.user_id=u)
   and (case when x.player_id is null then x.owner_user_id=u else
     exists(select from public.player_guardians g join public.players pl on pl.id=g.player_id
       where g.player_id=x.player_id and g.user_id=u and pl.club_id=c.club_id and public.parent_access_ok(u,x.player_id)) end))
$$;

create function diary.place(c uuid,p uuid,k text,d date) returns uuid language sql stable set search_path='' as $$
 select m.unit from diary.moves m where m.camp=c and m.participant=p and m.kind=k and m.day<=d order by m.day desc limit 1
$$;

-- Одна строка за день фактического участия или использования комнаты.
create function diary.days(c uuid) returns table(participant uuid,day date,team uuid,room uuid,present boolean)
language sql stable set search_path='' as $$
 select p.id,k.starts_on+n,diary.place(c,p.id,'group',k.starts_on+n),diary.place(c,p.id,'room',k.starts_on+n),
        coalesce(a.present,false)
 from public.camps k join public.camp_participants p on p.camp_id=k.id and p.status='registered'
 left join diary.departures e on e.camp=c and e.participant=p.id
 cross join lateral generate_series(0,least(e.last_day,k.ends_on,public.tbilisi_day(now()))-k.starts_on) n
 left join diary.presence a on a.camp=c and a.participant=p.id and a.day=k.starts_on+n
 where k.id=c and diary.eligible(c,p.id)
$$;

create function diary.daily(c uuid) returns table(nid uuid,subject uuid,day date,team uuid,val numeric,winner boolean)
language sql stable set search_path='' as $$
 with days as materialized (select * from diary.days(c)), slots as (
   select a.id,d.participant,d.day,d.team,a.winner from days d join diary.categories a
     on a.camp=c and a.enabled and not a.room and (a.team is null or a.team=d.team) where d.present
   union all
   select distinct a.id,d.room,d.day,null::uuid,a.winner from days d join diary.categories a
     on a.camp=c and a.enabled and a.room where d.room is not null
 )
 select s.id,s.participant,s.day,s.team,case when s.winner then max(m.value)::numeric else avg(m.value) end,s.winner
 from slots s left join diary.marks m on m.camp=c and m.nomination=s.id and m.subject=s.participant and m.day=s.day
 group by s.id,s.participant,s.day,s.team,s.winner
$$;

create function diary.ranking(c uuid) returns jsonb language sql stable set search_path='' as $$
 with totals as (
   select nid,subject,count(*) as days,count(val) as scored,
     case when winner then coalesce(sum(val),0) else avg(val) end as value,
     case when winner then count(val)>0 else count(val)*2>=count(*) end as qualified
   from diary.daily(c) group by nid,subject,winner
 ), ranked as (
   select *, case when qualified then rank() over(partition by nid order by qualified desc,value desc nulls last) end as place from totals
 )
 select coalesce(jsonb_agg(to_jsonb(r) order by nid,place nulls last,subject),'[]') from ranked r
$$;

-- Только личные значения и обезличенные сравнения. Для каждой даты выбираем собственную группу или комнату.
create function diary.family_rows(c uuid) returns table(pid uuid,results jsonb)
language sql stable set search_path='' as $$
 with d as materialized (select * from diary.daily(c)), membership as (
   select participant,day,team,room,
     row_number() over(partition by participant order by day)-row_number() over(partition by participant,team order by day) as gperiod,
     row_number() over(partition by participant order by day)-row_number() over(partition by participant,room order by day) as rperiod
   from diary.days(c)
 ), periods as (
   select m.participant,a.id,a.room,a.winner,a.name,a.seq,
     case when a.room then m.room else m.team end as unit,
     min(m.day) as first_day,max(m.day) as last_day
   from membership m join diary.categories a on a.camp=c and a.enabled and (a.team is null or a.team=m.team)
   where not a.room or m.room is not null
   group by m.participant,a.id,a.room,a.winner,a.name,a.seq,
     case when a.room then m.room else m.team end,case when a.room then m.rperiod else m.gperiod end
 ), report as (
   select x.participant,x.seq,x.first_day,jsonb_build_object('name',x.name,'unit',u.name,'room',x.room,'winner',x.winner,
     'start',x.first_day,'end',x.last_day,'value',round(mine.value,1),'days',mine.history,'qualified',mine.qualified,
     'average',round(comparison.av,1),'best',round(comparison.best,1)) as entry
   from periods x left join diary.units u on u.id=x.unit
   cross join lateral (
     select case when x.winner then coalesce(sum(d.val),0) else avg(d.val) end as value,
       count(d.val)>0 and (x.winner or count(d.val)*2>=count(*)) as qualified,
       jsonb_agg(jsonb_build_object('day',d.day,'value',round(d.val,1)) order by d.day) as history
     from d where d.nid=x.id and d.subject=case when x.room then x.unit else x.participant end
       and d.day between x.first_day and x.last_day
   ) mine
   left join lateral (
     select avg(v) as av,max(v) as best from (
       select avg(d.val) v from d where d.nid=x.id and d.day between x.first_day and x.last_day
         and (x.room or d.team=x.unit) group by d.subject having count(d.val)*2>=count(*)
     ) averages
   ) comparison on x.unit is not null and not x.winner
   where mine.history is not null
 )
 select participant,jsonb_agg(entry order by seq,first_day) from report group by participant
$$;

-- Authoritative, non-blocking warnings from the same revision as the publication.
-- Winner categories can legitimately have no winner and are not missing ratings.
create function diary.warning_summary(c uuid) returns jsonb language sql stable set search_path='' as $$
 with daily as materialized (select * from diary.daily(c) where not winner),
 totals as (select nid,subject,count(*) as days,count(val) as scored from daily group by nid,subject)
 select jsonb_build_object(
   'missing_scores',(select count(*) from daily where val is null),
   'below_threshold',(select count(*) from totals where scored*2<days),
   'unmarked_attendance',(select count(*) from diary.days(c) d where not exists(
      select from diary.presence p where p.camp=c and p.participant=d.participant and p.day=d.day)))
$$;

create function diary.notify_allowed(c uuid,v int,u uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from diary.snapshots s join public.camp_participants p on p.id=s.participant
   join public.users a on a.id=u and a.notifications_enabled and a.telegram_id>0
   where s.camp=c and s.version=v and p.camp_id=c
   and s.player is not distinct from p.player_id and s.guest_owner is not distinct from p.owner_user_id
   and public.camp_notify_enabled((select club from diary.books where camp=c)) and diary.related(p.id,u)
   and (s.player is not null or (s.guest_owner=u and exists(select from diary.preferences f
     where f.participant=p.id and f.account=u and f.enabled))))
$$;
create function diary.publish(c uuid,v int,why text) returns void language plpgsql set search_path='' as $$
begin
 insert into diary.publications(camp,version,actor,reason) values(c,v,auth.uid(),why);
 insert into diary.snapshots
 select c,v,p.id,p.player_id,p.owner_user_id,coalesce(r.results,'[]')
 from public.camp_participants p left join diary.family_rows(c) r on r.pid=p.id
 where p.camp_id=c and diary.eligible(c,p.id);
 insert into diary.outbox(camp,version,recipient)
 select c,v,u from (
   select g.user_id u from diary.snapshots s join public.player_guardians g on g.player_id=s.player where s.camp=c and s.version=v
   union select guest_owner from diary.snapshots where camp=c and version=v and guest_owner is not null
 ) recipients where diary.notify_allowed(c,v,u);
 insert into public.notifications(id,user_id,kind,text,player_ids)
 select o.notification,o.recipient,'camp_diary',
   case when v=1 then 'Опубликованы итоги сборов. Откройте дневник в разделе «Сборы».'
        else 'Итоги сборов обновлены. Откройте дневник в разделе «Сборы».' end,
   (select array_agg(s.player) from diary.snapshots s where s.camp=c and s.version=v and s.player is not null and diary.related(s.participant,o.recipient))
 from diary.outbox o where o.camp=c and o.version=v;
end $$;

-- 0220 generic lease remains unchanged for non-diary rows. The old worker
-- cannot dispatch diary messages because it has no claimed-chat proof.
create or replace function public.renew_notifications(i uuid,token uuid) returns boolean
language plpgsql security definer set search_path=public as $$
begin
 if i is null or token is null then return false; end if;
 update public.notifications set claimed_at=now()
 where id=i and state='pending' and claimed_at is not null and claim_token=token
   and kind is distinct from 'camp_diary';
 return found;
end $$;
revoke all on function public.renew_notifications(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.renew_notifications(uuid,uuid) to service_role;

-- Server chooses the path using the queue row, never Edge's optional kind lookup.
-- A diary send must target the exact current Telegram chat returned by claim;
-- on mismatch or revoked access terminally skip that logical notification.
create function public.renew_notifications_v2(i uuid,token uuid,expected_chat bigint) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_recipient uuid;
begin
 if i is null or token is null then return false; end if;
 if not exists(select from public.notifications n where n.id=i and n.kind='camp_diary') then
   return public.renew_notifications(i,token);
 end if;
 select n.user_id into v_recipient from public.notifications n
 where n.id=i and n.kind='camp_diary' and n.state='pending' and n.claimed_at is not null and n.claim_token=token
 for update;
 if not found then return false; end if;
 if expected_chat is null or expected_chat<=0 or not exists(
   select from public.users u where u.id=v_recipient and u.telegram_id=expected_chat
 ) or not exists(
   select from diary.outbox o where o.notification=i and o.recipient=v_recipient
     and diary.notify_allowed(o.camp,o.version,o.recipient)
 ) then
   update public.notifications set state='skipped',last_error='diary access revoked or chat changed' where id=i;
   return false;
 end if;
 update public.notifications set claimed_at=now()
 where id=i and state='pending' and claimed_at is not null and claim_token=token;
 return found;
end $$;
revoke all on function public.renew_notifications_v2(uuid,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.renew_notifications_v2(uuid,uuid,bigint) to service_role;

create function public.camp_diary_list() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'start',c.starts_on,'role',diary.role_for(c.id)) order by c.starts_on desc),'[]')
 from public.camps c where diary.role_for(c.id) is not null
$$;
create function public.camp_diary_read(cid uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r text:=diary.role_for(cid); b diary.books; k public.camps;
begin
 if r is null then raise exception 'forbidden' using errcode='42501'; end if;
 select * into k from public.camps where id=cid;
 select * into b from diary.books where camp=cid;
 return jsonb_build_object('role',r,'me',auth.uid(),'name',k.name,'start',k.starts_on,'end',k.ends_on,
   'revision',coalesce(b.revision,0),'version',coalesce(b.version,0),'phase',coalesce(b.phase,'new'),
   'warnings',case when r='owner' then diary.warning_summary(cid) else null end,
   'people',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(pl.full_name,p.guest_name),
     'guest',p.player_id is null,'last',e.last_day) order by coalesce(pl.full_name,p.guest_name),p.id)
     from public.camp_participants p left join public.players pl on pl.id=p.player_id and pl.club_id=k.club_id
     left join diary.departures e on e.camp=cid and e.participant=p.id
     where p.camp_id=cid and diary.eligible(cid,p.id)),'[]'),
   'staff',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.display_name,'user',t.user_id,
     'enabled',coalesce(s.enabled and s.account=t.user_id,false)) order by t.display_name)
     from public.trainers t left join diary.staff s on s.camp=cid and s.trainer=t.id
     where t.club_id=k.club_id and t.status='active' and t.user_id is not null and (r<>'coach' or s.enabled and s.account=t.user_id)),'[]'),
   'units',coalesce((select jsonb_agg(to_jsonb(u) order by u.kind,u.name) from diary.units u where camp=cid),'[]'),
   'categories',coalesce((select jsonb_agg(to_jsonb(a) order by seq) from diary.categories a where camp=cid),'[]'),
   'moves',coalesce((select jsonb_agg(to_jsonb(m) order by day) from diary.moves m where camp=cid),'[]'),
   'presence',coalesce((select jsonb_agg(to_jsonb(h)) from diary.presence h where camp=cid),'[]'),
   'marks',coalesce((select jsonb_agg(to_jsonb(m)) from diary.marks m where camp=cid and value is not null),'[]'),
   'ranking',diary.ranking(cid),
   'authors',coalesce((select jsonb_object_agg(u.id,coalesce(u.display_name,'—')) from public.users u
     where u.id in (select author from diary.marks where camp=cid union select actor from diary.audit where camp=cid)),'{}'),
   'history',case when r<>'coach' then coalesce((select jsonb_agg(to_jsonb(a)-'request' order by revision desc) from
     (select * from diary.audit where camp=cid order by revision desc limit 100) a),'[]') else '[]' end);
end $$;

create function public.camp_diary_family(cid uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare b diary.books;
begin
 if auth.uid() is null then raise exception 'forbidden' using errcode='42501'; end if;
 select d.* into b from diary.books d join public.camps c on c.id=d.camp and c.club_id=d.club where d.camp=cid;
 if not exists(select from public.camp_participants p where p.camp_id=cid and diary.related(p.id,auth.uid()))
   or exists(select from diary.books where camp=cid and b.camp is null) then
   return jsonb_build_object('started',false,'version',0,'children','[]'::jsonb);
 end if;
 -- No draft scores are exposed to families. Own registration metadata remains
 -- available before publication for existing consent; no guest access is added.
 return jsonb_build_object('started',b.camp is not null,'version',coalesce(b.version,0),'children',coalesce((
   select jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(pl.full_name,p.guest_name),'guest',p.player_id is null,
     'notify',coalesce(f.enabled,false),'results',case when b.version>0 then (
       -- Comparison fields remain private until an approved anonymity threshold exists.
       select coalesce(jsonb_agg(e.value - 'average' - 'best' order by e.ordinality),'[]'::jsonb)
       from jsonb_array_elements(s.results) with ordinality e
     ) else null end) order by p.id)
   from public.camp_participants p
   left join public.players pl on pl.id=p.player_id
   left join diary.preferences f on f.participant=p.id and f.account=auth.uid()
   left join diary.snapshots s on s.camp=cid and s.version=b.version and s.participant=p.id
     and s.player is not distinct from p.player_id and s.guest_owner is not distinct from p.owner_user_id
   where p.camp_id=cid and diary.related(p.id,auth.uid()) and (coalesce(b.version,0)=0 or s.participant is not null)
 ),'[]'));
end $$;

-- Согласие гостя хранится с момента заявки. До решения администратора его тоже можно отозвать.
create table diary.application_consent(
 application uuid primary key references public.camp_applications(id) on delete cascade,
 enabled boolean not null, changed timestamptz not null default now()
);
alter table diary.application_consent enable row level security;
revoke all on diary.application_consent from public,anon,authenticated,service_role;

create function public.camp_diary_apply(cid uuid,child text,birth date,parent text,phone text,tid uuid,notify_me boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare aid uuid;
begin
 if auth.uid() is null or exists(select from public.child_links where user_id=auth.uid())
   or exists(select from public.users where id=auth.uid() and chosen_role='child')
   then raise exception 'forbidden' using errcode='42501'; end if;
 aid:=public.camp_apply(cid,child,birth,parent,phone,tid,null);
 insert into diary.application_consent values(aid,coalesce(notify_me,false),now());
 return aid;
end $$;
create function diary.copy_choice() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into diary.preferences(participant,account,enabled,changed)
 select new.participant_id,new.owner_user_id,f.enabled,f.changed from diary.application_consent f
 join public.camp_participants p on p.id=new.participant_id and p.owner_user_id=new.owner_user_id and p.camp_id=new.camp_id
 where f.application=new.id on conflict do nothing;
 return new;
end $$;
create trigger diary_guest after update of participant_id on public.camp_applications
 for each row when (new.participant_id is not null and old.participant_id is null) execute function diary.copy_choice();

create function public.camp_diary_pending(cid uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.child_name,'notify',f.enabled)),'[]')
 from public.camp_applications a join diary.application_consent f on f.application=a.id
 where a.camp_id=cid and a.owner_user_id=auth.uid() and a.status='new'
   and exists(select from public.users u where u.id=auth.uid() and u.chosen_role is distinct from 'child')
   and not exists(select from public.child_links l where l.user_id=auth.uid())
$$;
-- Stage A: guest admission wrapper remains dormant until the approved guest route is verified.
revoke all on function public.camp_diary_apply(uuid,text,date,text,text,uuid,boolean),public.camp_diary_pending(uuid) from public,anon,authenticated,service_role;
grant execute on function public.camp_diary_pending(uuid) to authenticated;

create function public.camp_diary_consent(pid uuid,enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.users u where u.id=auth.uid() and u.chosen_role is distinct from 'child')
   or exists(select from public.child_links l where l.user_id=auth.uid()) then
   raise exception 'forbidden' using errcode='42501'; end if;
 perform 1 from public.camp_applications where id=pid and owner_user_id=auth.uid() and status='new' for update;
 if found then
   update diary.application_consent set enabled=$2,changed=clock_timestamp() where application=pid;
   if found then return; end if;
 end if;
 if not exists(select from public.camp_participants where id=pid and owner_user_id=auth.uid() and player_id is null)
 then raise exception 'forbidden' using errcode='42501'; end if;
 insert into diary.preferences(participant,account,enabled) values(pid,auth.uid(),enabled)
 on conflict(participant,account) do update set enabled=excluded.enabled,changed=clock_timestamp();
end $$;

create function public.camp_diary_write(cid uuid,expected int,request_id uuid,op text,payload jsonb) returns int
language plpgsql security definer set search_path='' as $$
declare k public.camps; b diary.books; r text; actor_id uuid:=auth.uid(); prev jsonb; old diary.audit;
 d date:=(payload->>'day')::date; pid uuid:=(payload->>'participant')::uuid; target uuid:=(payload->>'subject')::uuid;
 author_id uuid:=coalesce((payload->>'author')::uuid,auth.uid()); unit_id uuid:=(payload->>'unit')::uuid;
 nid uuid:=(payload->>'nomination')::uuid; a diary.categories; score int:=(payload->>'value')::int;
 title text:=nullif(btrim(payload->>'name'),''); why text:=nullif(btrim(payload->>'reason'),''); person public.camp_participants;
begin
 if actor_id is null or diary.role_for(cid) is null then raise exception 'forbidden' using errcode='42501'; end if;
 select * into k from public.camps where id=cid for update;
 r:=diary.role_for(cid);
 if r is null or request_id is null or op is null or jsonb_typeof(payload) is distinct from 'object'
   or length(payload::text)>2000 or length(title)>80 or length(why)>400 then raise exception 'forbidden' using errcode='42501'; end if;
 -- Role authorization also precedes idempotent replay; a downgraded former owner
 -- cannot use an old publish/correct request as if still authorized.
 if (op in ('publish','correct') and r<>'owner') or (r='coach' and op not in ('presence','score'))
   then raise exception 'forbidden' using errcode='42501'; end if;
 select * into old from diary.audit where camp=cid and actor=actor_id and request=request_id;
 if found then
   if old.operation<>op or old.body<>payload then raise exception 'request reused'; end if;
   return old.revision;
 end if;
 if op='create' and r in ('owner','admin') and expected=0 then
   insert into diary.books(camp,club) values(cid,k.club_id) on conflict do nothing;
 end if;
 select * into b from diary.books where camp=cid for update;
 if not found or expected is distinct from b.revision then raise exception 'diary changed'; end if;
 if (op in ('publish','correct') and r<>'owner') or (b.phase='correction' and r<>'owner')
   or (r='coach' and op not in ('presence','score')) then raise exception 'forbidden' using errcode='42501'; end if;
 if (b.phase='published')<>(op='correct') then raise exception 'diary locked'; end if;
 if op in ('presence','assign','score') and (d is null or d not between k.starts_on and k.ends_on
   or (op<>'assign' and d>public.tbilisi_day(now()))) then raise exception 'invalid day'; end if;
 if op in ('presence','assign','departure') then
   select * into person from public.camp_participants where id=pid and camp_id=cid and status='registered' for share;
   if not found or not diary.eligible(cid,pid) or (op<>'departure' and exists(select from diary.departures where participant=pid and camp=cid and last_day<d))
     then raise exception 'invalid participant'; end if;
 end if;
 case op
 when 'create' then
   if b.revision<>0 then raise exception 'diary changed'; end if;
   insert into diary.categories(camp,name,winner,room) values
     (cid,'Дисциплина',false,false),(cid,'Инициативность',false,false),(cid,'Спортивный прогресс',false,false),
     (cid,'Командный дух',false,false),(cid,'Самоотдача',false,false),(cid,'Лучший игрок дня',true,false),
     (cid,'Самый дисциплинированный участник дня',true,false),(cid,'Самый активный участник дня',true,false),
     (cid,'Чистота и порядок',false,true),(cid,'Самая аккуратная комната',true,true);
 when 'staff' then
   select to_jsonb(s) into prev from diary.staff s where s.camp=cid and s.trainer=(payload->>'id')::uuid;
   insert into diary.staff(camp,trainer,account,enabled)
   select cid,t.id,t.user_id,(payload->>'enabled')::boolean from public.trainers t
     where t.club_id=k.club_id and t.id=(payload->>'id')::uuid and t.status='active' and t.user_id is not null
   on conflict(camp,trainer) do update set enabled=excluded.enabled,account=excluded.account;
   if not found then raise exception 'invalid trainer'; end if;
 when 'room','group' then
   insert into diary.units(camp,kind,name) values(cid,op,title);
 when 'assign' then
   if unit_id is not null and not exists(select from diary.units where id=unit_id and camp=cid and kind=payload->>'kind')
     then raise exception 'invalid unit'; end if;
   prev:=jsonb_build_object('unit',diary.place(cid,pid,payload->>'kind',d));
   insert into diary.moves values(cid,pid,payload->>'kind',d,unit_id)
   on conflict(camp,participant,kind,day) do update set unit=excluded.unit;
 when 'departure' then
   if d is not null and d not between k.starts_on and k.ends_on then raise exception 'invalid day'; end if;
   select to_jsonb(e) into prev from diary.departures e where camp=cid and participant=pid;
   insert into diary.departures values(cid,pid,d) on conflict(camp,participant) do update set last_day=excluded.last_day;
 when 'presence' then
   select to_jsonb(h) into prev from diary.presence h where camp=cid and participant=pid and day=d;
   insert into diary.presence values(cid,pid,d,(payload->>'present')::boolean)
   on conflict(camp,participant,day) do update set present=excluded.present;
 when 'category' then
   if unit_id is not null and not exists(select from diary.units where id=unit_id and camp=cid and kind='group')
     then raise exception 'invalid unit'; end if;
   if nid is null then
     insert into diary.categories(camp,name,winner,room,team) values(cid,title,(payload->>'winner')::boolean,(payload->>'room')::boolean,unit_id);
   else
     select to_jsonb(x) into prev from diary.categories x where id=nid and camp=cid;
     update diary.categories set name=coalesce(title,name),enabled=coalesce((payload->>'enabled')::boolean,enabled) where id=nid and camp=cid;
     if not found then raise exception 'invalid category'; end if;
   end if;
 when 'score' then
   if r='coach' and author_id<>actor_id then raise exception 'forbidden' using errcode='42501'; end if;
   select * into a from diary.categories where id=nid and camp=cid and enabled;
   if not found or (a.winner and score<>1) or (score is null and why is null) then raise exception 'invalid score'; end if;
   select to_jsonb(m) into prev from diary.marks m where camp=cid and nomination=nid and subject=target and day=d and author=author_id;
   if (author_id<>actor_id or score is null) and (prev->>'value') is null then raise exception 'invalid author'; end if;
   if not exists(select from diary.days(cid) h where h.day=d and
     case when a.room then h.room=target else h.participant=target and h.present and (a.team is null or h.team=a.team) end)
     then raise exception 'not eligible'; end if;
   insert into diary.marks values(cid,nid,target,d,author_id,score)
     on conflict(camp,nomination,subject,day,author) do update set value=excluded.value;
 when 'ready' then
   if b.phase<>'draft' then raise exception 'diary locked'; end if;
   update diary.books set phase='ready' where camp=cid;
 when 'correct' then
   if why is null then raise exception 'reason required'; end if;
   update diary.books set phase='correction',reason=why where camp=cid;
 when 'publish' then
   prev:=diary.warning_summary(cid);
   if (coalesce((prev->>'missing_scores')::bigint,0)>0 or coalesce((prev->>'below_threshold')::bigint,0)>0
       or coalesce((prev->>'unmarked_attendance')::bigint,0)>0)
      and (payload->'acknowledge_warnings') is distinct from 'true'::jsonb
   then raise exception 'publication warnings require confirmation' using errcode='22023'; end if;
   perform diary.publish(cid,b.version+1,b.reason);
   update diary.books set phase='published',version=version+1,reason=null where camp=cid;
 else raise exception 'invalid action';
 end case;
 update diary.books set revision=revision+1,phase=case when phase='ready' and op<>'ready' then 'draft' else phase end
 where camp=cid returning revision into b.revision;
 insert into diary.audit(camp,revision,actor,request,operation,body,previous) values(cid,b.revision,actor_id,request_id,op,payload,prev);
 return b.revision;
end $$;
revoke all on all functions in schema diary from public,anon,authenticated,service_role;
revoke all on function public.camp_diary_read(uuid), public.camp_diary_list(), public.camp_diary_write(uuid,int,uuid,text,jsonb),
 public.camp_diary_family(uuid), public.camp_diary_consent(uuid,boolean) from public,anon,service_role;
grant execute on function public.camp_diary_read(uuid), public.camp_diary_list(), public.camp_diary_write(uuid,int,uuid,text,jsonb),
 public.camp_diary_family(uuid), public.camp_diary_consent(uuid,boolean) to authenticated;
commit;
