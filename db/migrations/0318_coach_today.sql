-- #911. Три независимых чтения без передачи user_id или club_id клиентом.
begin;

-- 0318 is released only after 0317. Repeat its private 0295 table/key
-- checks, and fail before creating a deferred PL/pgSQL runtime error.
do $guard$
begin
  if not (exists (
    select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_workspace(boolean)')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_workspace')=1
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.proconfig=array['search_path=""'] and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.trainer_list(boolean)'))
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.pronargdefaults=1
      and p.proargnames=array['p_audit'] and p.proargmodes is null
      and pg_catalog.pg_get_expr(p.proargdefaults,0)='false'
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='3f33cc14811721f6339a15094a3e5c2276edb444dd663cee4639bd61ab0bd5df'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
  )) or (select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.trainer_list(boolean)')) is distinct from current_user::pg_catalog.regrole::pg_catalog.oid then
    raise exception '0318 requires canonical 0317 and its trusted registry owner' using errcode='55000';
  end if;
  if not (
    (select pg_catalog.count(*) = 2 from pg_catalog.pg_class c
      where c.oid in (pg_catalog.to_regclass('public.trainers'), pg_catalog.to_regclass('public.trainer_groups'))
        and c.relkind = 'r' and c.relrowsecurity
        and c.relowner = (select proowner from pg_catalog.pg_proc where oid = pg_catalog.to_regprocedure('public.trainer_list(boolean)'))
        and not pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        and not pg_catalog.has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        and not pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
    and not exists (
      select from (values
        ('public.trainers', 'id',            'uuid'::pg_catalog.regtype, true),
        ('public.trainers', 'club_id',       'uuid'::pg_catalog.regtype, true),
        ('public.trainers', 'user_id',       'uuid'::pg_catalog.regtype, false),
        ('public.trainers', 'display_name',  'text'::pg_catalog.regtype, true),
        ('public.trainers', 'status',        'text'::pg_catalog.regtype, true),
        ('public.trainer_groups', 'id',         'uuid'::pg_catalog.regtype, true),
        ('public.trainer_groups', 'club_id',    'uuid'::pg_catalog.regtype, true),
        ('public.trainer_groups', 'trainer_id', 'uuid'::pg_catalog.regtype, true),
        ('public.trainer_groups', 'group_id',   'uuid'::pg_catalog.regtype, true),
        ('public.trainer_groups', 'valid_from', 'date'::pg_catalog.regtype, true),
        ('public.trainer_groups', 'valid_to',   'date'::pg_catalog.regtype, false)
      ) expected(rel, col, typ, required)
      where not exists (select from pg_catalog.pg_attribute a where a.attrelid = pg_catalog.to_regclass(expected.rel)
        and a.attname = expected.col and a.attnum > 0 and not a.attisdropped
        and a.atttypid = expected.typ and a.attnotnull = expected.required))
    and not exists (
      select from (values
        ('public.trainers', 'public.users', array['user_id']::pg_catalog.name[], array['id']::pg_catalog.name[]),
        ('public.trainer_groups', 'public.trainers', array['club_id','trainer_id']::pg_catalog.name[], array['club_id','id']::pg_catalog.name[]),
        ('public.trainer_groups', 'public.groups', array['club_id','group_id']::pg_catalog.name[], array['club_id','id']::pg_catalog.name[])
      ) expected(source, target, own_cols, target_cols)
      where not exists (
        select from pg_catalog.pg_constraint fk
        where fk.conrelid = pg_catalog.to_regclass(expected.source) and fk.confrelid = pg_catalog.to_regclass(expected.target)
          and fk.contype='f' and fk.convalidated and not fk.condeferrable
          and array(select a.attname from pg_catalog.unnest(fk.conkey) with ordinality k(num,ord)
            join pg_catalog.pg_attribute a on a.attrelid=fk.conrelid and a.attnum=k.num order by k.ord) = expected.own_cols
          and array(select a.attname from pg_catalog.unnest(fk.confkey) with ordinality k(num,ord)
            join pg_catalog.pg_attribute a on a.attrelid=fk.confrelid and a.attnum=k.num order by k.ord) = expected.target_cols))
    and exists (
      select from pg_catalog.pg_index i where i.indrelid=pg_catalog.to_regclass('public.trainers')
        and i.indisunique and i.indisvalid and i.indisready and i.indislive
        and i.indnatts=2 and i.indnkeyatts=2
        and pg_catalog.pg_get_expr(i.indpred,i.indrelid)='(user_id IS NOT NULL)'
        and array(select a.attname from pg_catalog.unnest(i.indkey) with ordinality k(num,ord)
          join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.num order by k.ord)
          = array['club_id','user_id']::pg_catalog.name[])
  ) then
    raise exception '0318 requires canonical 0295 tables and same-club keys' using errcode='55000';
  end if;
  if not (
    pg_catalog.to_regprocedure('public.current_user_id()') is not null
    and pg_catalog.to_regprocedure('public.club_event_current_club()') is not null
    and exists (select from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.points_player_on_roster(uuid,date)')
      and prorettype='pg_catalog.bool'::pg_catalog.regtype)
    and not exists (
      select from (values
        ('public.users',array['id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.users',array['chosen_role']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.child_links',array['user_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.coach_groups',array['user_id','group_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.groups',array['id','club_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.groups',array['name','location']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.matches',array['id','club_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.matches',array['team','opponent','venue','lifecycle_status']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.matches',array['technical']::pg_catalog.name[],'pg_catalog.bool'::pg_catalog.regtype),
        ('public.matches',array['starts_at','cancelled_at']::pg_catalog.name[],'pg_catalog.timestamptz'::pg_catalog.regtype),
        ('public.matches',array['goals_for','goals_against']::pg_catalog.name[],'pg_catalog.int4'::pg_catalog.regtype),
        ('public.weekly_schedule',array['id','group_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.weekly_schedule',array['location','kind']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.weekly_schedule',array['starts_at']::pg_catalog.name[],'pg_catalog.time'::pg_catalog.regtype),
        ('public.weekly_schedule',array['weekday']::pg_catalog.name[],'pg_catalog.int4'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['group_id','slot_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['day']::pg_catalog.name[],'pg_catalog.date'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['new_starts']::pg_catalog.name[],'pg_catalog.time'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['new_location']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['cancelled']::pg_catalog.name[],'pg_catalog.bool'::pg_catalog.regtype),
        ('public.player_group_history',array['group_id','player_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.player_group_history',array['valid_from','valid_to']::pg_catalog.name[],'pg_catalog.date'::pg_catalog.regtype),
        ('public.players',array['id','club_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.sessions',array['id','group_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.sessions',array['source_key']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.attendance',array['session_id','player_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.attendance',array['status']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype)
      ) expected(rel, cols, typ)
      cross join lateral pg_catalog.unnest(expected.cols) col(name)
      where not exists (select from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid=a.attrelid
        where a.attrelid=pg_catalog.to_regclass(expected.rel) and c.relkind='r'
          and a.attname=col.name and a.attnum>0 and not a.attisdropped and a.atttypid=expected.typ))
  ) then
    raise exception '0318 requires the canonical schedule, attendance, matches and identity prerequisites' using errcode='55000';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today')<>0 then
    raise exception '0318 refuses a preexisting coach_today function or overload' using errcode='55000';
  end if;
end $guard$;

create function public.coach_today(p_block text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  me uuid := public.current_user_id();
  club uuid := public.club_event_current_club();
  local_now timestamp := now() at time zone 'Asia/Tbilisi';
  d date := local_now::date;
  mine uuid[];
  items jsonb;
begin
  if club is null or not exists(select from public.users where id=me and chosen_role is distinct from 'child')
     or exists(select from public.child_links where user_id=me)
     or not exists(select from public.coach_groups cg join public.groups g on g.id=cg.group_id
                   where cg.user_id=me and g.club_id=club) then
    raise exception 'forbidden' using errcode='42501';
  end if;

  select array_agg(distinct a.group_id) into mine
  from public.trainers t join public.trainer_groups a on a.trainer_id=t.id and a.club_id=t.club_id
  join public.coach_groups cg on cg.user_id=t.user_id and cg.group_id=a.group_id
  where t.club_id=club and t.user_id=me and t.status='active'
    and a.valid_from<=d and (a.valid_to is null or a.valid_to>=d);

  if p_block='match' then
    select jsonb_build_array(jsonb_build_object('id',m.id,'team',m.team,'opponent',m.opponent,
      'venue',m.venue,'day',to_char(m.starts_at at time zone 'Asia/Tbilisi','YYYY-MM-DD'),
      'time',to_char(m.starts_at at time zone 'Asia/Tbilisi','HH24:MI'))) into items
    from public.matches m
    where m.club_id=club and m.lifecycle_status='published' and m.cancelled_at is null
      and m.starts_at>=now() and not m.technical and m.goals_for is null and m.goals_against is null
      and exists(select from public.groups g join public.trainer_groups a on a.group_id=g.id
        join public.trainers t on t.id=a.trainer_id
        where g.id=any(mine) and t.user_id=me and g.club_id=club
          and m.team in (g.name,regexp_replace(g.name,'-[A-Z]$',''))
          and (m.starts_at at time zone 'Asia/Tbilisi')::date between a.valid_from and coalesce(a.valid_to,'infinity'::date))
    order by m.starts_at,m.id limit 1;
  elsif p_block in ('day','pending') then
    with slots as (
      select g.id,g.name,d-n as day,w.starts_at as original,coalesce(c.new_starts,w.starts_at) as at_time,
        coalesce(c.new_location,w.location,g.location) as location,coalesce(c.cancelled,false) as cancelled,
        count(*) over(partition by g.id,n)>1 as ambiguous,
        coalesce(g.id=any(mine),false) and exists(
          select from public.trainer_groups a join public.trainers t on t.id=a.trainer_id
          where t.user_id=me and a.group_id=g.id and a.valid_from<=d-n and (a.valid_to is null or a.valid_to>=d-n)
        ) as own
      from generate_series(0,case when p_block='pending' then 6 else 0 end) n
      join public.weekly_schedule w on w.weekday=extract(isodow from d-n)
      join public.groups g on g.id=w.group_id and g.club_id=club
      left join public.schedule_day_changes c on c.slot_id=w.id and c.group_id=g.id and c.day=d-n
      where w.kind='Групповая' and g.name !~ '^(Индивидуальные|Вратар|Дополнительные)'
    )
    select jsonb_agg(jsonb_build_object('name',s.name,'mine',s.own,'day',s.day,
      'time',to_char(s.at_time,'HH24:MI'),'original',to_char(s.original,'HH24:MI'),
      'location',s.location,'cancelled',s.cancelled,'ambiguous',s.ambiguous,
      'gid',case when s.own and not s.ambiguous and not s.cancelled and s.day+s.at_time<=local_now
                and marks.total>0 then s.id end,
      'missing',marks.missing,'total',marks.total) order by s.day,s.at_time,s.name)
    into items from slots s
    left join lateral (
      select count(*) as total,count(*) filter(where att.player_id is null) as missing
      from public.player_group_history h join public.players p on p.id=h.player_id and p.club_id=club
      left join public.sessions se on se.group_id=s.id and se.source_key='ATT|'||to_char(s.day,'YYYY-MM-DD')
      left join public.attendance att on att.session_id=se.id and att.player_id=p.id and att.status in ('present','absent')
      where s.own and not s.cancelled and not s.ambiguous and s.day+s.at_time<=local_now
        and h.group_id=s.id and h.valid_from<=s.day and (h.valid_to is null or h.valid_to>s.day)
        and public.points_player_on_roster(p.id,s.day)
    ) marks on s.own and not s.cancelled and s.day+s.at_time<=local_now
    where p_block='day' or (s.own and not s.cancelled and s.day+s.at_time<=local_now
      and (s.ambiguous or marks.total=0 or marks.missing>0));
  else raise exception 'invalid block' using errcode='22023';
  end if;
  return jsonb_build_object('day',d,'assigned',mine is not null,'items',coalesce(items,'[]'::jsonb));
end $$;
revoke all on function public.coach_today(text) from public,anon,service_role,authenticated;
grant execute on function public.coach_today(text) to authenticated;

-- Supabase's default grants may change. Permit only the exact intended grant.
do $guard$
begin
  if not (exists (
    select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today(text)')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today')=1
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.proconfig=array['search_path=""'] and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.trainer_list(boolean)'))
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.pronargdefaults=0
      and p.proargnames=array['p_block'] and p.proargmodes is null
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='6c541d2afa0eedd26e4e8c88dcdd500815942ce3a1f06441e0e961e99e6179ef'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
  )) then
    raise exception '0318 refuses unexpected coach_today definition or execute privileges' using errcode='55000';
  end if;
end $guard$;
commit;
