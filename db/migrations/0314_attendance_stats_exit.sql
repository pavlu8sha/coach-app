-- #1022: датированный уход ограничивает знаменатель посещаемости, данные и права не меняются.
begin;

create or replace function public.attendance_stats(p_from date, p_to date)
returns table (group_id uuid, group_name text, player_id uuid, full_name text, attended int, total int, sessions int)
language plpgsql stable security definer set search_path = '' as $$
declare adm boolean := public.is_admin(); uid uuid := public.current_user_id(); club uuid;
begin
  if uid is null or not (adm or exists (select 1 from public.coach_groups c where c.user_id = uid)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if adm then
    -- только клуб вызывающего (как club_dues, 0286): клуб не определен — отказ, а не выборка по всем клубам
    club := public.club_event_current_club();
    if club is null then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'bad period' using errcode = '22023'; end if;
  if p_to - p_from > 400 then raise exception 'period too large' using errcode = '22023'; end if;
  return query
  with held as (
    select s.id, s.group_id, public.tbilisi_day(s.starts_at) as d from public.sessions s
    join public.groups gr on gr.id = s.group_id
    where public.tbilisi_day(s.starts_at) between p_from and p_to
      and (adm or s.group_id in (select c.group_id from public.coach_groups c where c.user_id = uid))
      and case when adm then gr.club_id = club else public.roster_access_ok(s.group_id) end
      and exists (select 1 from public.attendance a where a.session_id = s.id and a.status = 'present')
  ), n as (
    select h.group_id, count(*)::int as cnt from held h group by 1
  ), roster as (
    -- кандидаты: игроки, чья группа на день хотя бы одного занятия равна группе занятия, и все отмеченные в занятиях группы
    select distinct pl.id as pid, h.group_id as gid
    from held h join public.players pl
      on coalesce(public.points_group_at(pl.id, h.d),
                  case when not exists (select 1 from public.player_group_history x where x.player_id = pl.id) then pl.group_id end) = h.group_id
    where pl.status = 'active'
       or (pl.status = 'inactive' and (pl.ends_on is not null or exists (
         select 1 from public.player_status_log l where l.player_id = pl.id and l.status = 'inactive'
       )))
    union
    select a.player_id, h.group_id from public.attendance a join held h on h.id = a.session_id
  ), mine as (
    -- События «ушел» и «вернулся» ограничивают периоды. Паузу не трактуем как уход.
    select r.pid, r.gid, h.id as sid, h.d, a.status as mark, pl.status, pl.ends_on,
           state_on_day.status as exit_state, last_state.status as last_exit_state,
           coalesce(public.points_group_at(r.pid, h.d),
                    case when not exists (select 1 from public.player_group_history x where x.player_id = r.pid)
                         then pl.group_id end) = r.gid
             and (public.player_added_day(r.pid) is null or h.d >= public.player_added_day(r.pid)) as in_group
    from roster r
    join public.players pl on pl.id = r.pid
    join held h on h.group_id = r.gid
    left join public.attendance a on a.session_id = h.id and a.player_id = r.pid
    left join lateral (
      select l.status from public.player_status_log l
      where l.player_id = r.pid and l.status in ('active', 'inactive') and l.on_date <= h.d
      order by l.on_date desc, l.created_at desc, l.id desc limit 1
    ) state_on_day on true
    left join lateral (
      select l.status from public.player_status_log l
      where l.player_id = r.pid and l.status in ('active', 'inactive')
      order by l.on_date desc, l.created_at desc, l.id desc limit 1
    ) last_state on pl.status = 'inactive'
  ), counted as (
    select m.pid, m.gid, count(*) filter (where m.mark = 'present')::int as att, count(*)::int as tot
    from mine m
    where m.mark = 'present'
       or (m.in_group and m.exit_state is distinct from 'inactive'
           and case
             when m.status <> 'inactive' then true
             when m.last_exit_state = 'inactive' then true -- журнал дает дату и имеет приоритет над legacy ends_on
             when m.ends_on is not null then m.d <= m.ends_on -- legacy: последний допустимый день
             else m.mark is not null -- ушел, но даты нет: не добавляем неподтвержденные занятия
           end)
    group by m.pid, m.gid
  )
  select g.id, g.name, p.id, p.full_name, c.att, c.tot, n.cnt
  from counted c
  join n on n.group_id = c.gid
  join public.groups g on g.id = c.gid
  join public.players p on p.id = c.pid
  order by g.name, p.full_name;
end $$;
commit;
