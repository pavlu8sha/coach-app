-- #911: isolated read-only roster and saved attendance; no changes to existing scope or writes.
begin;
create function public.coach_squad(g uuid,p uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  me uuid:=public.current_user_id();
  club uuid:=public.club_event_current_club();
  d date:=public.tbilisi_day(now());
  result jsonb;
begin
  -- Exactly the same current assignment/permission intersection as coach_today (0318).
  if me is null or club is null or g is null
     or not exists(select from public.users where id=me and chosen_role is distinct from 'child')
     or exists(select from public.child_links where user_id=me)
     or not exists(
       select from public.trainers t
       join public.trainer_groups a on a.trainer_id=t.id and a.club_id=t.club_id
       join public.coach_groups cg on cg.user_id=t.user_id and cg.group_id=a.group_id
       join public.groups gr on gr.id=a.group_id and gr.club_id=t.club_id
       where t.club_id=club and t.user_id=me and t.status='active' and a.group_id=g
         and a.valid_from<=d and (a.valid_to is null or a.valid_to>=d)
     ) then raise exception 'forbidden' using errcode='42501'; end if;
  select jsonb_agg(jsonb_build_object('id',pl.id,'full_name',pl.full_name,'number',case when pr.jersey_team=public.player_team(gr.name) and pr.jersey_season_start=public.current_season_start(d) then pr.jersey_number end,
    'present',a.present,'absent',a.absent,'history',a.history) order by pl.full_name,pl.id)
    into result
  from public.players pl join public.groups gr on gr.id=pl.group_id and gr.club_id=pl.club_id
  left join public.player_profiles pr on pr.player_id=pl.id
  cross join lateral (
    select count(*) filter(where att.status='present') as present,
      count(*) filter(where att.status='absent') as absent,
      case when p is not null then coalesce(jsonb_agg(jsonb_build_object('day',public.tbilisi_day(s.starts_at),'status',att.status)
        order by s.starts_at desc,s.id),'[]'::jsonb) end as history
    from public.attendance att join public.sessions s on s.id=att.session_id
    where att.player_id=pl.id and s.group_id=g and public.tbilisi_day(s.starts_at) between d-29 and d
      and att.status in ('present','absent')
  ) a
  where pl.group_id=g and pl.club_id=club and pl.status='active' and (p is null or pl.id=p);
  if p is not null and result is null then raise exception 'forbidden' using errcode='42501'; end if;
  return coalesce(result,'[]'::jsonb);
end $$;
revoke all on function public.coach_squad(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.coach_squad(uuid,uuid) to authenticated;
commit;
