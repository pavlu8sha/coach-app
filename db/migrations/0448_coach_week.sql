-- 0448 (#911): расписание тренера на неделю. Только чтение, таблицы и прежние функции не меняются.
-- Условия: docs/acceptance/coach-week-911.md. Откат: db/ops/rollback-0448-coach-week.sql.
create or replace function public.coach_week(p_club uuid, p_next boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  club uuid;
  tz text;
  today date;
  d_from date;
  d_to date;
  card uuid;
  own_name text;
  items jsonb;
begin
  if me is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_club is null then raise exception 'club required' using errcode = '22023'; end if;
  select u.club_id into club from public.users u where u.id = me and u.chosen_role is distinct from 'child';
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  -- как в 0432: экран открыт с клубом, который база должна подтвердить
  if club is distinct from p_club or public.club_event_current_club() is distinct from club then
    raise exception 'club changed' using errcode = 'KS432';
  end if;
  if exists (select 1 from public.child_links l where l.user_id = me)
     or not exists (select 1 from public.coach_groups cg join public.groups g on g.id = cg.group_id where cg.user_id = me and g.club_id = club) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  tz := public.club_tz_of(club);
  today := (now() at time zone tz)::date;
  d_to := date_trunc('week', today::timestamp)::date + 6;
  d_from := today;
  if coalesce(p_next, false) then d_from := d_to + 1; d_to := d_to + 7; end if;
  select t.id, nullif(lower(public.trainer_name_norm(t.log_name)), '') into card, own_name
    from public.trainers t where t.club_id = club and t.user_id = me and t.status = 'active';

  with days as (
    select d_from + n as day from generate_series(0, d_to - d_from) n
  ), own_groups as (
    select a.group_id, g.name, a.valid_from, coalesce(a.valid_to, 'infinity'::date) as valid_to
      from public.trainer_groups a
      join public.groups g on g.id = a.group_id and g.club_id = club
      join public.coach_groups cg on cg.user_id = me and cg.group_id = a.group_id
     where a.trainer_id = card and a.club_id = club
  ), plan as (
    select w.id, w.group_id, w.weekday, w.starts_at, w.ends_at, coalesce(w.location, g.location) as location, w.kind, g.name,
           nullif(btrim(coalesce(w.coaches, '')), '') as coaches,
           own_name is not null and exists (select 1 from regexp_split_to_table(coalesce(w.coaches, ''), '[,;]') x
                                             where lower(public.trainer_name_norm(x)) = own_name) as named
      from public.weekly_schedule w join public.groups g on g.id = w.group_id and g.club_id = club
  ), slots as (
    select p.*, d.day, row_number() over (partition by p.group_id, d.day order by p.starts_at, p.id) as nr
      from plan p join days d on p.weekday = extract(isodow from d.day)
     where p.kind = 'Групповая' and p.name !~ '^(Индивидуальные|Вратар|Дополнительные)'
  ), lessons as (
    -- групповые: еженедельный слот, изменение на день, перенос на другой день
    select s.day, coalesce(c.new_starts, s.starts_at) as at, case when c.new_starts is not null then c.new_ends else s.ends_at end as until,
           s.starts_at as original, s.name, s.kind, coalesce(c.new_location, s.location) as location, s.coaches,
           s.named or exists (select 1 from own_groups o where o.group_id = s.group_id and s.day between o.valid_from and o.valid_to) as mine,
           mv.starts_at is null and coalesce(c.cancelled, false) as cancelled,
           (mv.starts_at at time zone tz) as moved_to, null::date as moved_from, false as unscheduled
      from slots s
      left join public.schedule_day_changes c on c.slot_id = s.id and c.group_id = s.group_id and c.day = s.day
      left join public.sessions mv on s.nr = 1 and mv.group_id = s.group_id and mv.moved_from = s.day
    union all
    -- занятия, поставленные вместо другого дня или вне расписания
    select t.at::date, t.at::time, null, t.at::time, g.name, 'Групповая', g.location, src.coaches,
           coalesce(src.named, false) or exists (select 1 from own_groups o where o.group_id = g.id and t.at::date between o.valid_from and o.valid_to),
           false, null, s.moved_from, s.class = 'unscheduled'
      from public.sessions s join public.groups g on g.id = s.group_id and g.club_id = club
      cross join lateral (select s.starts_at at time zone tz as at) t
      -- перенесенное занятие ведут те же, кто указан в исходном слоте: переносится первый слот дня, как в slots.nr = 1
      left join lateral (
        select p.coaches, p.named from plan p
         where s.class = 'moved' and p.group_id = s.group_id and p.weekday = extract(isodow from s.moved_from) and p.kind = 'Групповая'
         order by p.starts_at, p.id limit 1
      ) src on true
     where s.kind = 'training' and s.class in ('moved', 'unscheduled')
       and s.starts_at >= d_from::timestamp at time zone tz and s.starts_at < (d_to + 1)::timestamp at time zone tz
    union all
    -- индивидуальные и вратарские: созданные занятия и еще не созданные по шаблону
    select x.at::date, x.at::time, x.until::time, x.at::time, case when x.gk then 'Вратарская' else 'Индивидуальная' end,
           case when x.gk then 'Вратарская' else 'Индивидуальная' end, w.location, w.coaches, coalesce(w.named, false), false, null, null, false
      from (
        select s.starts_at as at, s.ends_at as until, s.goalkeepers as gk from public.individual_sessions s
         where s.club_id = club and s.starts_at >= d_from and s.starts_at < d_to + 1
        union all
        select d.day + t.start_time, d.day + t.end_time, t.goalkeepers
          from public.individual_templates t join days d on t.isodow = extract(isodow from d.day)
         where t.club_id = club and t.active and d.day + t.start_time > now() at time zone tz
           and not exists (select 1 from public.individual_sessions s where s.club_id = club and s.external_id = public.ind_ext_id(d.day, t.start_time, t.goalkeepers))
           and not exists (select 1 from public.individual_skips k where k.club_id = club and k.external_id = public.ind_ext_id(d.day, t.start_time, t.goalkeepers))
      ) x
      left join lateral (
        select max(p.location) as location, string_agg(distinct p.coaches, ', ') as coaches, bool_or(p.named) as named from plan p
         where p.kind = case when x.gk then 'Вратарская' else 'Индивидуальная' end
           and p.weekday = extract(isodow from x.at) and p.starts_at = x.at::time
      ) w on true
    union all
    select e.starts_on, e.starts_time, e.ends_time, e.starts_time, 'Дополнительная', 'Дополнительная', e.place, null, false, false, null, null, false
      from public.extra_sessions e where e.club_id = club and e.cancelled_at is null and e.starts_on between d_from and d_to
  ), games as (
    select t.at::date as day, t.at::time as at, m.team, m.opponent, m.venue,
           exists (select 1 from own_groups o where m.team in (o.name, regexp_replace(o.name, '-[A-Z]$', '')) and t.at::date between o.valid_from and o.valid_to) as mine
      from public.matches m cross join lateral (select m.starts_at at time zone tz as at) t
     where m.club_id = club and m.lifecycle_status = 'published' and m.cancelled_at is null and not m.technical
       and m.goals_for is null and m.goals_against is null
       and m.starts_at >= d_from::timestamp at time zone tz and m.starts_at < (d_to + 1)::timestamp at time zone tz
  ), rows_ as (
    select l.day, l.at, l.name as sort, jsonb_build_object('type', 'training', 'day', l.day, 'time', to_char(l.at, 'HH24:MI'), 'end', to_char(l.until, 'HH24:MI'),
             'original', to_char(l.original, 'HH24:MI'), 'name', l.name, 'kind', l.kind, 'location', l.location, 'coaches', l.coaches,
             'mine', l.mine, 'cancelled', l.cancelled, 'to_day', l.moved_to::date, 'to_time', to_char(l.moved_to, 'HH24:MI'),
             'from_day', l.moved_from, 'unscheduled', l.unscheduled) as item
      from lessons l
    union all
    select g.day, g.at, g.team, jsonb_build_object('type', 'match', 'day', g.day, 'time', to_char(g.at, 'HH24:MI'), 'name', g.team,
             'opponent', g.opponent, 'location', g.venue, 'mine', g.mine)
      from games g
  )
  select coalesce(jsonb_agg(r.item order by r.day, r.at nulls last, r.sort, r.item::text), '[]'::jsonb) into items from rows_ r;

  return jsonb_build_object('club_id', club, 'time_zone', tz, 'day', today, 'from', d_from, 'to', d_to, 'linked', card is not null, 'items', items);
end $$;
revoke all on function public.coach_week(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.coach_week(uuid, boolean) to authenticated;
