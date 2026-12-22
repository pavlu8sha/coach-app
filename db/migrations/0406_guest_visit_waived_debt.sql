-- 0406: гостевое доп. посещение («Доп. посещение: U11»), закрытое без оплаты, не долг у родителя. Условия приёмки: docs/GUEST_VISIT_WAIVED_DEBT_ACCEPTANCE.md.
-- Находка Павла 22.12.2026 (Starostenko Timofey): у админа «Закрыто без оплаты» (session_guest_discount(..., 0, причина), 0221: paid = true, paid_amount = 0,
-- amount остаётся ценой визита), а родитель видел «К оплате: 15 ₾». Ветка visit в parent_dues и parent_dues_with_payment_status считала долг как amount - paid_amount.
--  * parent_dues, parent_dues_with_payment_status: у гостя с paid и paid_amount = 0 при amount > 0 долг 0; во втором ещё waived = amount
--    (родитель видит «Закрыто без оплаты: N ₾», как у доп. тренировок и визитов за плату из 0351). Остальные ветки, колонки и права без изменений.
--  * Данные не меняются: у уже закрытых гостей долг уходит сам. Список затронутых: db/ops/readonly-guest-visit-closed-free.sql.
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0386; оба тела последний раз менялись в 0351, grep -lEi "function +(public\.)?parent_dues(_with_payment_status)? *\(" db/migrations/*.sql)
-- и изменены только перечисленным выше. Откат: db/ops/rollback-0406-guest-visit-waived-debt.sql. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;
set local lock_timeout = '4s';
set local statement_timeout = '45s';
set local search_path = public, pg_temp;

do $guard0406$
declare bad text;
begin
  select string_agg(w.sig, ', ' order by w.sig) into bad
  from (values
    ('public.parent_dues()', '6d01945ee043382d652fd6167c8fdbb343c39192ffce16ce9272688524b7af40'),
    ('public.parent_dues_with_payment_status()', 'd64f191d6b9308a00f48a177bb1dd1cd9cdcda40e64239112380c18b61d00039')
  ) as w(sig, old_sha)
  left join pg_proc p on p.oid = to_regprocedure(w.sig)
  where p.oid is null
     or encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex') is distinct from w.old_sha
     or not p.prosecdef
     or p.proconfig is distinct from array['search_path=public, pg_temp']
     or not has_function_privilege('authenticated', p.oid, 'EXECUTE')
     or has_function_privilege('anon', p.oid, 'EXECUTE');
  if bad is not null then
    raise exception '0406: required function bodies differ from 0351 (apply 0351 first, or the functions were changed later): %', bad using errcode = '55000';
  end if;
end $guard0406$;

CREATE OR REPLACE FUNCTION public.parent_dues()
 RETURNS TABLE(player_id uuid, kind text, title text, on_date date, due numeric, paid numeric, debt numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare local_now timestamp := now() at time zone 'Asia/Tbilisi'; today date := (now() at time zone 'Asia/Tbilisi')::date;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  return query
  with kids as (
    select pl.id pid
    from players pl
    join player_guardians pg on pg.player_id = pl.id and pg.user_id = current_user_id() and parent_access_ok(pg.user_id, pg.player_id)
    where pl.status = 'active'
      and exists (select 1 from club_settings cs where cs.club_id = pl.club_id and cs.key = 'parent_debt_enabled' and cs.value = 'true')
  )
  select o.player_id, 'eq'::text,
         case when o.status = 'cancelled' then 'Отменён: ' else '' end
           || coalesce((select string_agg(l.kit, ' + ' order by l.kit) from equipment_order_lines l where l.order_id = o.id), 'Экипировка'),
         o.ordered_on,
         case when o.status = 'cancelled' then 0 else o.total end,
         o.paid,
         case when o.status = 'cancelled' then 0 else greatest(o.total - o.paid, 0) end
  from equipment_orders o join kids k on k.pid = o.player_id
  where o.status <> 'cancelled' or o.paid > 0
  union all
  select b.player_id, 'ind'::text, case when s.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end,
         s.starts_at::date, b.amount, case when b.paid then b.amount else 0 end, case when b.paid then 0 else b.amount end
  from individual_bookings b join individual_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  where s.starts_at < local_now
  union all
  select b.player_id, 'extra'::text, 'Дополнительная тренировка' || coalesce(', ' || s.place, ''),
         s.starts_on, s.amount, case when b.paid then coalesce(b.paid_amount, s.amount) else 0 end,
         case when waived.player_id is not null then 0 when b.paid then greatest(s.amount - coalesce(b.paid_amount, s.amount), 0) else s.amount end
  from extra_bookings b join extra_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  left join owner_private.extra_waivers waived on waived.session_id = b.session_id and waived.player_id = b.player_id
  where s.starts_on <= today and s.cancelled_at is null
  union all
  select g.player_id, 'visit'::text, 'Доп. посещение: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when g.paid and g.paid_amount = 0 and g.amount > 0 then 0 when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end
  from session_guests g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
  where tbilisi_day(s.starts_at) <= today
  union all
  select g.player_id, 'own_visit'::text, 'Оплата за визит: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when waived.player_id is not null then 0 when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end
  from own_visits g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
  left join owner_private.own_visit_waivers waived on waived.session_id = g.session_id and waived.player_id = g.player_id
  where tbilisi_day(s.starts_at) <= today
  union all
  select cp.player_id, 'camp'::text, c.name, c.starts_on, cp.amount, coalesce(pm.amt, 0), greatest(cp.amount - coalesce(pm.amt, 0), 0)
  from camp_participants cp join camps c on c.id = cp.camp_id join kids k on k.pid = cp.player_id
  left join lateral (select sum(x.amount) amt from camp_payments x where x.participant_id = cp.id) pm on true
  where cp.status = 'registered'
  union all
  -- 0292: взносы матчей, как в club_dues (0286): взнос, отмеченный оплаченным без платежей (импорт), оплачен полностью
  select f.player_id, 'match'::text, m.team || coalesce(' — ' || m.opponent, ''), m.played_on, f.amount, pm.got, greatest(f.amount - pm.got, 0)
  from match_fees f join matches m on m.id = f.match_id join kids k on k.pid = f.player_id
  cross join lateral (select case when count(*) = 0 and f.paid then f.amount else coalesce(sum(x.amount), 0) end got
                      from match_payments x where x.match_id = f.match_id and x.player_id = f.player_id) pm
  where f.amount > 0
  union all
  -- 0292: взносы событий (турниры, чемпионаты): отмененный турнир не показывается (0270)
  select f.player_id, 'event'::text, coalesce(nullif(trim(t.name), ''), t.team), t.starts_on, f.amount, pm.got, greatest(f.amount - pm.got, 0)
  from tournament_fees f join tournaments t on t.id = f.tournament_id join kids k on k.pid = f.player_id
  cross join lateral (select case when count(*) = 0 and f.paid then f.amount else coalesce(sum(x.amount), 0) end got
                      from tournament_payments x where x.tournament_id = f.tournament_id and x.player_id = f.player_id) pm
  where f.amount > 0 and t.status <> 'cancelled'
  union all
  -- 0292: мероприятия клуба (0210): активный участник активного или прошедшего мероприятия; освобожденный (цена 0) без платежей не показывается
  select pt.player_id, 'club_event'::text, e.name, e.starts_on, coalesce(pt.individual_price, e.base_price), coalesce(pm.amt, 0),
         greatest(coalesce(pt.individual_price, e.base_price) - coalesce(pm.amt, 0), 0)
  from club_event_participants pt join club_events e on e.id = pt.event_id join kids k on k.pid = pt.player_id
  left join lateral (select sum(x.amount) amt from service_payments x
                     where x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment') pm on true
  where pt.status = 'active' and e.status in ('active', 'finished')
    and (coalesce(pt.individual_price, e.base_price) > 0 or coalesce(pm.amt, 0) > 0)
  order by 4 desc;
end $function$;

CREATE OR REPLACE FUNCTION public.parent_dues_with_payment_status()
 RETURNS TABLE(player_id uuid, kind text, title text, on_date date, due numeric, paid numeric, debt numeric, confirmed_paid numeric, historical_paid numeric, waived numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare local_now timestamp := now() at time zone 'Asia/Tbilisi'; today date := (now() at time zone 'Asia/Tbilisi')::date;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  return query
  with kids as (
    select pl.id pid
    from players pl
    join player_guardians pg on pg.player_id = pl.id and pg.user_id = current_user_id() and parent_access_ok(pg.user_id, pg.player_id)
    where pl.status = 'active'
      and exists (select 1 from club_settings cs where cs.club_id = pl.club_id and cs.key = 'parent_debt_enabled' and cs.value = 'true')
  )
  select o.player_id, 'eq'::text,
         case when o.status = 'cancelled' then 'Отменён: ' else '' end
           || coalesce((select string_agg(l.kit, ' + ' order by l.kit) from equipment_order_lines l where l.order_id = o.id), 'Экипировка'),
         o.ordered_on,
         case when o.status = 'cancelled' then 0 else o.total end,
         o.paid,
         case when o.status = 'cancelled' then 0 else greatest(o.total - o.paid, 0) end, null::numeric, null::numeric, 0::numeric
  from equipment_orders o join kids k on k.pid = o.player_id
  where o.status <> 'cancelled' or o.paid > 0
  union all
  select b.player_id, 'ind'::text, case when s.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end,
         s.starts_at::date, b.amount, case when b.paid then b.amount else 0 end, case when b.paid then 0 else b.amount end,
         pm.confirmed, case when pm.n = 0 and b.paid then greatest(b.amount, 0) else 0 end, 0::numeric
  from individual_bookings b join individual_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  left join lateral (
    select count(*) n, greatest(coalesce(sum(x.amount), 0), 0) confirmed from service_payments x
     where x.kind = 'individual' and x.ref_id = b.session_id and x.player_id = b.player_id
       and x.op in ('payment', 'reversal', 'refund')
  ) pm on true
  where s.starts_at < local_now
  union all
  select b.player_id, 'extra'::text, 'Дополнительная тренировка' || coalesce(', ' || s.place, ''),
         s.starts_on, s.amount, case when b.paid then coalesce(b.paid_amount, s.amount) else 0 end,
         case when waived.player_id is not null then 0 when b.paid then greatest(s.amount - coalesce(b.paid_amount, s.amount), 0) else s.amount end,
         pm.confirmed, case when pm.n = 0 and b.paid then greatest(coalesce(b.paid_amount, s.amount), 0) else 0 end,
         case when waived.player_id is not null then s.amount else 0 end
  from extra_bookings b join extra_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  left join owner_private.extra_waivers waived on waived.session_id = b.session_id and waived.player_id = b.player_id
  left join lateral (
    select count(*) n, greatest(coalesce(sum(x.amount), 0), 0) confirmed from service_payments x
     where x.kind = 'extra' and x.ref_id = b.session_id and x.player_id = b.player_id
       and x.op in ('payment', 'reversal', 'refund')
  ) pm on true
  where s.starts_on <= today and s.cancelled_at is null
  union all
  select g.player_id, 'visit'::text, 'Доп. посещение: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when g.paid and g.paid_amount = 0 and g.amount > 0 then 0 when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end,
         pm.confirmed, case when pm.n = 0 and g.paid then greatest(coalesce(g.paid_amount, g.amount), 0) else 0 end,
         case when g.paid and g.paid_amount = 0 and g.amount > 0 then g.amount else 0 end
  from session_guests g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
  left join lateral (
    select count(*) n, greatest(coalesce(sum(x.amount), 0), 0) confirmed from service_payments x
     where x.kind = 'visit' and x.ref_id = g.session_id and x.player_id = g.player_id
       and x.op in ('payment', 'reversal', 'refund')
  ) pm on true
  where tbilisi_day(s.starts_at) <= today
  union all
  select g.player_id, 'own_visit'::text, 'Оплата за визит: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when waived.player_id is not null then 0 when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end,
         pm.confirmed, case when pm.n = 0 and g.paid then greatest(coalesce(g.paid_amount, g.amount), 0) else 0 end,
         case when waived.player_id is not null then g.amount else 0 end
  from own_visits g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
  left join owner_private.own_visit_waivers waived on waived.session_id = g.session_id and waived.player_id = g.player_id
  left join lateral (
    select count(*) n, greatest(coalesce(sum(x.amount), 0), 0) confirmed from service_payments x
     where x.kind = 'own_visit' and x.ref_id = g.session_id and x.player_id = g.player_id
       and x.op in ('payment', 'reversal', 'refund')
  ) pm on true
  where tbilisi_day(s.starts_at) <= today
  union all
  select cp.player_id, 'camp'::text, c.name, c.starts_on, cp.amount, coalesce(pm.amt, 0), greatest(cp.amount - coalesce(pm.amt, 0), 0), null::numeric, null::numeric, 0::numeric
  from camp_participants cp join camps c on c.id = cp.camp_id join kids k on k.pid = cp.player_id
  left join lateral (select sum(x.amount) amt from camp_payments x where x.participant_id = cp.id) pm on true
  where cp.status = 'registered'
  union all
  -- 0292: взносы матчей, как в club_dues (0286): взнос, отмеченный оплаченным без платежей (импорт), оплачен полностью
  select f.player_id, 'match'::text, m.team || coalesce(' — ' || m.opponent, ''), m.played_on, f.amount, pm.got, greatest(f.amount - pm.got, 0), pm.confirmed, pm.historical, 0::numeric
  from match_fees f join matches m on m.id = f.match_id join kids k on k.pid = f.player_id
  cross join lateral (
    select case when count(*) = 0 and f.paid then f.amount else coalesce(sum(x.amount), 0) end got,
           greatest(coalesce(sum(x.amount) filter (where x.method is distinct from 'import' and src.method is distinct from 'import'), 0), 0) confirmed,
           case when count(*) = 0 and f.paid then f.amount else
             greatest(coalesce(sum(x.amount) filter (where x.method = 'import' or src.method = 'import'), 0), 0) end historical
    from match_payments x left join match_payments src on src.id = x.cancels and src.match_id = x.match_id and src.player_id = x.player_id
    where x.match_id = f.match_id and x.player_id = f.player_id
  ) pm
  where f.amount > 0
  union all
  -- 0292: взносы событий (турниры, чемпионаты): отмененный турнир не показывается (0270)
  select f.player_id, 'event'::text, coalesce(nullif(trim(t.name), ''), t.team), t.starts_on, f.amount, pm.got, greatest(f.amount - pm.got, 0), pm.confirmed, pm.historical, 0::numeric
  from tournament_fees f join tournaments t on t.id = f.tournament_id join kids k on k.pid = f.player_id
  cross join lateral (
    select case when count(*) = 0 and f.paid then f.amount else coalesce(sum(x.amount), 0) end got,
           greatest(coalesce(sum(x.amount) filter (where x.method is distinct from 'import' and src.method is distinct from 'import'), 0), 0) confirmed,
           case when count(*) = 0 and f.paid then f.amount else
             greatest(coalesce(sum(x.amount) filter (where x.method = 'import' or src.method = 'import'), 0), 0) end historical
    from tournament_payments x left join tournament_payments src on src.id = x.cancels and src.tournament_id = x.tournament_id and src.player_id = x.player_id
    where x.tournament_id = f.tournament_id and x.player_id = f.player_id
  ) pm
  where f.amount > 0 and t.status <> 'cancelled'
  union all
  -- 0292: мероприятия клуба (0210): активный участник активного или прошедшего мероприятия; освобожденный (цена 0) без платежей не показывается
  select pt.player_id, 'club_event'::text, e.name, e.starts_on, coalesce(pt.individual_price, e.base_price), coalesce(pm.amt, 0),
         greatest(coalesce(pt.individual_price, e.base_price) - coalesce(pm.amt, 0), 0), null::numeric, null::numeric, 0::numeric
  from club_event_participants pt join club_events e on e.id = pt.event_id join kids k on k.pid = pt.player_id
  left join lateral (select sum(x.amount) amt from service_payments x
                     where x.kind = 'event' and x.ref_id = pt.event_id and x.player_id = pt.player_id and x.op = 'payment') pm on true
  where pt.status = 'active' and e.status in ('active', 'finished')
    and (coalesce(pt.individual_price, e.base_price) > 0 or coalesce(pm.amt, 0) > 0)
  order by 4 desc;
end $function$;

do $check0406$
begin
  if (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.parent_dues()'), to_regprocedure('public.parent_dues_with_payment_status()'))
        and p.prosecdef and p.proconfig = array['search_path=public, pg_temp']
        and position('g.paid_amount = 0 and g.amount > 0' in p.prosrc) > 0
        and has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')) <> 2 then
    raise exception '0406: result check failed' using errcode = '55000';
  end if;
end $check0406$;

commit;
