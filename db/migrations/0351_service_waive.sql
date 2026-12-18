-- 0351 (#723): закрытие без оплаты доп. тренировки и визита за плату. Условия приёмки: docs/SERVICE_WAIVE_723_ACCEPTANCE.md.
-- Решение владельца 19.11.2026 (вариант B): обязательство закрывается без денег по основанию «Бесплатное посещение по решению клуба»
-- (club_free) или «Индивидуальное освобождение от оплаты» (individual, причина обязательна). Это не платёж: service_payments, касса и доходы не меняются.
--  * extra_bookings, own_visits: поля waived_reason, waived_comment, waived_by, waived_at и ограничение согласованности
--    (закрытая запись: paid = true, paid_amount = 0, method = null). Прежние записи не меняются (их список: db/ops/readonly-723-zero-paid.sql).
--  * Новые extra_waive (админ или админ локации тренировки) и own_visit_waive (только админ), запись в audit_log; повтор ничего не меняет.
--  * extra_set_paid, own_visit_set_paid: оплата нулём при ненулевой цене отклоняется (bad amount); отмена оплаты у закрытой записи снимает закрытие без сторно.
--  * parent_dues, parent_dues_with_payment_status (+ колонка waived): долг закрытой записи 0. player_visit_month: ключ waived.
--  * booking_cancel, extra_cancel_session: закрытая без оплаты запись уходит в отмены со статусом cancelled и суммой 0. booking_board: ключ waived у своих записей.
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0323: extra_set_paid 0085, own_visit_set_paid 0200,
-- parent_dues 0292, parent_dues_with_payment_status 0305, player_visit_month 0229, booking_cancel 0174, extra_cancel_session 0196, booking_board 0173)
-- и изменены только перечисленным выше; search_path всех пересоздаваемых функций: public, pg_temp. Урок 2026-11-11: перед слиянием обновить ветку с master
-- и пересобрать тела, если эти функции менялись после.
-- Откат: db/ops/rollback-0351-service-waive.sql. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

-- 1. Поля закрытия без оплаты
alter table extra_bookings add column if not exists waived_reason text;
alter table extra_bookings add column if not exists waived_comment text;
alter table extra_bookings add column if not exists waived_by uuid references users(id);
alter table extra_bookings add column if not exists waived_at timestamptz;
alter table extra_bookings drop constraint if exists extra_bookings_waived_check;
alter table extra_bookings add constraint extra_bookings_waived_check check (
  (waived_reason is null and waived_comment is null and waived_by is null and waived_at is null)
  or (waived_reason in ('club_free', 'individual') and waived_at is not null and paid and paid_amount = 0 and method is null
      and (waived_reason <> 'individual' or length(trim(coalesce(waived_comment, ''))) > 0)
      and length(coalesce(waived_comment, '')) <= 500));

alter table own_visits add column if not exists waived_reason text;
alter table own_visits add column if not exists waived_comment text;
alter table own_visits add column if not exists waived_by uuid references users(id);
alter table own_visits add column if not exists waived_at timestamptz;
alter table own_visits drop constraint if exists own_visits_waived_check;
alter table own_visits add constraint own_visits_waived_check check (
  (waived_reason is null and waived_comment is null and waived_by is null and waived_at is null)
  or (waived_reason in ('club_free', 'individual') and waived_at is not null and paid and paid_amount = 0 and method is null
      and (waived_reason <> 'individual' or length(trim(coalesce(waived_comment, ''))) > 0)
      and length(coalesce(waived_comment, '')) <= 500));

-- 2. Проверка основания и причины (служебная, authenticated недоступна)
create or replace function public.service_waive_args_ok(reason text, cmt text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if reason is null or reason not in ('club_free', 'individual') then raise exception 'bad reason' using errcode = '22023'; end if;
  if reason = 'individual' and length(trim(coalesce(cmt, ''))) = 0 then raise exception 'comment required' using errcode = '22023'; end if;
  if length(trim(coalesce(cmt, ''))) > 500 then raise exception 'comment too long' using errcode = '22023'; end if;
  return nullif(trim(coalesce(cmt, '')), '');
end $$;
revoke execute on function public.service_waive_args_ok(text, text) from public, anon, authenticated;

-- 3. Доп. тренировка: закрыть без оплаты (админ или админ локации этой тренировки, только свой клуб)
create or replace function public.extra_waive(s uuid, p uuid, reason text, cmt text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare ses public.extra_sessions; b public.extra_bookings; c text;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (public.is_admin() or public.has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.service_waive_args_ok(reason, cmt);
  select * into ses from public.extra_sessions where id = s;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if ses.club_id is distinct from public.club_event_current_club() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not public.is_admin() and not public.is_location_admin(ses.place) then raise exception 'forbidden' using errcode = '42501'; end if;
  if ses.cancelled_at is not null then raise exception 'session cancelled' using errcode = '22023'; end if;
  select * into b from public.extra_bookings where session_id = s and player_id = p for update;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if b.waived_reason is not null then return; end if; -- повтор: прежнее закрытие не меняется
  if b.paid then raise exception 'already paid' using errcode = '22023'; end if;
  if ses.amount <= 0 then raise exception 'nothing to waive' using errcode = '22023'; end if;
  update public.extra_bookings
     set paid = true, paid_amount = 0, method = null,
         waived_reason = reason, waived_comment = c, waived_by = public.current_user_id(), waived_at = now()
   where session_id = s and player_id = p;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'service_waive', 'extra_bookings', s, null,
          jsonb_build_object('player_id', p, 'reason', reason, 'comment', c, 'amount', ses.amount));
end $$;
revoke execute on function public.extra_waive(uuid, uuid, text, text) from public, anon;
grant execute on function public.extra_waive(uuid, uuid, text, text) to authenticated;

-- 4. Визит за плату: закрыть без оплаты (только администратор своего клуба)
create or replace function public.own_visit_waive(s uuid, p uuid, reason text, cmt text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare g public.own_visits; c text;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.service_waive_args_ok(reason, cmt);
  if not exists (select 1 from public.players pl where pl.id = p and pl.club_id = public.club_event_current_club()) then
    if exists (select 1 from public.players pl where pl.id = p) then raise exception 'forbidden' using errcode = '42501'; end if;
    raise exception 'visit not found' using errcode = 'P0002';
  end if;
  select * into g from public.own_visits where session_id = s and player_id = p for update;
  if not found then raise exception 'visit not found' using errcode = 'P0002'; end if;
  if g.waived_reason is not null then return; end if; -- повтор: прежнее закрытие не меняется
  if g.paid then raise exception 'already paid' using errcode = '22023'; end if;
  if g.amount <= 0 then raise exception 'nothing to waive' using errcode = '22023'; end if;
  update public.own_visits
     set paid = true, paid_amount = 0, method = null,
         waived_reason = reason, waived_comment = c, waived_by = public.current_user_id(), waived_at = now()
   where session_id = s and player_id = p;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'service_waive', 'own_visits', s, null,
          jsonb_build_object('player_id', p, 'reason', reason, 'comment', c, 'amount', g.amount));
end $$;
revoke execute on function public.own_visit_waive(uuid, uuid, text, text) from public, anon;
grant execute on function public.own_visit_waive(uuid, uuid, text, text) to authenticated;

-- 5. Оплата и снятие закрытия
CREATE OR REPLACE FUNCTION public.extra_set_paid(s uuid, p uuid, is_paid boolean, mth text DEFAULT NULL::text, amt numeric DEFAULT NULL::numeric, d date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ses extra_sessions; b extra_bookings; orig service_payments; got numeric;
begin
  if not (is_admin() or has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s;
  select * into b from extra_bookings where session_id = s and player_id = p for update;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if not is_admin() and not is_location_admin(ses.place) then raise exception 'forbidden' using errcode = '42501'; end if;
  if is_paid then
    if amt is not null and amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    if b.paid then return; end if;
    perform service_method_ok(mth);
    got := coalesce(amt, ses.amount);
    -- 0351 (#723): ноль при ненулевой цене не оплата; закрыть без денег можно только extra_waive с основанием
    if got = 0 and ses.amount > 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    update extra_bookings set paid = true, paid_amount = got, method = trim(mth) where session_id = s and player_id = p;
    if got <> 0 then perform service_payment_add('extra', s, p, got, d, mth); end if;
  else
    if not b.paid then return; end if;
    -- 0351 (#723): снятие закрытия без оплаты: денег не было, сторно в журнал не пишется
    if b.waived_reason is not null then
      update extra_bookings set paid = false, paid_amount = null, method = null,
             waived_reason = null, waived_comment = null, waived_by = null, waived_at = null
       where session_id = s and player_id = p;
      insert into audit_log (actor_id, action, entity, entity_id, before, after)
      values (current_user_id(), 'service_waive_undo', 'extra_bookings', s,
              jsonb_build_object('player_id', p, 'reason', b.waived_reason, 'comment', b.waived_comment, 'by', b.waived_by, 'at', b.waived_at, 'amount', ses.amount), null);
      return;
    end if;
    orig := service_payment_original('extra', s, p);
    update extra_bookings set paid = false, paid_amount = null, method = null where session_id = s and player_id = p;
    if orig.id is not null then
      perform service_payment_add('extra', s, p, -orig.amount, d, orig.method, orig.id);
    end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.own_visit_set_paid(s uuid, p uuid, is_paid boolean, mth text DEFAULT NULL::text, amt numeric DEFAULT NULL::numeric, d date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare g own_visits; orig service_payments; got numeric;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if coalesce(is_paid, false) then
    if not (is_admin() or is_any_coach()) then raise exception 'forbidden' using errcode = '42501'; end if;
  else
    if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  select * into g from own_visits where session_id = s and player_id = p for update;
  if not found then raise exception 'visit not found' using errcode = 'P0002'; end if;
  if coalesce(is_paid, false) then
    if amt is not null and amt < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    if g.paid then return; end if;
    perform service_method_ok(mth);
    got := coalesce(amt, g.amount);
    -- 0351 (#723): ноль при ненулевой сумме визита не оплата; закрыть без денег можно только own_visit_waive с основанием
    if got = 0 and g.amount > 0 then raise exception 'bad amount' using errcode = '22023'; end if;
    update own_visits set paid = true, paid_amount = got, method = trim(mth) where session_id = s and player_id = p;
    if got <> 0 then perform service_payment_add('own_visit', s, p, got, d, mth); end if;
  else
    if not g.paid then return; end if;
    -- 0351 (#723): снятие закрытия без оплаты: денег не было, сторно в журнал не пишется
    if g.waived_reason is not null then
      update own_visits set paid = false, paid_amount = null, method = null,
             waived_reason = null, waived_comment = null, waived_by = null, waived_at = null
       where session_id = s and player_id = p;
      insert into audit_log (actor_id, action, entity, entity_id, before, after)
      values (current_user_id(), 'service_waive_undo', 'own_visits', s,
              jsonb_build_object('player_id', p, 'reason', g.waived_reason, 'comment', g.waived_comment, 'by', g.waived_by, 'at', g.waived_at, 'amount', g.amount), null);
      return;
    end if;
    orig := service_payment_original('own_visit', s, p);
    update own_visits set paid = false, paid_amount = null, method = null where session_id = s and player_id = p;
    if orig.id is not null then
      perform service_payment_add('own_visit', s, p, -orig.amount, d, orig.method, orig.id);
    end if;
  end if;
end $function$;

revoke execute on function public.extra_set_paid(uuid, uuid, boolean, text, numeric, date) from public, anon;
grant execute on function public.extra_set_paid(uuid, uuid, boolean, text, numeric, date) to authenticated;
revoke execute on function public.own_visit_set_paid(uuid, uuid, boolean, text, numeric, date) from public, anon;
grant execute on function public.own_visit_set_paid(uuid, uuid, boolean, text, numeric, date) to authenticated;

-- 6. Долги родителя и итог месяца «за визит»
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
         case when b.waived_reason is not null then 0 when b.paid then greatest(s.amount - coalesce(b.paid_amount, s.amount), 0) else s.amount end
  from extra_bookings b join extra_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  where s.starts_on <= today and s.cancelled_at is null
  union all
  select g.player_id, 'visit'::text, 'Доп. посещение: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end
  from session_guests g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
  where tbilisi_day(s.starts_at) <= today
  union all
  select g.player_id, 'own_visit'::text, 'Оплата за визит: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when g.waived_reason is not null then 0 when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end
  from own_visits g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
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

drop function if exists public.parent_dues_with_payment_status();
CREATE FUNCTION public.parent_dues_with_payment_status()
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
         case when b.waived_reason is not null then 0 when b.paid then greatest(s.amount - coalesce(b.paid_amount, s.amount), 0) else s.amount end,
         pm.confirmed, case when pm.n = 0 and b.paid then greatest(coalesce(b.paid_amount, s.amount), 0) else 0 end,
         case when b.waived_reason is not null then s.amount else 0 end
  from extra_bookings b join extra_sessions s on s.id = b.session_id join kids k on k.pid = b.player_id
  left join lateral (
    select count(*) n, greatest(coalesce(sum(x.amount), 0), 0) confirmed from service_payments x
     where x.kind = 'extra' and x.ref_id = b.session_id and x.player_id = b.player_id
       and x.op in ('payment', 'reversal', 'refund')
  ) pm on true
  where s.starts_on <= today and s.cancelled_at is null
  union all
  select g.player_id, 'visit'::text, 'Доп. посещение: ' || gr.name, tbilisi_day(s.starts_at), g.amount,
         case when g.paid then coalesce(g.paid_amount, g.amount) else 0 end,
         case when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end,
         pm.confirmed, case when pm.n = 0 and g.paid then greatest(coalesce(g.paid_amount, g.amount), 0) else 0 end, 0::numeric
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
         case when g.waived_reason is not null then 0 when g.paid then greatest(g.amount - coalesce(g.paid_amount, g.amount), 0) else g.amount end,
         pm.confirmed, case when pm.n = 0 and g.paid then greatest(coalesce(g.paid_amount, g.amount), 0) else 0 end,
         case when g.waived_reason is not null then g.amount else 0 end
  from own_visits g join sessions s on s.id = g.session_id join groups gr on gr.id = s.group_id join kids k on k.pid = g.player_id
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

CREATE OR REPLACE FUNCTION public.player_visit_month(p uuid, m date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare mm date := date_trunc('month', m)::date; pl players; res jsonb;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not (is_admin() or is_any_coach() or is_guardian_of(p) or is_self_player(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into pl from players where id = p;
  if not found then raise exception 'player not found' using errcode = 'P0002'; end if;
  select jsonb_build_object(
           'month', mm,
           'visits', count(*),
           'guest_visits', count(*) filter (where v.guest),
           'accrued', coalesce(sum(v.amount), 0),
           'paid', coalesce(sum(case when v.paid then coalesce(v.paid_amount, v.amount) else 0 end), 0),
           -- 0351 (#723): закрыто без оплаты (не деньги, в paid не входит)
           'waived', coalesce(sum(v.amount) filter (where v.waived), 0))
    into res
    from (
      select ov.amount, ov.paid, ov.paid_amount, false as guest, ov.waived_reason is not null as waived
        from own_visits ov join sessions s on s.id = ov.session_id
       where ov.player_id = p and date_trunc('month', tbilisi_day(s.starts_at))::date = mm
      union all
      select sg.amount, sg.paid, sg.paid_amount, true, false
        from session_guests sg join sessions s on s.id = sg.session_id
       where sg.player_id = p and player_per_visit_day(p, tbilisi_day(s.starts_at))
         and date_trunc('month', tbilisi_day(s.starts_at))::date = mm
    ) v;
  return res || jsonb_build_object('subscription_price', tariff_for(pl.club_id, pl.group_id, mm));
end $function$;

revoke execute on function public.parent_dues() from public, anon;
grant execute on function public.parent_dues() to authenticated;
revoke execute on function public.parent_dues_with_payment_status() from public, anon;
grant execute on function public.parent_dues_with_payment_status() to authenticated;
revoke execute on function public.player_visit_month(uuid, date) from public, anon;
grant execute on function public.player_visit_month(uuid, date) to authenticated;

-- 7. Отмены записи и табло записи
CREATE OR REPLACE FUNCTION public.booking_cancel(k text, s uuid, p uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare st timestamp; was_paid boolean; marked boolean; hrs numeric; now_local timestamp := now() at time zone 'Asia/Tbilisi'; c uuid; amt numeric; lbl text; nm text; lbl2 text;
begin
  if current_user_id() is null or not is_guardian_of(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  if k in ('individual', 'goalkeeper') then
    select ses.starts_at, ses.club_id, b.paid, b.attended is not null, case when b.paid then b.amount else 0 end, ses.topic
      into st, c, was_paid, marked, amt, lbl
      from individual_sessions ses join individual_bookings b on b.session_id = ses.id and b.player_id = p
     where ses.id = s and ses.goalkeepers = (k = 'goalkeeper') for update of b;
  elsif k = 'extra' then
    -- 0351 (#723): закрытая без оплаты запись не «оплачена»: в историю отмен со статусом cancelled и суммой 0
    select e.starts_on::timestamp + coalesce(e.starts_time, time '00:00'), e.club_id, b.paid and b.waived_reason is null, b.attended is not null, case when b.paid and b.waived_reason is null then coalesce(b.paid_amount, e.amount) else 0 end, e.place
      into st, c, was_paid, marked, amt, lbl
      from extra_sessions e join extra_bookings b on b.session_id = e.id and b.player_id = p where e.id = s for update of b;
  else
    raise exception 'bad kind' using errcode = '22023';
  end if;
  if st is null then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if marked then raise exception 'attendance marked' using errcode = '22023'; end if;
  if st <= now_local then raise exception 'session already started' using errcode = '22023'; end if;
  hrs := coalesce(nullif(regexp_replace(coalesce((select value from club_settings where club_id = c and key = 'booking.cancelHours'), ''), '[^0-9.]', '', 'g'), '')::numeric, 0);
  if hrs > 0 and st - now_local < make_interval(secs => (hrs * 3600)::double precision) then raise exception 'too late' using errcode = '22023'; end if;
  insert into booking_cancellations (club_id, kind, session_id, player_id, starts_at, label, amount, status, cancelled_by)
    values (c, k, s, p, st, lbl, coalesce(amt, 0), case when was_paid then 'awaiting' else 'cancelled' end, current_user_id());
  if k = 'extra' then delete from extra_bookings where session_id = s and player_id = p;
  else delete from individual_bookings where session_id = s and player_id = p; end if;
  -- админу: только после успешной отмены (при ошибке выше до этого места не доходим, а транзакция откатывается целиком)
  if booking_notify_enabled(c) then
    select full_name into nm from players where id = p;
    -- какое занятие отменили: вид, дата и время (для дополнительной без времени так и пишем, время не придумываем)
    lbl2 := booking_session_label(k, s)
            || case when k = 'extra' and exists (select 1 from extra_sessions e where e.id = s and e.starts_time is null) then ', время не задано' else '' end;
    perform enqueue_to_admins('booking', 'Отмена записи на занятие: ' || coalesce(nm, '—') || ', ' || lbl2 || '. Откройте приложение: Ещё → Индивидуальные.');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.extra_cancel_session(s uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ses extra_sessions; n int; lbl text; pls uuid[];
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from extra_sessions where id = s for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if ses.cancelled_at is not null then raise exception 'session cancelled' using errcode = '55000'; end if;
  -- блокируем записи сессии: параллельная extra_set_attended дождётся нас и увидит, что записи удалены
  perform 1 from extra_bookings where session_id = s for update;
  if exists (select 1 from extra_bookings where session_id = s and attended is true) then
    raise exception 'attendance marked' using errcode = '22023';
  end if;
  lbl := booking_session_label('extra', s);
  pls := array(select player_id from extra_bookings where session_id = s);
  update extra_sessions set cancelled_at = clock_timestamp(), cancelled_by = current_user_id(), cancel_reason = nullif(trim(p_reason), '') where id = s;
  insert into booking_cancellations (club_id, kind, session_id, player_id, starts_at, label, amount, status, cancelled_by)
    select ses.club_id, 'extra', s, b.player_id, ses.starts_on::timestamp + coalesce(ses.starts_time, time '00:00'), ses.place,
           -- 0351 (#723): закрытая без оплаты запись уходит со статусом cancelled и суммой 0
           case when b.paid and b.waived_reason is null then coalesce(b.paid_amount, ses.amount) else 0 end,
           case when b.paid and b.waived_reason is null then 'awaiting' else 'cancelled' end, current_user_id()
      from extra_bookings b where b.session_id = s;
  get diagnostics n = row_count;
  delete from extra_bookings where session_id = s;
  perform booking_family_notice(ses.club_id, null, 'booking_cancelled', null, pls, 'Тренировка отменена: ' || lbl || coalesce('. Причина: ' || nullif(trim(p_reason), ''), '') || '. Записан(ы): ', '. Оплата, если была, сохранена: администратор свяжется с вами.');
  perform extra_log(s, 'cancelled', jsonb_build_object('reason', nullif(trim(p_reason), ''), 'bookings', n));
end $function$;

CREATE OR REPLACE FUNCTION public.booking_board()
 RETURNS TABLE(kind text, session_id uuid, starts_at timestamp without time zone, ends_at timestamp without time zone, title text, place text, capacity integer, amount numeric, booked jsonb, mine jsonb, eligible jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare now_local timestamp := now() at time zone 'Asia/Tbilisi';
begin
  if current_user_id() is null or not (is_admin() or booking_is_parent()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select case when s.goalkeepers then 'goalkeeper' else 'individual' end, s.id, s.starts_at, s.ends_at,
    coalesce(s.topic, case when s.goalkeepers then 'Вратарская тренировка' else 'Индивидуальная тренировка' end), null::text,
    ind_session_cap(s.id), ind_price(s.club_id, s.starts_at::date),
    coalesce((select jsonb_agg(pl.full_name order by pl.full_name) from individual_bookings b join players pl on pl.id = b.player_id where b.session_id = s.id), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('player_id', b.player_id, 'name', pl.full_name, 'paid', b.paid, 'amount', b.amount) order by pl.full_name)
              from individual_bookings b join players pl on pl.id = b.player_id where b.session_id = s.id and is_guardian_of(b.player_id)), '[]'::jsonb),
    null::jsonb
  from individual_sessions s where s.starts_at >= now_local and s.starts_at < now_local + interval '60 days'
  union all
  select 'extra', e.id, e.starts_on::timestamp + coalesce(e.starts_time, time '00:00'),
    case when e.ends_time is not null then e.starts_on::timestamp + e.ends_time end, 'Дополнительная тренировка', e.place, extra_session_cap(e.id), e.amount,
    coalesce((select jsonb_agg(pl.full_name order by pl.full_name) from extra_bookings b join players pl on pl.id = b.player_id where b.session_id = e.id), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('player_id', b.player_id, 'name', pl.full_name, 'paid', b.paid, 'amount', coalesce(b.paid_amount, e.amount), 'waived', b.waived_reason is not null) order by pl.full_name)
              from extra_bookings b join players pl on pl.id = b.player_id where b.session_id = e.id and is_guardian_of(b.player_id)), '[]'::jsonb),
    case when not e.targeted then null::jsonb
         else coalesce((select jsonb_agg(g.player_id) from player_guardians g where g.user_id = current_user_id() and parent_access_ok(g.user_id, g.player_id) and extra_eligible(e.id, g.player_id)), '[]'::jsonb) end
  from extra_sessions e where e.cancelled_at is null and e.starts_on >= now_local::date and e.starts_on < now_local::date + 60
    and (is_admin() or not e.targeted
         or exists (select 1 from extra_bookings b where b.session_id = e.id and is_guardian_of(b.player_id))
         or exists (select 1 from player_guardians g where g.user_id = current_user_id() and parent_access_ok(g.user_id, g.player_id) and extra_eligible(e.id, g.player_id)))
  order by 3, 1;
end $function$;

revoke execute on function public.booking_cancel(text, uuid, uuid) from public, anon;
grant execute on function public.booking_cancel(text, uuid, uuid) to authenticated;
revoke execute on function public.extra_cancel_session(uuid, text) from public, anon;
grant execute on function public.extra_cancel_session(uuid, text) to authenticated;
revoke execute on function public.booking_board() from public, anon;
grant execute on function public.booking_board() to authenticated;

commit;
