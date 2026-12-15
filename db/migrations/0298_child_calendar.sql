-- #1006 (этап 2): только данные собственного детского аккаунта.
create schema if not exists calendar_private;
revoke all on schema calendar_private from public, anon, authenticated, service_role;

-- Закрытый агрегатор. Недоступен прикладным ролям; авторизацию делает public.child_calendar.
create or replace function calendar_private.child_calendar_rows(p_player uuid, p_from date, p_to date)
returns table(event_id text, event_date date, event_time time, event_type text, title text, location text, event_status text, attendance_status text)
language plpgsql stable set search_path = '' as $$
declare
  player_group uuid;
  player_group_name text;
  player_club uuid;
  today date := (now() at time zone 'Asia/Tbilisi')::date;
begin
  select p.group_id, g.name, p.club_id into player_group, player_group_name, player_club
    from public.players p left join public.groups g on g.id = p.group_id where p.id = p_player;

  return query
  select e.event_id, e.event_date, e.event_time, e.event_type, e.title, e.location, e.event_status, e.attendance_status
  from (
    -- B: действующее приглашение или фиксированное участие, а не весь состав команды.
    select 'match:' || m.id::text as event_id, m.played_on as event_date,
      (m.starts_at at time zone 'Asia/Tbilisi')::time as event_time, 'match'::text as event_type,
      coalesce(nullif(trim(m.opponent), ''), 'Матч')::text as title, null::text as location,
      case when m.goals_for is not null and m.goals_against is not null then 'completed'
           when m.played_on < today then 'past'
           when i.response = 'yes' then 'confirmed'
           when i.response = 'no' then 'not_coming'
           when i.id is not null then 'invited'
           else 'upcoming' end::text as event_status,
      case when mp.played then 'played' end::text as attendance_status
    from public.matches m
    left join public.match_players mp on mp.match_id = m.id and mp.player_id = p_player and mp.played
    left join public.match_invitations i on i.match_id = m.id and i.player_id = p_player and i.club_id = m.club_id and i.status = 'invited'
    where m.club_id = player_club and m.played_on between p_from and p_to
      and m.lifecycle_status in ('legacy', 'published') and (mp.player_id is not null or i.id is not null)

    union all

    select * from (
    select distinct on (tl.held_on, tl.starts_at, tl.kind)
      ('training-log:' || tl.id::text)::text, tl.held_on, tl.starts_at, 'training'::text,
      case tl.kind when 'Вратарская' then 'Вратарская тренировка'
        when 'Индивидуальная' then 'Индивидуальная тренировка' else 'Тренировка' end::text,
      tl.location::text, 'past'::text, null::text
    from public.training_log tl
    where tl.club_id = player_club and tl.kind = 'Групповая'
      and tl.group_label = (select gh.name from public.groups gh where gh.id = public.points_group_at(p_player, tl.held_on))
      and tl.held and tl.held_on between p_from and p_to
      and not exists (
        select 1 from public.sessions s
        where s.group_id = public.points_group_at(p_player, tl.held_on)
          and (s.starts_at at time zone 'Asia/Tbilisi')::date = tl.held_on
      )
    order by tl.held_on, tl.starts_at, tl.kind, tl.id
    ) tlr

    union all

    select
      ('session:' || s.id::text)::text, (s.starts_at at time zone 'Asia/Tbilisi')::date,
      (s.starts_at at time zone 'Asia/Tbilisi')::time, 'training'::text,
      (case when s.kind = 'training' then 'Групповая тренировка' else 'Тренировка' end
        -- те же признаки изменения, что в ветке расписания: по ним экран ставит статус
        || case when c3.new_starts is not null and c3.new_starts <> w3.starts_at then ', время изменено (обычно ' || to_char(w3.starts_at, 'HH24:MI') || ')'
                when nullif(trim(c3.new_location), '') is not null and c3.new_location is distinct from coalesce(w3.location, gr.location) then ', место изменено'
                else '' end)::text,
      coalesce(c3.new_location, w3.location, gr.location)::text,
      case when (s.starts_at at time zone 'Asia/Tbilisi')::date < (now() at time zone 'Asia/Tbilisi')::date
        then 'past' else 'upcoming' end::text,
      a.status::text
    from public.sessions s
    join public.groups gr on gr.id = s.group_id
    -- новое место из исключения дня (сессия дня одна на группу и относится к первому групповому слоту)
    left join public.schedule_day_changes c3 on c3.group_id = s.group_id and c3.day = public.tbilisi_day(s.starts_at) and not c3.cancelled
    -- место слота расписания (первый групповой слот этого дня недели) как запасное перед местом группы, как в ветке расписания
    left join lateral (
      select w.location, w.starts_at from public.weekly_schedule w
      where w.group_id = s.group_id and w.kind = 'Групповая' and w.weekday = extract(isodow from (s.starts_at at time zone 'Asia/Tbilisi'))::int
      order by w.starts_at, w.id limit 1
    ) w3 on true
    left join public.attendance a on a.session_id = s.id and a.player_id = p_player
    where gr.club_id = player_club and (s.group_id = public.points_group_at(p_player, public.tbilisi_day(s.starts_at)) or a.player_id is not null)
      and (s.starts_at at time zone 'Asia/Tbilisi')::date between p_from and p_to
      -- день отменён: уже открытая сессия (без отметок) не показывается как обычная тренировка, вместо неё строка отмены из расписания
      and not exists (
        select 1 from public.schedule_day_changes c2 join public.weekly_schedule w2 on w2.id = c2.slot_id
        where c2.cancelled and c2.group_id = s.group_id and c2.day = public.tbilisi_day(s.starts_at)
          and (s.starts_at at time zone 'Asia/Tbilisi')::time = w2.starts_at
      )

    union all

    -- Индивидуальные/вратарские занятия включаем только при активной записи именно этого ребёнка.
    select
      ('individual:' || ind.id::text)::text,
      ind.starts_at::date,
      ind.starts_at::time,
      'training'::text,
      (case when ind.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end
        || case when nullif(trim(ind.topic), '') is not null then ': ' || trim(ind.topic) else '' end)::text,
      null::text,
      case when ind.starts_at::date < (now() at time zone 'Asia/Tbilisi')::date then 'past' else 'upcoming' end::text,
      case when ib.attended then 'present' when ib.attended is false then 'absent' else null end::text
    from public.individual_sessions ind
    join public.individual_bookings ib on ib.session_id = ind.id and ib.player_id = p_player
    where ind.club_id = player_club
      and ind.starts_at::date between p_from and p_to

    union all

    -- Дополнительные занятия тоже доступны только если ребёнок записан на них.
    select
      ('extra:' || ex.id::text)::text,
      ex.starts_on,
      ex.starts_time,
      'training'::text,
      'Дополнительная тренировка'::text,
      ex.place::text,
      case when ex.starts_on < (now() at time zone 'Asia/Tbilisi')::date then 'past' else 'upcoming' end::text,
      case when eb.attended then 'present' when eb.attended is false then 'absent' else null end::text
    from public.extra_sessions ex
    join public.extra_bookings eb on eb.session_id = ex.id and eb.player_id = p_player
    where ex.club_id = player_club
      and ex.cancelled_at is null
      and ex.starts_on between p_from and p_to

    union all

    -- Разовое посещение тренировки другой группы (0178): только сам гость; родители группы-хозяина его не видят
    select
      ('guest:' || gs.id::text)::text,
      public.tbilisi_day(gs.starts_at),
      (gs.starts_at at time zone 'Asia/Tbilisi')::time,
      'training'::text,
      ('Доп. посещение: ' || gg.name)::text,
      gg.location::text,
      case when public.tbilisi_day(gs.starts_at) < (now() at time zone 'Asia/Tbilisi')::date then 'past' else 'upcoming' end::text,
      'present'::text
    from public.session_guests sg
    join public.sessions gs on gs.id = sg.session_id
    join public.groups gg on gg.id = gs.group_id
    where sg.player_id = p_player and gg.club_id = player_club
      and public.tbilisi_day(gs.starts_at) between p_from and p_to

    union all

    select
      ('schedule:' || ws.id::text || ':' || cal.day::date::text)::text,
      cal.day::date,
      case when c.id is not null and not c.cancelled and c.new_starts is not null then c.new_starts else ws.starts_at end,
      'training'::text,
      case when c.cancelled then 'Тренировка отменена'
        when c.new_starts is not null and c.new_starts <> ws.starts_at then 'Тренировка по расписанию, время изменено (обычно ' || to_char(ws.starts_at, 'HH24:MI') || ')'
        when nullif(trim(c.new_location), '') is not null and c.new_location is distinct from coalesce(ws.location, gr.location) then 'Тренировка по расписанию, место изменено'
        else case ws.kind when 'Вратарская' then 'Вратарская тренировка'
          when 'Индивидуальная' then 'Индивидуальная тренировка' else 'Тренировка по расписанию' end end::text,
      coalesce(case when c.cancelled then null else c.new_location end, ws.location, gr.location)::text,
      case when c.cancelled then 'cancelled' else 'upcoming' end::text, null::text
    from public.weekly_schedule ws
    join public.groups gr on gr.id = ws.group_id
    cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') cal(day)
    left join public.schedule_day_changes c on c.slot_id = ws.id and c.day = cal.day::date
    where player_group is not null and ws.group_id = player_group and gr.club_id = player_club and ws.kind = 'Групповая'
      and extract(isodow from cal.day)::int = ws.weekday
      and cal.day::date >= (now() at time zone 'Asia/Tbilisi')::date
      and (c.cancelled or not exists (
        select 1 from public.sessions s
        where s.group_id = ws.group_id
          and (s.starts_at at time zone 'Asia/Tbilisi')::date = cal.day::date
          and (s.starts_at at time zone 'Asia/Tbilisi')::time = case when c.id is not null and not c.cancelled and c.new_starts is not null then c.new_starts else ws.starts_at end
      ))
      and not exists (
        select 1 from public.training_log tl where tl.club_id = gr.club_id
          and tl.group_label = player_group_name and tl.held and tl.held_on = cal.day::date
      )

    union all

    select 'club_event:' || e.id::text, e.starts_on, e.starts_time, 'club_event'::text, e.name, e.place,
      case when e.status = 'cancelled' then 'cancelled' when e.status = 'finished' or e.starts_on < today then 'past' else 'upcoming' end, null::text
    from public.club_event_participants r join public.club_events e on e.id = r.event_id
    where r.player_id = p_player and r.status = 'active' and e.club_id = player_club
      and e.status in ('active','finished','cancelled') and e.starts_on between p_from and p_to
    union all
    select 'camp:' || c.id::text || ':' || d.day::date::text, d.day::date, null::time, 'camp'::text, c.name, c.location,
      case when d.day::date < today then 'past' else 'upcoming' end, null::text
    from public.camps c
    cross join lateral pg_catalog.generate_series(greatest(c.starts_on,p_from)::timestamp, least(c.ends_on,p_to)::timestamp, interval '1 day') d(day)
    where c.club_id = player_club and (c.active or c.ends_on < today) and c.starts_on <= p_to and c.ends_on >= p_from
      and exists (select 1 from public.camp_participants r where r.player_id = p_player and r.camp_id = c.id and r.status = 'registered')

  ) e
  order by e.event_date, e.event_time nulls last, e.event_type, e.event_id;
end;
$$;
revoke all on function calendar_private.child_calendar_rows(uuid,date,date) from public, anon, authenticated, service_role;

create or replace function public.child_calendar(p_from date, p_to date)
returns table(event_id text, event_date date, event_time time, event_type text, title text, location text, event_status text, attendance_status text)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  player uuid;
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 180 then
    raise exception 'invalid date range' using errcode = '22023';
  end if;
  select c.player_id into player
    from public.child_links c join public.users u on u.id = c.user_id
    where c.user_id = me and u.chosen_role = 'child' and public.is_self_player(c.player_id);
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select * from calendar_private.child_calendar_rows(player,p_from,p_to);
end;
$$;
revoke all on function public.child_calendar(date,date) from public, anon, authenticated, service_role;
grant execute on function public.child_calendar(date,date) to authenticated;
