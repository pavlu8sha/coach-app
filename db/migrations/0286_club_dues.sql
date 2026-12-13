-- 0286: «Все долги» — сводка всех открытых долгов клуба в одном месте для администратора (#269, решение владельца 01.12.2026, ТЗ-6).
-- Условия: docs/CLUB_DUES_ACCEPTANCE.md. Новая функция club_dues() только читает данные; таблицы и существующие функции не меняются.
-- Доступ: администратор и только своего клуба (club_event_current_club(), как в 0202); клуб не определен — отказ 42501.
-- Правила взяты из уже работающих расчетов, без новых финансовых правил:
--   абонемент — как debtors(m) (0248) по всем месяцам сезона до debt_month_limit, плюс правило экрана «Должники» о переводе в индивидуальные;
--   экипировка, индивидуальные, дополнительные, доп. посещения, оплата за визит, сборы, взносы матчей и событий — как «Прием оплат» (CashDesk.loadDues);
--   мероприятия клуба — как club_event_participants_list (0210): цена участника минус платежи service_payments kind='event', op='payment'.
-- Одно обязательство — одна строка; родители не участвуют в расчете, поэтому при двух родителях долг не удваивается.
-- Откат: db/ops/rollback-0286-club-dues.sql. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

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
    select p.id, p.club_id, p.full_name, p.status, p.group_id, g.name gname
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
      and lower(gr.name) <> 'индивидуальные / вратарские'
      -- как на экране «Должники»: в текущем и будущих месяцах игрок, переведенный в индивидуальные, абонементом не должен
      and not (mo.m >= cur and coalesce(p.gname, '') ~* '^\s*индивидуальн')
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

revoke execute on function club_dues() from public, anon;
grant execute on function club_dues() to authenticated;

commit;
