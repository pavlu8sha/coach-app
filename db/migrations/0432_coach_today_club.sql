-- 0432 (#1445, #1365): a single scoped Today API and matches through the current club's ISO week.
-- Existing 0318/0356/0422 behavior is retained for old web; no writes or table grants.
begin;
do $guard$
begin
  if exists(select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_club') then
    raise exception '0432 refuses a preexisting coach Today endpoint' using errcode='55000';
  end if;
  if not (not exists (
  select from (values
    ('public.coach_today(text)','coach_today','6c541d2afa0eedd26e4e8c88dcdd500815942ce3a1f06441e0e961e99e6179ef','297cb63ebc06e49c4cd433027c7dee4fc84e0c55bbd1d22279d79b4f73979f33'),
    ('public.coach_today_schedule(text)','coach_today_schedule','8cbbfb0f0763a9abb273da03e95c8e9dfac68f589f3cb0d04869e1124e58d824','fb8b4fe13e10f732802f31a2536f7cb96b2e60647110dd613d7aa9d7e925619d')
  ) expected(signature,fn,pre_hash,post_hash)
  where not exists(select from pg_catalog.pg_proc p
    where p.oid=pg_catalog.to_regprocedure(expected.signature)
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.proconfig=array['search_path=""']
      and p.pronargdefaults=0 and p.proargmodes is null and p.proowner=current_user::pg_catalog.regrole::pg_catalog.oid
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))
      and p.proargnames=array['p_block']
      and (select count(*) from pg_catalog.pg_proc q where q.pronamespace='public'::pg_catalog.regnamespace and q.proname=expected.fn)=1
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')=case when pg_catalog.to_regprocedure('public.club_tz_of(uuid)') is null then expected.pre_hash else expected.post_hash end)
) and (
  (pg_catalog.to_regprocedure('public.club_tz_of(uuid)') is null and pg_catalog.to_regprocedure('public.club_tz()') is null)
  or (exists(select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.club_tz()')
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='sql')
      and p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=""']
      and p.prorettype='pg_catalog.text'::pg_catalog.regtype and p.pronargdefaults=0
      and p.proowner=current_user::pg_catalog.regrole::pg_catalog.oid
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='56cdb6b45a57a66304023bc07bbb5621ead16f5b215b01f9f7d9791015c264db'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not exists(select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee not in (select oid from pg_catalog.pg_roles where rolname in ('authenticated','service_role')) or a.is_grantable))))
    and exists(select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.club_tz_of(uuid)')
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='sql')
      and p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=""']
      and p.prorettype='pg_catalog.text'::pg_catalog.regtype and p.pronargdefaults=0 and p.proargnames=array['c']
      and p.proowner=current_user::pg_catalog.regrole::pg_catalog.oid
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='d220dddd0a51f0ab552fe21ace91e3e6dbe39bf42dadf576f20f7f26b7084075'
      and not pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists(select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantee<>p.proowner or a.grantor<>p.proowner)))
)) then
    raise exception '0432 requires canonical 0318, 0422 and a consistent 0424 state' using errcode='55000';
  end if;
end $guard$;

create function public.coach_today_club(p_club uuid,p_block text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  me uuid := public.current_user_id();
  club uuid;
  actor_role text;
  tz text := 'Asia/Tbilisi';
  at_now timestamptz := pg_catalog.now();
  d date;
  week_start date;
  week_end date;
  week_until timestamptz;
  assigned boolean;
  base jsonb;
  items jsonb;
begin
  if me is null then raise exception 'forbidden' using errcode='42501'; end if;
  if p_club is null then raise exception 'club required' using errcode='22023'; end if;
  select u.club_id,u.chosen_role into club,actor_role from public.users u where u.id=me;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  -- No legacy sole-club fallback for the new scoped API.
  if club is distinct from p_club or public.club_event_current_club() is distinct from club then
    raise exception 'club changed' using errcode='KS432';
  end if;
  if p_block is null or p_block not in ('context','day','pending','matches','club-matches') then
    raise exception 'invalid block' using errcode='22023';
  end if;
  -- Preserve the canonical 0318/0422 coach permission; registry assignment
  -- decides own details, not the permission to see club-wide summaries.
  if actor_role='child' or exists(select 1 from public.child_links l where l.user_id=me)
    or not exists(select 1 from public.coach_groups cg join public.groups g on g.id=cg.group_id
      where cg.user_id=me and g.club_id=club) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  -- 0424 is a separately released dependency. Its explicit-club helper is
  -- used only when present; the variable prevents later broad fixed-zone rewriting.
  if pg_catalog.to_regprocedure('public.club_tz_of(uuid)') is not null then
    select public.club_tz_of(club) into tz;
    if pg_catalog.to_regprocedure('public.club_tz()') is null then
      raise exception 'club time zone unavailable' using errcode='55000';
    end if;
    -- The rewritten 0422 helper must use the same zone, not a different
    -- transaction context whose local date may happen to be identical.
    if public.club_tz() is distinct from tz then
      raise exception 'club time zone unavailable' using errcode='55000';
    end if;
  elsif pg_catalog.to_regprocedure('public.club_tz()') is not null then
    raise exception 'club time zone unavailable' using errcode='55000';
  end if;
  if tz is null or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=tz) then
    raise exception 'club time zone unavailable' using errcode='55000';
  end if;
  d := (at_now at time zone tz)::date;
  week_start := pg_catalog.date_trunc('week', at_now at time zone tz)::date;
  week_end := week_start+6;
  week_until := (week_end+1)::timestamp at time zone tz;
  select exists (
    select 1 from public.trainers t join public.trainer_groups a on a.trainer_id=t.id and a.club_id=t.club_id
    join public.coach_groups cg on cg.user_id=t.user_id and cg.group_id=a.group_id
    join public.groups g on g.id=a.group_id and g.club_id=club
    where t.club_id=club and t.user_id=me and t.status='active'
      and a.valid_from<=d and (a.valid_to is null or a.valid_to>=d)
  ) into assigned;
  if p_block in ('day','pending') then
    base := public.coach_today_schedule(p_block);
    -- The older 0422 body remains unchanged; it must agree with the verified
    -- scope/time and assignment before any of its rows enter the new envelope.
    if base->>'day' is distinct from d::text or base->'assigned' is distinct from to_jsonb(assigned)
      or jsonb_typeof(base->'items') is distinct from 'array' then
      raise exception 'club schedule context unavailable' using errcode='55000';
    end if;
    items := base->'items';
  elsif p_block='context' then
    items := '[]'::jsonb;
  else
    select coalesce(jsonb_agg(jsonb_build_object('team',m.team,'opponent',m.opponent,'venue',m.venue,
      'day',to_char(m.local_start,'YYYY-MM-DD'),'time',to_char(m.local_start,'HH24:MI'))
      || case when m.own then jsonb_build_object('id',m.id) else '{}'::jsonb end
      order by m.starts_at,m.id),'[]'::jsonb) into items
    from (
      select x.id,x.team,x.opponent,x.venue,x.starts_at,x.starts_at at time zone tz as local_start,
        exists (
          select 1 from public.trainers t
          join public.trainer_groups a on a.trainer_id=t.id and a.club_id=t.club_id
          join public.coach_groups cg on cg.user_id=t.user_id and cg.group_id=a.group_id
          join public.groups g on g.id=a.group_id and g.club_id=club
          where t.club_id=club and t.user_id=me and t.status='active'
            and x.team in (g.name,regexp_replace(g.name,'-[A-Z]$',''))
            and exists(select 1 from public.trainer_groups n where n.trainer_id=t.id and n.club_id=club and n.group_id=a.group_id
              and n.valid_from<=d and (n.valid_to is null or n.valid_to>=d))
            and (x.starts_at at time zone tz)::date between a.valid_from and coalesce(a.valid_to,'infinity'::date)
        ) as own
      from public.matches x
      where x.club_id=club and x.lifecycle_status='published' and x.cancelled_at is null
        and not x.technical and x.goals_for is null and x.goals_against is null
        and x.starts_at>=at_now and x.starts_at<week_until
    ) m where m.own or p_block='club-matches';
  end if;
  return jsonb_build_object('club_id',club,'time_zone',tz,'day',d,'assigned',assigned,
    'week_start',week_start,'week_end',week_end,'items',items);
end
$$;
revoke all on function public.coach_today_club(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.coach_today_club(uuid,text) to authenticated;
do $guard$
begin
  if not (exists(select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today_club(uuid,text)')
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.proconfig=array['search_path=""']
      and p.pronargdefaults=0 and p.proargmodes is null and p.proowner=current_user::pg_catalog.regrole::pg_catalog.oid
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))
      and p.proargnames=array['p_club','p_block']
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='5bc87b27d66f5b37f614490cebf4588e5f0c483d200a5493e81a9b69f0670584'
      and (select count(*) from pg_catalog.pg_proc q where q.pronamespace='public'::pg_catalog.regnamespace and q.proname='coach_today_club')=1)) then
    raise exception '0432 unexpected definition or grants' using errcode='55000';
  end if;
end $guard$;
commit;
