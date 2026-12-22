-- Rollback 0404 only before 0366 move history exists; revert web first.
begin;
lock table public.sessions, public.session_move_log in access exclusive mode;
do $guard$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.training_day_start(uuid,date)')
      and p.prokind = 'f' and p.prolang = (select oid from pg_catalog.pg_language where lanname = 'sql')
      and p.prosecdef and p.provolatile = 's' and not p.proretset and not p.proisstrict
      and p.proconfig = array['search_path=""'] and p.proargnames = array['g','d'] and p.pronargdefaults = 0
      and p.prorettype = 'pg_catalog.time'::pg_catalog.regtype
      and pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13)||pg_catalog.chr(10), pg_catalog.chr(10))) = 'c183b03a0fda67cc6046fd6f50040a8e'
      and not pg_catalog.has_function_privilege('authenticated', p.oid, 'execute')
      and not pg_catalog.has_function_privilege('anon', p.oid, 'execute')
      and not pg_catalog.has_function_privilege('service_role', p.oid, 'execute')
      and not exists (
        select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
        where a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner
      )
  ) then
    raise exception '0404 training_day_start missing or drifted' using errcode = '55000';
  end if;
  if exists (select 1 from public.sessions where moved_from is not null)
     or exists (select 1 from public.session_move_log) then
    raise exception '0404 rollback would break moved training absence compatibility; fix forward' using errcode = '55000';
  end if;
end $guard$;

create or replace function public.training_day_start(g uuid, d date) returns time
language sql stable security definer set search_path = '' as $$
  select min(coalesce(c.new_starts, ws.starts_at))
  from public.weekly_schedule ws
  left join public.schedule_day_changes c on c.slot_id = ws.id and c.day = d
  where ws.group_id = g and ws.kind = 'Групповая' and ws.weekday = extract(isodow from d)::int
    and not coalesce(c.cancelled, false)
$$;
revoke all on function public.training_day_start(uuid,date) from public, anon, authenticated, service_role;

commit;
