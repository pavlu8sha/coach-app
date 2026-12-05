-- 0248: игрок, добавленный в приложении, не считается до даты добавления. Условия: docs/PLAYER_ADDED_DATE_ACCEPTANCE.md.
-- 1) create_subscription_month / subscription_month_auto не создают абонементы за месяцы раньше месяца добавления;
-- 2) debtors / parent_debts не показывают долг за такие месяцы без платежей (платежи не прячутся, данные не меняются);
-- 3) points_player_on_roster: игрок не обязателен в составе занятия раньше даты добавления (экран «Отметки» его не показывает).
-- Дата добавления: день по Тбилиси players.created_at, только для игроков без external_id (импортные: created_at = дата импорта, не начало занятий).
-- Тела взяты из последних определений: debtors, parent_debts 0230; create_subscription_month 0032; subscription_month_auto 0200; points_player_on_roster 0181
-- (grep -lEi "function +(public\.)?имя *\(" db/migrations/*.sql). Откат: db/ops/rollback-0248-player-added-date.sql.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Существующие ложные строки абонементов не трогает: db/ops/player-added-date-cleanup.sql.
begin;

create or replace function player_added_day(pid uuid) returns date
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p.external_id is null then tbilisi_day(p.created_at) end from players p where p.id = pid
$$;
revoke execute on function player_added_day(uuid) from public, anon, authenticated, service_role;

create or replace function player_added_month(pid uuid) returns date
language sql stable security definer set search_path = public, pg_temp as $$
  select date_trunc('month', player_added_day(pid))::date
$$;
revoke execute on function player_added_month(uuid) from public, anon, authenticated, service_role;

create or replace function points_player_on_roster(pid uuid, d date) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare st text; cur text; added date := player_added_day(pid);
begin
  if added is not null and d < added then return false; end if;
  select l.status into st from player_status_log l
   where l.player_id = pid and l.on_date <= d
   order by l.on_date desc, l.created_at desc limit 1;
  if found then return st = 'active'; end if;
  select l.status into st from player_status_log l
   where l.player_id = pid
   order by l.on_date, l.created_at limit 1;
  if found then return st <> 'active'; end if;
  select p.status into cur from players p where p.id = pid;
  return coalesce(cur, 'active') = 'active';
end $$;
revoke execute on function points_player_on_roster(uuid, date) from public, anon, authenticated;

create or replace function create_subscription_month(m date) returns int
language plpgsql security definer set search_path = public as $$
declare mm date := date_trunc('month', m)::date; cur date := date_trunc('month', tbilisi_day(now()))::date; n int;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if mm < debt_start() or mm > (cur + interval '1 month')::date then raise exception 'month out of range' using errcode = '22023'; end if;
  insert into subscriptions (player_id, group_id, month, amount_due)
  select pl.id, pl.group_id, mm, coalesce(tariff_for(pl.club_id, pl.group_id, mm), 0)
  from players pl join groups gr on gr.id = pl.group_id
  where pl.status = 'active' and lower(gr.name) <> 'индивидуальные / вратарские'
    and (player_added_month(pl.id) is null or player_added_month(pl.id) <= mm)
  on conflict (player_id, month) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function create_subscription_month(date) from public, anon;
grant execute on function create_subscription_month(date) to authenticated;

create or replace function subscription_month_auto(m date default null) returns int
language plpgsql security definer set search_path = public as $$
declare cur date := date_trunc('month', tbilisi_day(now()))::date; mm date := date_trunc('month', coalesce(m, tbilisi_day(now())))::date; n int;
begin
  if mm < debt_start() or mm > (cur + interval '1 month')::date then raise exception 'month out of range' using errcode = '22023'; end if;
  insert into subscriptions (player_id, group_id, month, amount_due)
  select pl.id, pl.group_id, mm, coalesce(tariff_for(pl.club_id, pl.group_id, mm), 0)
  from players pl join groups gr on gr.id = pl.group_id
  where pl.status = 'active' and lower(gr.name) <> 'индивидуальные / вратарские'
    and not player_per_visit_month(pl.id, mm)
    and (player_added_month(pl.id) is null or player_added_month(pl.id) <= mm)
  on conflict (player_id, month) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function subscription_month_auto(date) from public, anon, authenticated;

create or replace function debtors(m date)
returns table (group_name text, player_id uuid, full_name text, tariff numeric, paid numeric, debt numeric, discount boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare cur date := date_trunc('month', tbilisi_day(now()))::date; mm date := date_trunc('month', m)::date; lim date;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  lim := debt_month_limit(club_event_current_club(), true);
  if mm < debt_start() or mm > lim then raise exception 'month out of range'; end if;
  return query
  select gr.name, pl.id, pl.full_name, t.tariff, coalesce(pm.amt, 0), greatest(t.tariff - coalesce(pm.amt, 0), 0), coalesce(s.discount, false)
  from players pl
  left join subscriptions s on s.player_id = pl.id and s.month = mm
  join groups gr on gr.id = coalesce(s.group_id, pl.group_id)
  cross join lateral (select tariff_for(pl.club_id, gr.id, mm) as tariff) t
  left join lateral (select sum(p.amount) amt from payments p where p.player_id = pl.id and p.pay_month = mm) pm on true
  where pl.status = 'active' and t.tariff is not null
    and lower(gr.name) <> 'индивидуальные / вратарские'
    and (mm >= cur or s.id is not null)
    and (coalesce(pm.amt, 0) > 0 or player_added_month(pl.id) is null or player_added_month(pl.id) <= mm)
    and coalesce(pm.amt, 0) < t.tariff
    and not coalesce(s.discount, false)
    and not coalesce(s.written_off, false)
    and not player_per_visit_month(pl.id, mm)
    and (coalesce(pm.amt, 0) > 0 or not player_paused_month(pl.id, mm))
  order by gr.name, pl.full_name;
end $$;

CREATE OR REPLACE FUNCTION public.parent_debts()
 RETURNS TABLE(player_id uuid, month date, tariff numeric, paid numeric, debt numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare cur date := date_trunc('month', tbilisi_day(now()))::date;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  return query
  with kids as (
    select pl.id pid, pl.club_id, pl.group_id gid
    from players pl
    join player_guardians pg on pg.player_id = pl.id and pg.user_id = current_user_id() and parent_access_ok(pg.user_id, pg.player_id)
    where pl.status = 'active'
      and exists (select 1 from club_settings cs where cs.club_id = pl.club_id and cs.key = 'parent_debt_enabled' and cs.value = 'true')
  ), mon as (
    select generate_series(debt_start(), (cur + interval '1 month')::date, interval '1 month')::date m
  ), base as (
    select k.pid, k.club_id, mo.m, coalesce(s.group_id, k.gid) g, coalesce(s.discount, false) disc, coalesce(s.written_off, false) wo
    from kids k cross join mon mo
    left join subscriptions s on s.player_id = k.pid and s.month = mo.m
    where (mo.m >= cur or s.id is not null) and mo.m <= debt_month_limit(k.club_id, false)
      and (player_added_month(k.pid) is null or player_added_month(k.pid) <= mo.m or exists (select 1 from payments px where px.player_id = k.pid and px.pay_month = mo.m and px.amount > 0))
  ), paid_m as (
    select p.player_id pid, p.pay_month m, sum(p.amount) amt from payments p group by 1, 2
  ), calc as (
    select b.pid, b.m, tariff_for(b.club_id, b.g, b.m) t, coalesce(pm.amt, 0) pd, b.disc, b.wo
    from base b
    left join paid_m pm on pm.pid = b.pid and pm.m = b.m
    left join groups gr on gr.id = b.g
    where coalesce(lower(gr.name), '') <> 'индивидуальные / вратарские'
  )
  select c.pid, c.m, c.t, c.pd,
         case when c.wo or c.disc then 0::numeric else greatest(c.t - c.pd, 0) end
  from calc c where c.t is not null
    and not player_per_visit_month(c.pid, c.m)
    and (c.pd > 0 or not player_paused_month(c.pid, c.m))
  order by c.m desc, c.pid;
end $function$;

commit;
