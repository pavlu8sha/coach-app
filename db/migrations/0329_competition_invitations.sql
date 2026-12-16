-- #987. Отдельные ответы семей, без записи в состав и финансовые таблицы.
begin;
create schema competition;
revoke all on schema competition from public,anon,authenticated,service_role;
create table competition.events(
 id uuid primary key, club uuid not null references public.clubs, tournament uuid unique references public.tournaments,
 info jsonb not null, revision int not null default 0, state text not null check(state in ('draft','open','cancelled','finished')),
 deadline timestamptz not null, unique(id,club)
);
create table competition.invites(
 event uuid, club uuid not null, player uuid, active boolean not null, cycle int not null, rev int not null,
 answer text check(answer in ('yes','no')), replied timestamptz, responder uuid, sent timestamptz not null,
 reminded timestamptz, primary key(event,player), foreign key(event,club) references competition.events(id,club),
 foreign key(player,club) references public.players(id,club_id)
);
create table competition.history(
 actor uuid, request uuid, event uuid not null references competition.events, action text not null,
 payload jsonb not null, previous jsonb, created timestamptz default clock_timestamp(), primary key(actor,request)
);
create table competition.delivery(
 id uuid primary key default gen_random_uuid(),event uuid,player uuid,recipient uuid,action text not null,
 request uuid not null,created timestamptz default clock_timestamp(),
 foreign key(event,player) references competition.invites, unique(event,player,recipient,request)
);
alter table competition.events enable row level security;
alter table competition.invites enable row level security;
alter table competition.history enable row level security;
alter table competition.delivery enable row level security;
revoke all on all tables in schema competition from public,anon,authenticated,service_role;

create function competition.family(p uuid,u uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.player_guardians g join public.users a on a.id=g.user_id
 where g.player_id=p and g.user_id=u and public.parent_access_ok(u,p)
 and a.chosen_role is distinct from 'child' and not exists(select from public.child_links l where l.user_id=u))
$$;
create function competition.people(c uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name,'team',gr.name,'year',extract(year from p.birth_date),
 'active',p.status='active','parents',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.display_name,
 'telegram',a.notifications_enabled and a.telegram_id>0) order by a.id) from public.player_guardians g join public.users a on a.id=g.user_id
 where g.player_id=p.id and competition.family(p.id,a.id)),'[]')) order by p.full_name,p.id),'[]')
 from public.players p left join public.groups gr on gr.id=p.group_id and gr.club_id=c where p.club_id=c
 and (p.status='active' or exists(select from competition.invites i where i.player=p.id))
$$;

create function competition.notice(e uuid,p uuid,k text,r uuid) returns void language plpgsql set search_path='' as $$
begin
 update public.notifications n set state='skipped',last_error='superseded'
 from competition.delivery d where d.event=e and d.player=p and n.id=d.id and n.state='pending';
 if k='stop' then return; end if;
 with queued as (
 insert into competition.delivery(event,player,recipient,action,request)
 select e,p,u.id,k,r from public.player_guardians g join public.users u on u.id=g.user_id
 where g.player_id=p and competition.family(p,u.id) and u.notifications_enabled and u.telegram_id>0
 on conflict do nothing returning id,recipient)
 insert into public.notifications(id,user_id,kind,text,player_ids)
 select id,recipient,'competition_invite',case k
 when 'cancel' then 'Соревнование отменено.'
 when 'remove' then 'Приглашение отозвано.'
 when 'change' then 'Условия соревнования изменились. Проверьте ответ.'
 when 'remind' then 'Ждем ответа на приглашение.'
 else 'Новое приглашение на соревнование.' end || ' Откройте «Профиль → Приглашения» в приложении. https://t.me/kicksapp?startapp=invitations',array[p] from queued;
end $$;

-- Перед отправкой tg-notify продлевает аренду. Возврат NULL делает renew_notifications=false.
create function competition.guard_delivery() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from competition.delivery d join public.users u on u.id=d.recipient
 where d.id=new.id and u.id=new.user_id and u.notifications_enabled and competition.family(d.player,u.id)) then
 return null;
 end if;
 return new;
end $$;
create trigger competition_renew before update of claimed_at on public.notifications for each row
 when (new.kind='competition_invite' and new.claimed_at is not null and old.claim_token is not null and new.claim_token=old.claim_token)
 execute function competition.guard_delivery();

create function public.competition_api(op text, body jsonb default '{}', request_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid(); c uuid:=public.club_event_current_club(); eid uuid:=(body->>'id')::uuid;
 pid uuid:=(body->>'player')::uuid; e competition.events; i competition.invites; old competition.history;
 info jsonb:=body->'info'; people jsonb; selected uuid[]; tid uuid:=(body->>'tournament')::uuid;
 start_day date:=(info->>'start')::date; last_day date:=(info->>'end')::date;
 starts timestamptz; due timestamptz; t public.tournaments; before_data jsonb; changed boolean;
 first_send boolean; moment timestamptz; prev int; k text; target uuid; is_staff boolean;
begin
 if u is null or exists(select from public.child_links where user_id=u) or exists(select from public.users where id=u and chosen_role='child')
 then raise exception 'forbidden' using errcode='42501'; end if;
 is_staff:=coalesce(c is not null and (public.is_admin() or owner_private.is_owner(c)),false);
 if op='family' then
 return jsonb_build_object('staff',is_staff,'rows',coalesce((
 select jsonb_agg(jsonb_build_object('id',a.id,'info',a.info,'state',a.state,'player',p.id,'name',p.full_name,
 'answer',x.answer,'rev',x.rev,'replied',x.replied,'sent',x.sent,'deadline',a.deadline,
 'editable',a.state='open' and a.deadline>now()) order by a.deadline desc,p.id)
 from competition.invites x join competition.events a on a.id=x.event join public.players p on p.id=x.player
 where x.active and a.state<>'draft' and competition.family(p.id,u)),'[]'));
 end if;
 if op is null or op not in ('admin','draft','publish','cancel','remind','answer') or (op<>'answer' and not is_staff)
 then raise exception 'forbidden' using errcode='42501'; end if;
 if op='admin' then
 people:=competition.people(c);
 return jsonb_build_object('people',people,'stamp',md5(people::text),
 'tournaments',coalesce((select jsonb_agg(jsonb_build_object('id',z.id,'name',coalesce(z.name,z.team),'team',z.team,'kind',z.kind,'start',z.starts_on,'fee',z.fee))
 from public.tournaments z where z.club_id=c and z.status='active'),'[]'),
 'events',coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('rows',coalesce((
 select jsonb_agg(to_jsonb(x)||jsonb_build_object('delivery',coalesce((
 select jsonb_agg(jsonb_build_object('recipient',d.recipient,'state',coalesce(n.state,'archived'),'queued',d.created,'sent',n.sent_at,'action',d.action)
 order by d.created desc) from competition.delivery d left join public.notifications n on n.id=d.id
 where d.event=x.event and d.player=x.player),'[]'))) from competition.invites x where x.event=a.id),'[]'))
 order by a.deadline desc) from competition.events a where a.club=c),'[]'));
 end if;
 if request_id is null or eid is null then raise exception 'missing key'; end if;
 perform pg_advisory_xact_lock(hashtextextended(eid::text,987));
 select * into e from competition.events where id=eid for update;
 if op='answer' then
 if not competition.family(pid,u) then raise exception 'forbidden' using errcode='42501'; end if;
 elsif e.club is not null and e.club<>c then raise exception 'forbidden' using errcode='42501'; end if;
 select * into old from competition.history where actor=u and request=request_id;
 if found then
 if old.payload<>body or old.action<>op then raise exception 'key reused'; end if;
 return 'true';
 end if;
 moment:=clock_timestamp();
 if op='answer' then
 select * into i from competition.invites where event=eid and player=pid and active for update;
 if not found or e.state<>'open' or moment>=e.deadline or coalesce(body->>'answer','') not in ('yes','no')
 then raise exception 'closed'; end if;
 if i.rev is distinct from (body->>'rev')::int then raise exception 'conflict' using errcode='PT409'; end if;
 before_data:=to_jsonb(i);
 if i.answer is distinct from body->>'answer' then
 update competition.invites set answer=body->>'answer',responder=u,replied=moment,rev=rev+1 where event=eid and player=pid;
 perform competition.notice(eid,pid,'stop',request_id);
 end if;
 else
 if coalesce(e.revision,0) is distinct from (body->>'revision')::int or e.state in ('finished','cancelled')
 or (e.id is null and op not in ('publish','draft')) then raise exception 'conflict' using errcode='PT409'; end if;
 before_data:=jsonb_build_object('event',to_jsonb(e),'rows',(select jsonb_agg(x) from competition.invites x where x.event=eid));
 if op='cancel' then
 if e.state<>'open' then raise exception 'closed'; end if;
 if nullif(btrim(body->>'reason'),'') is null then raise exception 'reason'; end if;
 update competition.events set state='cancelled' where id=eid;
 perform competition.notice(eid,x.player,'cancel',request_id) from competition.invites x where x.event=eid and x.active;
 else
 people:=competition.people(c);
 if body->>'stamp' is distinct from md5(people::text) then raise exception 'conflict' using errcode='PT409'; end if;
 select array_agg(distinct v::uuid) into selected from jsonb_array_elements_text(body->'players') v;
 if op='remind' then
 if e.state<>'open' or moment>=e.deadline or selected is null then raise exception 'closed'; end if;
 foreach target in array selected loop
 update competition.invites set reminded=moment where event=eid and player=target and active and answer is null
 and (reminded is null or reminded<=moment-interval '24 hours');
 if not found or not exists(select from public.player_guardians g join public.users a on a.id=g.user_id
 where g.player_id=target and a.notifications_enabled and a.telegram_id>0 and competition.family(target,a.id))
 then raise exception 'conflict' using errcode='PT409'; end if;
 perform competition.notice(eid,target,'remind',request_id);
 end loop;
 else
 if e.state='open' and op='draft' then raise exception 'closed'; end if;
 if info is null or jsonb_typeof(info)<>'object'
 or info-array['kind','name','start','end','place','terms','time','fee','until']<>'{}'::jsonb
 or exists(select from jsonb_each(info) f where (f.key='fee' and jsonb_typeof(f.value) not in ('number','null'))
   or (f.key<>'fee' and jsonb_typeof(f.value) not in ('string','null')))
 or start_day not between date '2000-01-01' and date '2100-12-31' or length(info::text)>6000 or
 coalesce(info->>'kind','') not in ('cup','festival','championship','other') or nullif(trim(info->>'name'),'') is null
 or start_day is null or last_day is null or last_day<start_day or last_day-start_day>365 or
 (info->>'fee')::numeric<0 or (info->>'fee')::numeric<>round((info->>'fee')::numeric,2)
 then raise exception 'invalid details'; end if;
 starts:=(start_day+coalesce((info->>'time')::time,time '00:00')) at time zone 'Asia/Tbilisi';
 due:=coalesce((info->>'until')::timestamp at time zone 'Asia/Tbilisi',starts);
 if op='publish' and (due<=moment or due>starts or nullif(trim(info->>'place'),'') is null or nullif(trim(info->>'terms'),'') is null
 or (selected is null and e.state is distinct from 'open')) then raise exception 'invalid deadline or details'; end if;
 if exists(select from unnest(selected) v where not exists(select from public.players p where p.id=v and p.club_id=c and p.status='active'))
 then raise exception 'invalid player'; end if;
 if e.id is not null and tid is distinct from e.tournament then raise exception 'invalid tournament'; end if;
 if tid is not null then
 select * into t from public.tournaments where id=tid and club_id=c and status='active' for share;
 if not found or t.kind<>info->>'kind' or t.fee is distinct from (info->>'fee')::numeric or (t.starts_on is not null and t.starts_on<>start_day)
 then raise exception 'tournament mismatch'; end if;
 end if;
 first_send:=e.state is distinct from 'open';
 changed:=not first_send and (e.info-'name'-'until')<>(info-'name'-'until');
 if exists(select from competition.invites x where x.event=eid and x.active and not (x.player=any(coalesce(selected,'{}'))))
 and not first_send and nullif(trim(body->>'reason'),'') is null then raise exception 'reason'; end if;
 insert into competition.events values(eid,c,tid,info,0,case when op='draft' then 'draft' else 'open' end,due)
 on conflict(id) do update set info=excluded.info,deadline=excluded.deadline,state=excluded.state,tournament=excluded.tournament;
 for i in select * from competition.invites x where x.event=eid and x.active and not(x.player=any(coalesce(selected,'{}'))) loop
 update competition.invites set active=false,rev=rev+1 where event=eid and player=i.player;
 if not first_send then perform competition.notice(eid,i.player,'remove',request_id); end if;
 end loop;
 foreach target in array coalesce(selected,'{}') loop
 select * into i from competition.invites where event=eid and player=target;
 if not found or not i.active or first_send then
 insert into competition.invites values(eid,c,target,true,1,1,null,null,null,moment,null)
 on conflict(event,player) do update set active=true,cycle=competition.invites.cycle+1,rev=competition.invites.rev+1,
 answer=null,replied=null,responder=null,sent=moment,reminded=null;
 k:='invite';
 elsif e.info<>info then
 update competition.invites set rev=rev+1,answer=case when not changed then answer end,
 replied=case when not changed then replied end,responder=case when not changed then responder end
 where event=eid and player=target;
 k:='change';
 else continue;
 end if;
 if op='publish' then perform competition.notice(eid,target,k,request_id); end if;
 end loop;
 end if;
 end if;
 update competition.events set revision=revision+1 where id=eid;
 end if;
 insert into competition.history(actor,request,event,action,payload,previous) values(u,request_id,eid,op,body,before_data);
 return 'true';
end $$;
-- Смена условий турнира переводит приглашения на повторное согласование.
create function competition.source_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare e competition.events; key uuid:=gen_random_uuid(); k text;
begin
 select * into e from competition.events where tournament=new.id and state in ('open','draft') for update;
 if not found then return new; end if;
 if new.club_id<>e.club then raise exception 'invalid club'; end if;
 if new.status in ('cancelled','finished') then
 if e.state='draft' then update competition.invites set active=false where event=e.id; end if;
 update competition.events set state=new.status,revision=revision+1 where id=e.id;
 k:=case when new.status='cancelled' then 'cancel' else 'stop' end;
 elsif (new.starts_on,new.fee,new.kind,new.team) is distinct from (old.starts_on,old.fee,old.kind,old.team) then
 update competition.events set state='draft',revision=revision+1 where id=e.id;
 k:='remove';
 else return new;
 end if;
 if e.state='open' then perform competition.notice(e.id,x.player,k,key) from competition.invites x where x.event=e.id and x.active; end if;
 insert into competition.history(actor,request,event,action,payload,previous)
 values(coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid),key,e.id,'source',jsonb_build_object('status',new.status),to_jsonb(e));
 return new;
end $$;
create trigger competition_sync after update on public.tournaments for each row execute function competition.source_changed();
revoke all on all functions in schema competition from public,anon,authenticated,service_role;
revoke all on function public.competition_api(text,jsonb,uuid) from public,anon,service_role;
grant execute on function public.competition_api(text,jsonb,uuid) to authenticated;

-- #1006: только расписание существующих подтвержденных записей выбранного ребенка.
create or replace function public.parent_calendar_additions(p_player uuid, p_from date, p_to date)
returns table(event_id text, event_date date, event_time time, event_type text, title text, location text, event_status text, attendance_status text)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  today date := (now() at time zone 'Asia/Tbilisi')::date;
  child_club uuid;
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_player is null or p_from is null or p_to is null or p_from > p_to or p_to - p_from > 180 then
    raise exception 'invalid date range' using errcode = '22023';
  end if;

  select p.club_id into child_club
    from public.players p join public.player_guardians g on g.player_id = p.id
    where p.id = p_player and g.user_id = me and public.parent_access_ok(me, p_player);
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  return query
    select 'competition:'||a.id::text||':'||d.day::date::text,d.day::date,
      case when d.day::date=(a.info->>'start')::date then (a.info->>'time')::time end,
      'competition'::text,a.info->>'name',a.info->>'place',
      case when d.day::date<today or a.state='finished' then 'past' else 'upcoming' end,null::text
    from competition.events a join competition.invites x on x.event=a.id
    cross join lateral generate_series(greatest((a.info->>'start')::date,p_from)::timestamp,
      least((a.info->>'end')::date,p_to)::timestamp,interval '1 day') d(day)
    where a.club=child_club and x.player=p_player and x.active and a.state in ('open','finished')
    union all
    select 'club_event:' || e.id::text, e.starts_on, e.starts_time, 'club_event'::text, e.name, e.place,
      case when e.status = 'cancelled' then 'cancelled' when e.status = 'finished' or e.starts_on < today then 'past' else 'upcoming' end, null::text
    from public.club_event_participants r join public.club_events e on e.id = r.event_id
    where r.player_id = p_player and r.status = 'active' and e.club_id = child_club
      and e.status in ('active','finished','cancelled') and e.starts_on between p_from and p_to
    union all
    select 'camp:' || c.id::text || ':' || d.day::date::text, d.day::date, null::time, 'camp'::text, c.name, c.location,
      case when d.day::date < today then 'past' else 'upcoming' end, null::text
    from public.camps c
    cross join lateral pg_catalog.generate_series(greatest(c.starts_on,p_from)::timestamp, least(c.ends_on,p_to)::timestamp, interval '1 day') d(day)
    where c.club_id = child_club and (c.active or c.ends_on < today) and c.starts_on <= p_to and c.ends_on >= p_from
      and exists (select 1 from public.camp_participants r where r.player_id = p_player and r.camp_id = c.id and r.status = 'registered')
    order by 2, 3 nulls last, 1;
end $$;

revoke all on function public.parent_calendar_additions(uuid,date,date) from public, anon, authenticated, service_role;
grant execute on function public.parent_calendar_additions(uuid,date,date) to authenticated;

commit;
