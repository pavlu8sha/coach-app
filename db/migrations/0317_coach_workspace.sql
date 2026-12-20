-- #911. Чтение назначений, без изменения прав журнала.
begin;

-- No permanent helpers or grants are added here. Assert the 0295 structures
-- supporting the club boundary before installing any API function.
do $guard$
begin
  if pg_catalog.to_regclass('public.trainers') is null
     or pg_catalog.to_regclass('public.trainer_groups') is null
     or pg_catalog.to_regprocedure('public.trainer_list(boolean)') is null then
    raise exception '0317 requires trainer registry migration 0295' using errcode='55000';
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
    raise exception '0317 requires the canonical 0295 registry columns, private tables and scoped keys' using errcode='55000';
  end if;
  if not exists (select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.trainer_list(boolean)')
      and p.proowner=current_user::pg_catalog.regrole::pg_catalog.oid and p.prosecdef and p.proconfig=array['search_path=""']) then
    raise exception '0317 must be installed as the trusted 0295 registry owner' using errcode='55000';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_workspace') <> 0 then
    raise exception '0317 refuses a preexisting coach_workspace function or overload' using errcode='55000';
  end if;
  if pg_catalog.to_regprocedure('public.current_user_id()') is null
     or pg_catalog.to_regprocedure('public.club_event_current_club()') is null
     or pg_catalog.to_regprocedure('public.club_event_assert_admin()') is null then
    raise exception '0317 requires the existing club identity functions' using errcode='55000';
  end if;
end $guard$;

create function public.coach_workspace(p_audit boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  club uuid;
  today date := (now() at time zone 'Asia/Tbilisi')::date;
  result jsonb;
begin
  if me is null or exists(select from public.users where id=me and chosen_role='child')
     or exists(select from public.child_links where user_id=me) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_audit then
    club := public.club_event_assert_admin();
  else
    club := public.club_event_current_club();
    if club is null or not exists (
      select from public.coach_groups cg join public.groups g on g.id=cg.group_id
      where cg.user_id=me and g.club_id=club
    ) then raise exception 'forbidden' using errcode='42501'; end if;
  end if;

  with assignments as (
    select distinct on (t.id,a.group_id) t.id as trainer_id,t.user_id,a.group_id,a.valid_from,a.valid_to
    from public.trainers t join public.trainer_groups a on a.trainer_id=t.id and a.club_id=t.club_id
    where t.club_id=club and t.status='active' and (p_audit or t.user_id=me)
      and a.valid_from<=today and (a.valid_to is null or a.valid_to>=today)
    order by t.id,a.group_id,a.valid_from desc,a.id
  ), permissions as (
    select cg.user_id,cg.group_id from public.coach_groups cg
    join public.groups g on g.id=cg.group_id
    where g.club_id=club and (p_audit or cg.user_id=me)
  ), pairs as (
    select user_id,group_id,a.trainer_id,a.valid_from,a.valid_to,p.user_id is not null as allowed
    from assignments a full join permissions p using(user_id,group_id)
  ), checks as (
    select g.name,x.valid_from,x.valid_to,
      case when u.club_id is distinct from club and (u.club_id is not null or (select count(*) from public.clubs)<>1)
           then t.display_name else coalesce(t.display_name,u.display_name) end as trainer,
      case when x.user_id is null then 'unlinked'
           when u.club_id is distinct from club and (u.club_id is not null or (select count(*) from public.clubs)<>1) then 'check_club'
           when u.chosen_role='child' or exists(select from public.child_links l where l.user_id=x.user_id) then 'child'
           when not x.allowed then 'missing_permission'
           when t.id is null then 'missing_trainer'
           when t.status='inactive' then 'inactive'
           when x.trainer_id is null then 'missing_assignment'
           else 'matched' end as finding
    from pairs x join public.groups g on g.id=x.group_id and g.club_id=club
    left join public.users u on u.id=x.user_id
    left join public.trainers t on t.club_id=club and
      (t.id=x.trainer_id or (x.trainer_id is null and t.user_id=x.user_id))
  )
  select jsonb_build_object('day',today,'review',coalesce(bool_or(finding<>'matched'),false),
    'rows',coalesce(jsonb_agg(jsonb_build_object('name',name,'start',valid_from,'end',valid_to)
      || case when p_audit then jsonb_build_object('trainer',trainer,'finding',finding) else '{}'::jsonb end
      order by finding='matched',trainer,name) filter(where p_audit or finding='matched'),'[]'::jsonb))
  into result from checks;
  return result;
end $$;
revoke all on function public.coach_workspace(boolean) from public,anon,service_role,authenticated;
grant execute on function public.coach_workspace(boolean) to authenticated;

-- Supabase/default privileges must not silently leak this SECURITY DEFINER.
do $guard$
begin
  if not exists (select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_workspace(boolean)')
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and
          (a.grantor<>p.proowner or (a.grantee<>p.proowner and
            (a.grantee<>'authenticated'::pg_catalog.regrole::pg_catalog.oid or a.is_grantable))))) then
    raise exception '0317 refuses unexpected coach_workspace execute privileges' using errcode='55000';
  end if;
end $guard$;
commit;
