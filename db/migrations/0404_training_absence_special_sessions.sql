-- 0404: keep date-bound parent training absence compatible with 0366 moved/special sessions.
begin;
do $guard$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.training_day_start(uuid,date)')
      and p.prokind = 'f' and p.prolang = (select oid from pg_catalog.pg_language where lanname = 'sql')
      and p.prosecdef and p.provolatile = 's' and not p.proretset and not p.proisstrict
      and p.proconfig = array['search_path=""'] and p.proargnames = array['g','d'] and p.pronargdefaults = 0
      and p.prorettype = 'pg_catalog.time'::pg_catalog.regtype
      and pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13)||pg_catalog.chr(10), pg_catalog.chr(10))) = 'c5391383dff802ae4defe80edad46d5b'
      and not pg_catalog.has_function_privilege('authenticated', p.oid, 'execute')
      and not pg_catalog.has_function_privilege('anon', p.oid, 'execute')
      and not pg_catalog.has_function_privilege('service_role', p.oid, 'execute')
      and not exists (
        select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
        where a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner
      )
  ) or not (exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = pg_catalog.to_regclass('public.sessions') and a.attname = 'moved_from'
      and not a.attisdropped and a.atttypid = 'pg_catalog.date'::pg_catalog.regtype
  )
  and pg_catalog.to_regclass('public.session_move_log') is not null
  and pg_catalog.to_regprocedure('public.session_special_open(uuid,date,time,text,date)') is not null
  and exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.parent_calendar(uuid,date,date)')
      and p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=""']
      and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='9d4c65937747bf053827866afb2f51f4'
      and p.prosrc like '%#parent-calendar-invited%' and p.prosrc like '%mv.moved_from = cal.day%'
      and p.prosrc not like '%m.team = player_group_name%'
  )) then
    raise exception '0404 requires canonical 0390 and 0366' using errcode = '55000';
  end if;
end $guard$;

create or replace function public.training_day_start(g uuid, d date) returns time
language sql stable security definer set search_path = '' as $$
  with slots as (
    select coalesce(c.new_starts, ws.starts_at) as starts,
           coalesce(c.cancelled, false) as cancelled,
           row_number() over (order by ws.starts_at, ws.id) as nr
    from public.weekly_schedule ws
    left join public.schedule_day_changes c on c.slot_id = ws.id and c.group_id = ws.group_id and c.day = d
    where ws.group_id = g and ws.kind = 'Групповая' and ws.weekday = extract(isodow from d)::int
  ), times as (
    select starts from slots
    where not cancelled and not (nr = 1 and exists (
      select 1 from public.sessions s where s.group_id = g and s.moved_from = d
    ))
    union all
    select (s.starts_at at time zone 'Asia/Tbilisi')::time
    from public.sessions s
    where s.group_id = g and s.kind = 'training' and s.class in ('moved', 'unscheduled')
      and s.starts_at >= (d::timestamp at time zone 'Asia/Tbilisi')
      and s.starts_at < ((d + 1)::timestamp at time zone 'Asia/Tbilisi')
  )
  select min(starts) from times
$$;
revoke all on function public.training_day_start(uuid,date) from public, anon, authenticated, service_role;

commit;
