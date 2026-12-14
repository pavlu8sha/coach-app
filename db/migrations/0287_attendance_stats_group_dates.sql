-- 0287: статистика посещаемости по датам состава группы. Условия: docs/ATTENDANCE_STATS_BY_GROUP_DATES_ACCEPTANCE.md.
-- Игрок считается в группе только за занятия тех дней, когда он в ней состоял (points_group_at, player_added_day, 0253),
-- плюс занятия, где он отмечен «был». Новая колонка sessions: число проведенных занятий группы за период.
-- Функция становится security definer (история групп и служебные функции закрыты для authenticated), поэтому
-- клубная изоляция задается явно: администратор только своего клуба (club_event_current_club, как club_dues в 0286;
-- клуб не определен — отказ 42501, а не общая выборка), тренер только своих групп (0080) своего клуба (roster_access_ok, 0253).
-- Тело взято из последнего определения 0080 (grep -lEi "function +(public\.)?attendance_stats *\(" db/migrations/*.sql). Данные не меняет.
-- Откат: db/ops/rollback-0287-attendance-stats-group-dates.sql. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

-- меняется набор колонок результата, поэтому пересоздание
drop function if exists public.attendance_stats(date, date);

create function public.attendance_stats(p_from date, p_to date)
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
    union
    select a.player_id, h.group_id from public.attendance a join held h on h.id = a.session_id
  ), mine as (
    -- занятия игрока в группе: он в группе на день занятия и уже добавлен, либо отмечен «был»
    select r.pid, r.gid, h.id as sid,
           exists (select 1 from public.attendance a where a.session_id = h.id and a.player_id = r.pid and a.status = 'present') as was
    from roster r join held h on h.group_id = r.gid
  ), counted as (
    select m.pid, m.gid, count(*) filter (where m.was)::int as att, count(*)::int as tot
    from mine m join held h on h.id = m.sid
    where m.was
       or (coalesce(public.points_group_at(m.pid, h.d),
                    case when not exists (select 1 from public.player_group_history x where x.player_id = m.pid)
                         then (select p0.group_id from public.players p0 where p0.id = m.pid) end) = m.gid
           and (public.player_added_day(m.pid) is null or h.d >= public.player_added_day(m.pid)))
    group by m.pid, m.gid
  )
  select g.id, g.name, p.id, p.full_name, c.att, c.tot, n.cnt
  from counted c
  join n on n.group_id = c.gid
  join public.groups g on g.id = c.gid
  join public.players p on p.id = c.pid
  order by g.name, p.full_name;
end $$;
revoke execute on function public.attendance_stats(date, date) from public, anon;
grant execute on function public.attendance_stats(date, date) to authenticated;

commit;
