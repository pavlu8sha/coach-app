-- #911. Чтение назначений, без изменения прав журнала.
begin;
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
    from pairs x join public.groups g on g.id=x.group_id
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
revoke all on function public.coach_workspace(boolean) from public,anon,service_role;
grant execute on function public.coach_workspace(boolean) to authenticated;
commit;
