-- #911. Три независимых чтения без передачи user_id или club_id клиентом.
begin;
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
revoke all on function public.coach_today(text) from public,anon,service_role;
grant execute on function public.coach_today(text) to authenticated;
commit;
