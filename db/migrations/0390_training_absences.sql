-- 0390: «Не придем», родитель предупреждает о пропуске групповой тренировки. Условия: docs/TRAINING_ABSENCE_ACCEPTANCE.md.
--  * training_absences: одна строка на ребенка и день. Причина не хранится. Доступ только через функции.
--  * training_absence_set / training_absence_days: родитель с действующим доступом (parent_access_ok).
--  * group_absences_on_date: тренер и администратор своего клуба (roster_access_ok), подсказка в «Отметках».
-- Посещаемость, баллы и оплаты не меняются. Существующие функции не пересоздаются.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Откат: db/ops/rollback-0390-training-absences.sql.
begin;

create table if not exists public.training_absences (
  player_id uuid not null references public.players(id) on delete cascade,
  day date not null,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (player_id, day)
);
alter table public.training_absences enable row level security;
revoke all on public.training_absences from public, anon, authenticated;
grant select, insert, update, delete on public.training_absences to service_role;

-- Начало первой неотмененной групповой тренировки группы в этот день (с учетом изменения на день, 0280); null: тренировки нет.
create or replace function public.training_day_start(g uuid, d date) returns time
language sql stable security definer set search_path = '' as $$
  select min(coalesce(c.new_starts, ws.starts_at))
  from public.weekly_schedule ws
  left join public.schedule_day_changes c on c.slot_id = ws.id and c.day = d
  where ws.group_id = g and ws.kind = 'Групповая' and ws.weekday = extract(isodow from d)::int
    and not coalesce(c.cancelled, false)
$$;
revoke execute on function public.training_day_start(uuid, date) from public, anon, authenticated, service_role;

-- Последний день непрерывного предупреждения, в которое входит d; null: на d предупреждения нет.
create or replace function public.training_absence_until(p uuid, d date) returns date
language sql stable security definer set search_path = '' as $$
  select min(a.day) from public.training_absences a
  where a.player_id = p and a.day >= d
    and exists (select 1 from public.training_absences x where x.player_id = p and x.day = d)
    and not exists (select 1 from public.training_absences n where n.player_id = p and n.day = a.day + 1)
$$;
revoke execute on function public.training_absence_until(uuid, date) from public, anon, authenticated, service_role;

create or replace function public.training_absence_set(p_player uuid, p_from date, p_to date, p_absent boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := public.current_user_id(); today date := public.tbilisi_day(now()); st time;
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_player is null or p_from is null or p_to is null or p_absent is null or p_from > p_to then
    raise exception 'invalid date range' using errcode = '22023';
  end if;
  if not exists (select 1 from public.player_guardians pg
                 where pg.player_id = p_player and pg.user_id = me and public.parent_access_ok(pg.user_id, pg.player_id)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_to - p_from > 92 then raise exception 'date range too large' using errcode = '22023'; end if;
  if p_from < today then raise exception 'training already started' using errcode = '22023'; end if;
  if p_from = today then
    st := public.training_day_start(public.points_group_at(p_player, today), today);
    if st is not null and (now() at time zone 'Asia/Tbilisi')::time >= st then
      raise exception 'training already started' using errcode = '22023';
    end if;
  end if;
  if p_absent then
    insert into public.training_absences (player_id, day, created_by)
      select p_player, p_from + i, me from generate_series(0, p_to - p_from) i
      on conflict (player_id, day) do nothing;
  else
    delete from public.training_absences a where a.player_id = p_player and a.day between p_from and p_to;
  end if;
end $$;

-- Дни групповых тренировок ребенка с сегодняшнего: время начала, есть ли предупреждение и до какого дня, можно ли еще менять.
create or replace function public.training_absence_days(p_player uuid, p_from date, p_to date)
returns table (day date, starts_at time, absent boolean, until date, can_change boolean)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := public.current_user_id(); today date := public.tbilisi_day(now()); t time := (now() at time zone 'Asia/Tbilisi')::time;
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_player is null or p_from is null or p_to is null or p_from > p_to or p_to - p_from > 180 then
    raise exception 'invalid date range' using errcode = '22023';
  end if;
  if not exists (select 1 from public.player_guardians pg
                 where pg.player_id = p_player and pg.user_id = me and public.parent_access_ok(pg.user_id, pg.player_id)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select x.d, x.st, x.u is not null, x.u, x.d > today or t < x.st
  from (
    select s.d, public.training_day_start(public.points_group_at(p_player, s.d), s.d) as st, public.training_absence_until(p_player, s.d) as u
    from (select p_from + i as d from generate_series(0, p_to - p_from) i) s
    where s.d >= today
  ) x
  where x.st is not null
  order by x.d;
end $$;

create or replace function public.group_absences_on_date(g uuid, d date) returns table (player_id uuid, until date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if g is null or d is null then raise exception 'group and date required' using errcode = '22023'; end if;
  if not public.roster_access_ok(g) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select a.player_id, public.training_absence_until(a.player_id, d)
  from public.training_absences a
  where a.day = d and public.points_group_at(a.player_id, d) = g;
end $$;

revoke execute on function public.training_absence_set(uuid, date, date, boolean), public.training_absence_days(uuid, date, date),
  public.group_absences_on_date(uuid, date) from public, anon, service_role;
grant execute on function public.training_absence_set(uuid, date, date, boolean), public.training_absence_days(uuid, date, date),
  public.group_absences_on_date(uuid, date) to authenticated;

commit;
