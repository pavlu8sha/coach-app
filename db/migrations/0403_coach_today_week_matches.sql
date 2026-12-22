-- #1365: additive read-only match list through the end of the ISO week (Tbilisi).
-- 0318 and 0356 remain compatible and unchanged. No table or write privileges added.
begin;
do $guard$
begin
  if exists (select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname in ('coach_today_week_start','coach_today_week_matches')) then
    raise exception '0403 refuses a preexisting weekly match endpoint' using errcode='55000';
  end if;
  if not (
    exists (
      select from pg_catalog.pg_proc q where q.oid=pg_catalog.to_regprocedure('public.coach_today(text)')
        and q.prosecdef and q.provolatile='s' and q.proconfig=array['search_path=""']
        and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(q.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='6c541d2afa0eedd26e4e8c88dcdd500815942ce3a1f06441e0e961e99e6179ef'
        and pg_catalog.has_function_privilege('authenticated',q.oid,'execute')
        and not pg_catalog.has_function_privilege('anon',q.oid,'execute')
        and not pg_catalog.has_function_privilege('service_role',q.oid,'execute')
    )
    and exists (
      select from pg_catalog.pg_proc q where q.oid=pg_catalog.to_regprocedure('public.coach_today_club_match()')
        and not q.prosecdef and q.provolatile='s' and q.proconfig=array['search_path=""']
        and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(q.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='a0ae7083f4976ff28ad6e146c7ff38164117c936adfc001a0f545e982f4055b1'
        and pg_catalog.has_function_privilege('authenticated',q.oid,'execute')
        and not pg_catalog.has_function_privilege('anon',q.oid,'execute')
        and not pg_catalog.has_function_privilege('service_role',q.oid,'execute')
    )
  ) then
    raise exception '0403 requires canonical 0318 and 0356' using errcode='55000';
  end if;
end $guard$;

create function public.coach_today_week_start(p_at timestamptz) returns date
language sql immutable strict security invoker set search_path='' as $sql$
  select pg_catalog.date_trunc('week', p_at at time zone 'Asia/Tbilisi')::date
$sql$;
revoke all on function public.coach_today_week_start(timestamptz) from public,anon,authenticated,service_role;

create function public.coach_today_week_matches(p_scope text) returns jsonb
language plpgsql stable security definer set search_path='' as $sql$
declare
  personal jsonb;
  v_club uuid;
  v_now timestamptz := pg_catalog.now();
  v_week date := public.coach_today_week_start(v_now);
  v_day date := (v_now at time zone 'Asia/Tbilisi')::date;
  v_until timestamptz := (v_week+7)::timestamp at time zone 'Asia/Tbilisi';
  current_ids uuid[];
  result jsonb;
begin
  if p_scope is null or p_scope not in ('mine','club') then
    raise exception 'invalid match scope' using errcode='22023';
  end if;
  -- Reuse the existing 0318 authenticated coach/current-club gate.
  personal := public.coach_today('match');
  v_club := public.club_event_current_club();

  select array_agg(distinct a.group_id) into current_ids
    from public.trainers t
    join public.trainer_groups a on a.trainer_id=t.id and a.club_id=t.club_id
    join public.coach_groups cg on cg.user_id=t.user_id and cg.group_id=a.group_id
   where t.club_id=v_club and t.user_id=public.current_user_id() and t.status='active'
     and a.valid_from<=v_day and (a.valid_to is null or a.valid_to>=v_day);

  with candidates as (
    select m.id, m.team, m.opponent, m.venue, m.starts_at,
      exists (
        select from public.groups g
          join public.trainer_groups a on a.group_id=g.id and a.club_id=g.club_id
          join public.trainers t on t.id=a.trainer_id and t.club_id=a.club_id
         where g.id=any(current_ids) and g.club_id=v_club and t.user_id=public.current_user_id()
           and m.team in (g.name,regexp_replace(g.name,'-[A-Z]$',''))
           and (m.starts_at at time zone 'Asia/Tbilisi')::date
             between a.valid_from and coalesce(a.valid_to,'infinity'::date)
      ) as mine
    from public.matches m
    where m.club_id=v_club and m.lifecycle_status='published' and m.cancelled_at is null
      and m.starts_at>=v_now and m.starts_at<v_until
      and not m.technical and m.goals_for is null and m.goals_against is null
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'team',c.team,'opponent',c.opponent,'venue',c.venue,
    'day',to_char(c.starts_at at time zone 'Asia/Tbilisi','YYYY-MM-DD'),
    'time',to_char(c.starts_at at time zone 'Asia/Tbilisi','HH24:MI')
  ) || case when c.mine then jsonb_build_object('id',c.id) else '{}'::jsonb end
    order by c.starts_at,c.id), '[]'::jsonb)
    into result
    from candidates c
    where p_scope='club' or c.mine;

  return jsonb_build_object('club_id',v_club,'day',personal->'day','assigned',personal->'assigned',
    'week_start',v_week,'week_end',v_week+6,'items',result);
end
$sql$;
revoke all on function public.coach_today_week_matches(text) from public,anon,authenticated,service_role;
grant execute on function public.coach_today_week_matches(text) to authenticated;

do $guard$
begin
  if not (
    exists (
      select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today_week_start(timestamp with time zone)')
        and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='sql')
        and not p.prosecdef and p.provolatile='i' and p.proisstrict and not p.proretset
        and p.proconfig=array['search_path=""'] and p.prorettype='pg_catalog.date'::pg_catalog.regtype
        and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='0f285870904ad159b2b46d92072a1a7de5cd5749159e4889775dfc6390f13a31'
        and (select count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_week_start')=1
        and not pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
        and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
        and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
        and not exists (
          select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner)))
    )
    and exists (
      select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today_week_matches(text)')
        and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
        and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
        and p.proconfig=array['search_path=""'] and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype
        and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')='3c7d4feb522e6cbf3706617eb9d3b4d2e56f74adc78e8355fe3c8bfc0e1a8795'
        and (select count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_week_matches')=1
        and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
        and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
        and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
        and not exists (
          select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
    )
  ) then
    raise exception '0403 unexpected weekly match definition or grants' using errcode='55000';
  end if;
end $guard$;
commit;
