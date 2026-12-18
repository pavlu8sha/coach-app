-- #1008, этап 1: признак «есть абонемент» у группы вместо проверки ее названия.
-- Колонка groups.has_subscription: true — абонемент есть, false — нет, null — группа не классифицирована.
-- Пока признак null, каждая функция ведет себя по старому правилу по названию, поэтому без заполнения
-- признаков поведение не меняется. Заполнение признаков — отдельный скрипт db/ops/group-has-subscription-1008.sql,
-- его запускают вручную после проверки предпросмотра db/ops/readonly-group-has-subscription-1008.sql.
-- Тела функций взяты из последних определений: 0248 (create_subscription_month, subscription_month_auto, debtors,
-- parent_debts), 0200 (subscription_month_missing), 0286 (club_dues), 0229 (own_visits_backfill,
-- attendance_own_visit_sync), 0291 (debt_reminder_plan). Изменено только условие о группе.

alter table public.groups add column if not exists has_subscription boolean;
comment on column public.groups.has_subscription is
  'Есть ли у группы абонемент (#1008). null = не классифицирована: функции берут старое правило по названию.';

create or replace function create_subscription_month(m date) returns int
language plpgsql security definer set search_path = public as $$
declare mm date := date_trunc('month', m)::date; cur date := date_trunc('month', tbilisi_day(now()))::date; n int;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if mm < debt_start() or mm > (cur + interval '1 month')::date then raise exception 'month out of range' using errcode = '22023'; end if;
  insert into subscriptions (player_id, group_id, month, amount_due)
  select pl.id, pl.group_id, mm, coalesce(tariff_for(pl.club_id, pl.group_id, mm), 0)
  from players pl join groups gr on gr.id = pl.group_id
  where pl.status = 'active' and coalesce(gr.has_subscription, lower(gr.name) <> 'индивидуальные / вратарские')
    and (player_added_month(pl.id) is null or player_added_month(pl.id) <= mm)
  on conflict (player_id, month) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function subscription_month_auto(m date default null) returns int
language plpgsql security definer set search_path = public as $$
declare cur date := date_trunc('month', tbilisi_day(now()))::date; mm date := date_trunc('month', coalesce(m, tbilisi_day(now())))::date; n int;
begin
  if mm < debt_start() or mm > (cur + interval '1 month')::date then raise exception 'month out of range' using errcode = '22023'; end if;
  insert into subscriptions (player_id, group_id, month, amount_due)
  select pl.id, pl.group_id, mm, coalesce(tariff_for(pl.club_id, pl.group_id, mm), 0)
  from players pl join groups gr on gr.id = pl.group_id
  where pl.status = 'active' and coalesce(gr.has_subscription, lower(gr.name) <> 'индивидуальные / вратарские')
    and not player_per_visit_month(pl.id, mm)
    and (player_added_month(pl.id) is null or player_added_month(pl.id) <= mm)
  on conflict (player_id, month) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function subscription_month_missing(m date) returns int
language plpgsql stable security definer set search_path = public as $$
declare mm date := date_trunc('month', m)::date; cur date := date_trunc('month', tbilisi_day(now()))::date; n int;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if mm < debt_start() or mm > (cur + interval '1 month')::date then raise exception 'month out of range' using errcode = '22023'; end if;
  select count(*)::int into n
  from players pl join groups gr on gr.id = pl.group_id
  where pl.status = 'active' and coalesce(gr.has_subscription, lower(gr.name) <> 'индивидуальные / вратарские')
    and not player_per_visit_month(pl.id, mm)
    and not exists (select 1 from subscriptions s where s.player_id = pl.id and s.month = mm);
  return n;
end $$;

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
    and coalesce(gr.has_subscription, lower(gr.name) <> 'индивидуальные / вратарские')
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
    where coalesce(gr.has_subscription, coalesce(lower(gr.name), '') <> 'индивидуальные / вратарские')
  )
  select c.pid, c.m, c.t, c.pd,
         case when c.wo or c.disc then 0::numeric else greatest(c.t - c.pd, 0) end
  from calc c where c.t is not null
    and not player_per_visit_month(c.pid, c.m)
    and (c.pd > 0 or not player_paused_month(c.pid, c.m))
  order by c.m desc, c.pid;
end $function$;

create or replace function club_dues()
returns table (player_id uuid, full_name text, player_status text, group_name text, kind text, ref_id text, detail text, extra text,
               on_date date, location text, due numeric, paid numeric, debt numeric)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  cur date := date_trunc('month', tbilisi_day(now()))::date;
  lim date;
  local_now timestamp := now() at time zone 'Asia/Tbilisi';
  today date := tbilisi_day(now());
  c uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  -- только клуб вызывающего (как в разделе мероприятий, 0202): клуб не определен — отказ, а не общая выборка
  c := club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  lim := debt_month_limit(c, true);
  return query
  with pl as (
    select p.id, p.club_id, p.full_name, p.status, p.group_id, g.name gname, g.has_subscription gsub
    from players p left join groups g on g.id = p.group_id
    where p.club_id = c
  ), mon as (
    select generate_series(debt_start(), lim, interval '1 month')::date m
  ), sub as (
    -- абонемент: те же условия, что в debtors(m), по каждому месяцу сезона
    select p.id pid, mo.m, gr.name grname, gr.location loc, t.tariff, coalesce(pm.amt, 0) got
    from pl p
    cross join mon mo
    left join subscriptions s on s.player_id = p.id and s.month = mo.m
    join groups gr on gr.id = coalesce(s.group_id, p.group_id)
    cross join lateral (select tariff_for(p.club_id, gr.id, mo.m) as tariff) t
    left join lateral (select sum(x.amount) amt from payments x where x.player_id = p.id and x.pay_month = mo.m) pm on true
    where p.status = 'active' and t.tariff is not null
      and coalesce(gr.has_subscription, lower(gr.name) <> 'индивидуальные / вратарские')
      -- как на экране «Должники»: в текущем и будущих месяцах игрок, переведенный в индивидуальные, абонементом не должен
      and not (mo.m >= cur and coalesce(not p.gsub, coalesce(p.gname, '') ~* '^\s*индивидуальн'))
      and (mo.m >= cur or s.id is not null)
      and (coalesce(pm.amt, 0) > 0 or player_added_month(p.id) is null or player_added_month(p.id) <= mo.m)
      and coalesce(pm.amt, 0) < t.tariff
      and not coalesce(s.discount, false)
      and not coalesce(s.written_off, false)
      and not player_per_visit_month(p.id, mo.m)
      and (coalesce(pm.amt, 0) > 0 or not player_paused_month(p.id, mo.m))
  ), rows_all as (
    select s.pid, 'sub'::text k, s.m::text rid, s.grname det, null::text ex, s.m d, s.loc, s.tariff du, s.got pd
    from sub s
    union all
    -- экипировка: отмененный заказ к оплате не предлагается (0185)
    select o.player_id, 'eq', o.id::text,
           (select string_agg(distinct l.kit, ' + ') from equipment_order_lines l where l.order_id = o.id), null, o.ordered_on, o.location, o.total, o.paid
    from equipment_orders o
    where o.player_id is not null and o.status <> 'cancelled' and o.paid < o.total
    union all
    -- индивидуальные и вратарские: только прошедшие и не оплаченные
    select b.player_id, 'ind', b.session_id::text, case when s.goalkeepers then 'gk' else 'ind' end, null, s.starts_at::date, null, b.amount, 0::numeric
    from individual_bookings b join individual_sessions s on s.id = b.session_id
    where not b.paid and s.starts_at <= local_now and b.amount > 0
    union all
    -- дополнительные тренировки: прошедшие, не отмененные, с ценой
    select b.player_id, 'extra', b.session_id::text, null, null, s.starts_on, s.place, s.amount, 0::numeric
    from extra_bookings b join extra_sessions s on s.id = b.session_id
    where not b.paid and s.starts_on <= today and s.cancelled_at is null and s.amount > 0
    union all
    -- доп. посещения тренировок другой группы (0178)
    select g.player_id, 'visit', g.session_id::text, gr.name, null, tbilisi_day(s.starts_at), gr.location, g.amount, 0::numeric
    from session_guests g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id
    where not g.paid and g.amount > 0 and tbilisi_day(s.starts_at) <= today
    union all
    -- оплата за визит (0200)
    select v.player_id, 'own_visit', v.session_id::text, gr.name, null, tbilisi_day(s.starts_at), gr.location, v.amount, 0::numeric
    from own_visits v join sessions s on s.id = v.session_id join groups gr on gr.id = s.group_id
    where not v.paid and v.amount > 0 and tbilisi_day(s.starts_at) <= today
    union all
    -- сборы: записанные участники, остаток = цена участника минус платежи сбора
    select cp.player_id, 'camp', cp.id::text, c.name, null, c.starts_on, c.location, cp.amount, coalesce(pm.amt, 0)
    from camp_participants cp join camps c on c.id = cp.camp_id
    left join lateral (select sum(x.amount) amt from camp_payments x where x.participant_id = cp.id) pm on true
    where cp.player_id is not null and cp.status = 'registered' and coalesce(pm.amt, 0) < cp.amount
    union all
    -- взносы матчей: флаг paid без платежей — оплата из импорта (как в match_pay)
    select f.player_id, 'match', f.match_id::text, m.team || coalesce(' — ' || m.opponent, ''), m.kind, m.played_on, null, f.amount,
           case when pm.n = 0 and f.paid then f.amount else coalesce(pm.amt, 0) end
    from match_fees f join matches m on m.id = f.match_id
    cross join lateral (select count(*) n, sum(x.amount) amt from match_payments x where x.match_id = f.match_id and x.player_id = f.player_id) pm
    where f.amount > 0
    union all
    -- взносы событий (турниры): отмененный турнир долга не дает (0270)
    select f.player_id, 'event', f.tournament_id::text, coalesce(nullif(trim(t.name), ''), t.team), t.kind, t.starts_on, null, f.amount,
           case when pm.n = 0 and f.paid then f.amount else coalesce(pm.amt, 0) end
    from tournament_fees f join tournaments t on t.id = f.tournament_id
    cross join lateral (select count(*) n, sum(x.amount) amt from tournament_payments x where x.tournament_id = f.tournament_id and x.player_id = f.player_id) pm
    where f.amount > 0 and t.status <> 'cancelled'
    union all
    -- мероприятия клуба (0210): открытые для оплаты мероприятия, участник не отменен
    select pt.player_id, 'club_event', pt.id::text, e.name, null, e.starts_on, e.place, coalesce(pt.individual_price, e.base_price), coalesce(pm.amt, 0)
    from club_event_participants pt join club_events e on e.id = pt.event_id
    left join lateral (select sum(x.amount) amt from service_payments x
                       where x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment') pm on true
    where pt.status = 'active' and e.status in ('active', 'finished') and e.club_id = c
  )
  select r.pid, p.full_name, p.status, p.gname, r.k, r.rid, r.det, r.ex, r.d, r.loc,
         round(r.du, 2), round(r.pd, 2), round(greatest(r.du - r.pd, 0), 2)
  from rows_all r join pl p on p.id = r.pid
  where r.du - r.pd > 0
  order by p.full_name, r.k, r.d nulls last, r.rid;
end $$;

create or replace function own_visits_backfill(p uuid) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare pl players; n int;
begin
  select * into pl from players where id = p for update;
  if not found or pl.pay_mode_from is null then return 0; end if;
  insert into own_visits (session_id, player_id, amount)
    select s.id, pl.id, own_visit_fee(g.club_id)
      from attendance a
      join sessions s on s.id = a.session_id
      join groups g on g.id = s.group_id
     where a.player_id = pl.id and a.status = 'present'
       and s.kind = 'training' and coalesce(g.has_subscription, lower(g.name) <> 'индивидуальные / вратарские') and g.club_id = pl.club_id
       and tbilisi_day(s.starts_at) >= pl.pay_mode_from and tbilisi_day(s.starts_at) <= tbilisi_day(now())
       and player_per_visit_month(pl.id, date_trunc('month', tbilisi_day(s.starts_at))::date)
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function attendance_own_visit_sync() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare sid uuid; pid uuid; pl players; ses sessions; present boolean; ov own_visits; club uuid; gname text; gsub boolean;
begin
  if tg_op = 'DELETE' then sid := old.session_id; pid := old.player_id; present := false;
  else sid := new.session_id; pid := new.player_id; present := (new.status = 'present');
  end if;
  select * into pl from players where id = pid for share;
  if not found or pl.pay_mode_from is null then return null; end if;
  select * into ses from sessions where id = sid;
  if not found or not player_per_visit_day(pid, tbilisi_day(ses.starts_at)) then return null; end if;
  select g.club_id, lower(g.name), g.has_subscription into club, gname, gsub from groups g where g.id = ses.group_id;
  -- граница только на создание визита; неоплаченный визит за такое занятие (если остался с 0200/0213) при снятии отметки удаляется как раньше
  if present and (ses.kind <> 'training' or club is distinct from pl.club_id or coalesce(not gsub, gname = 'индивидуальные / вратарские')) then return null; end if;
  if present then
    if not exists (select 1 from own_visits where session_id = sid and player_id = pid) then
      insert into own_visits (session_id, player_id, amount) values (sid, pid, own_visit_fee(club)) on conflict do nothing;
    end if;
  else
    select * into ov from own_visits where session_id = sid and player_id = pid for update;
    if found then
      if ov.paid then raise exception 'visit paid' using errcode = '22023'; end if;
      delete from own_visits where session_id = sid and player_id = pid;
    end if;
  end if;
  return null;
end $$;

create or replace function debt_reminder_plan(c uuid, mm date)
returns table (user_id uuid, parent_name text, player_ids uuid[], names text, debt numeric, channel text, reason text, last_sent_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with d as (
    select db.player_id pid, db.full_name, db.debt
      from debtors(mm) db join players p on p.id = db.player_id
     where p.club_id = c and db.debt > 0
       -- как на экране «Должники»: в текущем и будущих месяцах ушедший в индивидуальные абонементом не должен
       and (mm < date_trunc('month', tbilisi_day(now()))::date
            or not exists (select 1 from groups g where g.id = p.group_id and coalesce(not g.has_subscription, lower(btrim(g.name)) like 'индивидуальн%')))
  ), par as (
    select pg.user_id uid, d.pid, d.full_name, d.debt
      from d join player_guardians pg on pg.player_id = d.pid
     where parent_access_ok(pg.user_id, d.pid)
  ), fam as (
    select par.uid, array_agg(par.pid order by par.full_name) pids, string_agg(par.full_name, ', ' order by par.full_name) nm, sum(par.debt) debt
      from par group by par.uid
  ), last_bot as (
    select r.user_id uid, max(dr.created_at) last_at
      from debt_reminder_recipients r join debt_reminders dr on dr.id = r.reminder_id
     where dr.club_id = c and dr.month = mm and r.channel = 'bot'
     group by r.user_id
  )
  select f.uid, coalesce(u.display_name, ''), f.pids, f.nm, f.debt,
         case when not u.notifications_enabled then 'manual'
              when lb.last_at > now() - interval '1 day' then 'recent' else 'bot' end,
         case when not u.notifications_enabled then 'notifications_off' end,
         lb.last_at
    from fam f join users u on u.id = f.uid
    left join last_bot lb on lb.uid = f.uid
  union all
  -- родителя с действующим доступом нет: no_access, если родитель привязан (согласие отозвано или не дано), иначе no_parent
  select null::uuid, '', array[d.pid], d.full_name, d.debt, 'manual',
         case when exists (select 1 from player_guardians pg where pg.player_id = d.pid) then 'no_access' else 'no_parent' end,
         null::timestamptz
    from d where not exists (select 1 from par where par.pid = d.pid)
$$;

