-- 0376 #1236 этап 3г: функции экипировки сверяют клуб заказа или игрока (docs/CLUB_ISOLATION_EQUIPMENT_ACCEPTANCE.md, Э1–Э7).
-- Тела взяты из текущих определений (pg_get_functiondef на базе со всеми миграциями до 0368) и дополнены только
-- проверкой клуба (строка «0376:») и записью цены в каталог клуба администратора (eq_catalog_save).
-- Откат: db/ops/rollback-0376-club-isolation-equipment.sql.

-- Э1. Строка чужого клуба: 42501. Клуб неизвестен (строки нет) — без ответа здесь (функции отвечают своим «not found»).
-- Общий помощник для следующих пакетов изоляции.
create or replace function public.assert_my_club(c uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if c is not null and c is distinct from public.my_club() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;
revoke all on function public.assert_my_club(uuid) from public, anon;
grant execute on function public.assert_my_club(uuid) to authenticated, service_role;

-- Э2–Э5.
CREATE OR REPLACE FUNCTION public.eq_edit_order(o uuid, insc text, num text, inst boolean, loc text, new_total numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare pid uuid; b jsonb;
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  perform public.eq_assert_admin();
  pid := public.eq_lock_player_of_order(o);
  perform 1 from public.equipment_orders where id = o for update;
  if new_total is null or new_total < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if pid is not null then perform public.eq_bundle_assert_ready(); end if;
  b := public.eq_edit_snapshot(o);
  update public.equipment_orders set inscription = nullif(trim(insc), ''), number = nullif(trim(num), ''), installment = coalesce(inst, false),
    location = nullif(trim(loc), ''), total = new_total where id = o;
  if coalesce(inst, false) then perform public.eq_forfeit_mark(o, 'installment'); end if;
  perform public.eq_bundle_auto(pid, 'edit');
  perform public.eq_admin_edit_log(o, 'edit_order', b);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_set_issued(o uuid, k text, on_ boolean, who text DEFAULT NULL::text, d date DEFAULT CURRENT_DATE)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare eo equipment_orders; issuer text;
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  if not (is_admin() or has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into eo from equipment_orders where id = o;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if not is_admin() then
    if not is_location_admin(eo.location) then raise exception 'forbidden' using errcode = '42501'; end if;
    if not on_ then raise exception 'forbidden' using errcode = '42501'; end if;
    -- уже выдано: отметку локальный админ не перезаписывает
    if exists (select 1 from equipment_issues where order_id = o and kit = k) then return; end if;
  end if;
  if not exists (select 1 from equipment_order_lines where order_id = o and kit = k) then raise exception 'item not in order' using errcode = 'P0002'; end if;
  if on_ then
    -- кто выдал: введённое имя, иначе имя пользователя из профиля
    issuer := coalesce(nullif(trim(who), ''), (select u.display_name from users u where u.id = current_user_id()));
    insert into equipment_issues (order_id, kit, issued_on, issued_by) values (o, k, coalesce(d, current_date), issuer)
    on conflict (order_id, kit) do update set issued_on = excluded.issued_on, issued_by = excluded.issued_by;
  else
    delete from equipment_issues where order_id = o and kit = k;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.eq_delete_order(o uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid;
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  pid := eq_lock_player_of_order(o);
  -- Порядок блокировок «игрок, затем заказ». Заказ блокируем до проверок: параллельная оплата (eq_add_payment) держит блокировку заказа,
  -- и после её завершения проверки ниже видят уже оплаченный заказ, а не устаревшее состояние.
  perform 1 from equipment_orders where id = o for update;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if exists (select 1 from equipment_orders where id = o and source = 'parent') then raise exception 'parent order' using errcode = '22023'; end if;
  if exists (select 1 from equipment_order_events where order_id = o) then raise exception 'order has events' using errcode = '22023'; end if;
  -- Любая запись журнала по заказу (оплата, сторно, возврат) запрещает удаление, даже если paid снова 0: журнал append-only, связь с заказом терять нельзя; такой заказ отменяют.
  if exists (select 1 from equipment_orders where id = o and paid > 0) or exists (select 1 from service_payments where kind = 'equipment' and ref_id = o) then raise exception 'order has payments' using errcode = '22023'; end if;
  if exists (select 1 from equipment_issues where order_id = o) then raise exception 'order has issues' using errcode = '22023'; end if;
  if pid is not null then perform eq_bundle_assert_ready(); end if;
  delete from equipment_orders where id = o;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  perform eq_bundle_auto(pid, 'edit');
end $function$;

CREATE OR REPLACE FUNCTION public.eq_set_order_status(o uuid, st text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  eo equipment_orders;
  steps text[] := array['new', 'accepted', 'sewing', 'ready', 'issued'];
  cur int;
  nxt int;
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  select * into eo from equipment_orders where id = o for update;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if not (is_admin() or is_location_admin(eo.location)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if eo.status = 'cancelled' then raise exception 'order cancelled' using errcode = '22023'; end if;
  cur := array_position(steps, eo.status);
  nxt := array_position(steps, st);
  if nxt is null then raise exception 'bad status' using errcode = '22023'; end if;
  if abs(nxt - cur) <> 1 or st = 'new' then raise exception 'bad transition' using errcode = '22023'; end if;
  if nxt < cur and not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if st = 'issued' and not eq_all_kits_issued(o) then raise exception 'not all issued' using errcode = '22023'; end if;
  update equipment_orders set status = st where id = o;
  insert into equipment_order_status_history (order_id, status, changed_by, changed_by_name)
  values (o, st, current_user_id(), (select display_name from users where id = current_user_id()));
end $function$;

CREATE OR REPLACE FUNCTION public.eq_edit_line(l uuid, sz text, qty integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ln public.equipment_order_lines; eo public.equipment_orders; delta numeric; pid uuid; oid uuid; b jsonb;
begin
  perform public.assert_my_club(public.club_of_order((select order_id from public.equipment_order_lines where id = l)));  -- 0376: строка своего клуба
  perform public.eq_assert_admin();
  select order_id into oid from public.equipment_order_lines where id = l;
  if oid is null then raise exception 'line not found' using errcode = 'P0002'; end if;
  pid := public.eq_lock_player_of_order(oid);
  select * into eo from public.equipment_orders where id = oid for update;
  select * into ln from public.equipment_order_lines where id = l;
  if not found then raise exception 'line not found' using errcode = 'P0002'; end if;
  if qty is null or qty < 1 or qty > 10 then raise exception 'bad quantity' using errcode = '22023'; end if;
  if pid is not null then perform public.eq_bundle_assert_ready(); end if;
  delta := 0;
  if qty <> ln.quantity then
    if exists (select 1 from public.equipment_issues where order_id = ln.order_id and kit = ln.kit) then raise exception 'item issued' using errcode = '22023'; end if;
    delta := ln.unit_price * (qty - ln.quantity);
  end if;
  b := public.eq_edit_snapshot(eo.id);
  update public.equipment_order_lines set size = nullif(trim(sz), ''), quantity = qty where id = l;
  if delta <> 0 then update public.equipment_orders set total = total + delta where id = eo.id; end if;
  perform public.eq_bundle_auto(pid, 'edit');
  perform public.eq_admin_edit_log(eo.id, 'edit_line', b);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_delete_line(l uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ln public.equipment_order_lines; eo public.equipment_orders; amt numeric; pid uuid; oid uuid; b jsonb;
begin
  perform public.assert_my_club(public.club_of_order((select order_id from public.equipment_order_lines where id = l)));  -- 0376: строка своего клуба
  perform public.eq_assert_admin();
  select order_id into oid from public.equipment_order_lines where id = l;
  if oid is null then raise exception 'line not found' using errcode = 'P0002'; end if;
  pid := public.eq_lock_player_of_order(oid);
  select * into eo from public.equipment_orders where id = oid for update;
  select * into ln from public.equipment_order_lines where id = l;
  if not found then raise exception 'line not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.equipment_issues where order_id = ln.order_id and kit = ln.kit) then raise exception 'item issued' using errcode = '22023'; end if;
  if (select count(*) from public.equipment_order_lines where order_id = ln.order_id) <= 1 then raise exception 'last line' using errcode = '22023'; end if;
  if pid is not null then perform public.eq_bundle_assert_ready(); end if;
  amt := ln.unit_price * ln.quantity;
  b := public.eq_edit_snapshot(eo.id);
  delete from public.equipment_order_lines where id = l;
  update public.equipment_orders set total = total - amt where id = eo.id;
  perform public.eq_bundle_auto(pid, 'edit');
  perform public.eq_admin_edit_log(eo.id, 'delete_line', b);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_set_order_date(o uuid, d date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid;
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  if d is null or d > current_date then raise exception 'bad date' using errcode = '22023'; end if;
  pid := eq_lock_player_of_order(o);
  perform 1 from equipment_orders where id = o for update;
  if pid is not null then perform eq_bundle_assert_ready(); end if;
  update equipment_orders set ordered_on = d where id = o;
  perform eq_bundle_auto(pid, 'edit');
end $function$;

CREATE OR REPLACE FUNCTION public.eq_cancel_order(o uuid, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  eo equipment_orders; pid uuid;
  uid uuid := current_user_id();
  who text := (select display_name from users where id = current_user_id());
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  pid := eq_lock_player_of_order(o);
  select * into eo from equipment_orders where id = o for update;
  if eo.status = 'cancelled' then raise exception 'already cancelled' using errcode = '22023'; end if;
  if nullif(trim(reason), '') is null then raise exception 'reason required' using errcode = '22023'; end if;
  if pid is not null then perform eq_bundle_assert_ready(); end if;
  perform set_config('eq.op', 'cancel', true);
  update equipment_orders
     set status = 'cancelled', status_before_cancel = eo.status, cancelled_at = now(), cancelled_by = uid, cancel_reason = trim(reason)
   where id = o;
  perform set_config('eq.op', '', true);
  insert into equipment_order_status_history (order_id, status, changed_by, changed_by_name) values (o, 'cancelled', uid, who);
  insert into equipment_order_events (order_id, event, reason, data, created_by, created_by_name)
  values (o, 'cancel', trim(reason),
          jsonb_build_object('from_status', eo.status, 'to_status', 'cancelled', 'paid', eo.paid, 'total', eo.total), uid, who);
  perform eq_bundle_auto(pid, 'cancel');
end $function$;

CREATE OR REPLACE FUNCTION public.eq_add_payment(o uuid, amt numeric, d date DEFAULT NULL::date, mth text DEFAULT NULL::text, req uuid DEFAULT NULL::uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare eo equipment_orders; ex service_payments; uid uuid := current_user_id();
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  if not (is_admin() or has_location_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform eq_lock_player_of_order(o);  -- порядок блокировок «игрок, затем заказ», как у остальных операций над заказом (0208)
  select * into eo from equipment_orders where id = o for update;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if not is_admin() and not is_location_admin(eo.location) then raise exception 'forbidden' using errcode = '42501'; end if;
  if amt is null or amt = 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if amt < 0 then raise exception 'use reversal or refund' using errcode = '22023'; end if;
  if req is not null then
    select * into ex from service_payments where recorded_by = uid and request_id = req;
    if found then
      if ex.kind = 'equipment' and ex.ref_id = o and ex.amount = amt and ex.op = 'payment' then return eo.paid; end if;
      raise exception 'request id reused' using errcode = '22023';
    end if;
  end if;
  if eo.status = 'cancelled' then raise exception 'order cancelled' using errcode = '22023'; end if;
  if d is not null and d > tbilisi_day(now()) then raise exception 'bad date' using errcode = '22023'; end if;
  perform service_method_ok(mth);
  if eo.paid + amt > eo.total then raise exception 'paid above total' using errcode = '22023'; end if;
  insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, op, request_id)
  values ('equipment', o, eo.player_id, amt, coalesce(d, tbilisi_day(now())), trim(mth), 'payment', req);
  return (select paid from equipment_orders where id = o);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_reverse_payment(pid uuid, note text, req uuid DEFAULT NULL::uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare orig service_payments; eo equipment_orders; ex service_payments; uid uuid := current_user_id();
begin
  perform public.assert_my_club(public.club_of_order((select ref_id from public.service_payments where id = pid and kind = 'equipment')));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  select * into orig from service_payments where id = pid;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  if orig.kind <> 'equipment' or orig.op <> 'payment' then raise exception 'not a payment' using errcode = '22023'; end if;
  perform eq_lock_player_of_order(orig.ref_id);
  select * into eo from equipment_orders where id = orig.ref_id for update;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if req is not null then
    select * into ex from service_payments where recorded_by = uid and request_id = req;
    if found then
      if ex.cancels = pid then return eo.paid; end if;
      raise exception 'request id reused' using errcode = '22023';
    end if;
  end if;
  if nullif(trim(note), '') is null then raise exception 'note required' using errcode = '22023'; end if;
  if exists (select 1 from service_payments where cancels = pid) then raise exception 'already reversed' using errcode = '22023'; end if;
  if eo.paid - orig.amount < 0 then raise exception 'paid below zero' using errcode = '22023'; end if;
  insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, cancels, op, note, request_id)
  values ('equipment', orig.ref_id, orig.player_id, -orig.amount, tbilisi_day(now()), orig.method, pid, 'reversal', trim(note), req);
  return (select paid from equipment_orders where id = orig.ref_id);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_refund(o uuid, amt numeric, d date DEFAULT NULL::date, mth text DEFAULT NULL::text, note text DEFAULT NULL::text, req uuid DEFAULT NULL::uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare eo equipment_orders; ex service_payments; uid uuid := current_user_id();
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  perform eq_lock_player_of_order(o);
  select * into eo from equipment_orders where id = o for update;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if amt is null or amt <= 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if req is not null then
    select * into ex from service_payments where recorded_by = uid and request_id = req;
    if found then
      if ex.kind = 'equipment' and ex.ref_id = o and ex.amount = -amt and ex.op = 'refund' then return eo.paid; end if;
      raise exception 'request id reused' using errcode = '22023';
    end if;
  end if;
  if nullif(trim(note), '') is null then raise exception 'note required' using errcode = '22023'; end if;
  if d is not null and d > tbilisi_day(now()) then raise exception 'bad date' using errcode = '22023'; end if;
  perform service_method_ok(mth);
  if amt > eo.paid then raise exception 'refund above paid' using errcode = '22023'; end if;
  insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, op, note, request_id)
  values ('equipment', o, eo.player_id, -amt, coalesce(d, tbilisi_day(now())), trim(mth), 'refund', trim(note), req);
  return (select paid from equipment_orders where id = o);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_bundle_preview(p uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.assert_my_club(public.club_of_player(p));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  perform eq_bundle_assert_ready();
  return eq_bundle_run(p, 'manual', false, 'manual');
end $function$;

CREATE OR REPLACE FUNCTION public.eq_forfeit_reset(o uuid, reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  eo equipment_orders; uid uuid := current_user_id();
  who text := (select display_name from users where id = current_user_id());
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  if nullif(trim(reason), '') is null then raise exception 'reason required' using errcode = '22023'; end if;
  select * into eo from equipment_orders where id = o for update;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if not eo.discount_forfeited then raise exception 'not forfeited' using errcode = '22023'; end if;
  perform set_config('eq.op', 'forfeit', true);
  update equipment_orders set discount_forfeited = false where id = o;
  perform set_config('eq.op', '', true);
  insert into equipment_order_events (order_id, event, reason, data, created_by, created_by_name)
  values (o, 'forfeit_reset', trim(reason), jsonb_build_object('paid', eo.paid, 'total', eo.total), uid, who);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_bundle_recalc(p uuid, mode text, expect text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pv jsonb;
begin
  perform public.assert_my_club(public.club_of_player(p));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  if mode is distinct from 'manual' then raise exception 'bad mode' using errcode = '22023'; end if;
  perform eq_bundle_assert_ready();
  if expect is null then
    pv := eq_bundle_run(p, 'manual', false, 'manual');
    raise exception 'confirm required' using errcode = '22023', detail = pv::text;
  end if;
  return eq_bundle_run(p, 'manual', true, 'manual', null::uuid, expect);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_restore_preview(o uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid; st text;
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  select player_id, status into pid, st from equipment_orders where id = o;
  if not found then raise exception 'order not found' using errcode = 'P0002'; end if;
  if st <> 'cancelled' then raise exception 'not cancelled' using errcode = '22023'; end if;
  perform eq_bundle_assert_ready();
  if pid is null then return jsonb_build_object('state', 'none', 'reason', 'not_complete', 'changed', false, 'orders', '[]'::jsonb, 'overpaid', 0, 'fingerprint', 'none'); end if;
  return eq_bundle_run(pid, 'manual', false, 'restore', o);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_restore_order(o uuid, note text, expect text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  eo equipment_orders; pid uuid; pv jsonb;
  uid uuid := current_user_id();
  who text := (select display_name from users where id = current_user_id());
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  if expect is null then
    pv := eq_restore_preview(o);
    raise exception 'confirm required' using errcode = '22023', detail = pv::text;
  end if;
  pid := eq_lock_player_of_order(o);
  select * into eo from equipment_orders where id = o for update;
  if eo.status <> 'cancelled' then raise exception 'not cancelled' using errcode = '22023'; end if;
  if pid is not null then
    perform eq_bundle_assert_ready();
    -- подтверждение привязано к показанному предпросмотру: под теми же блокировками считаем отпечаток заново
    if expect is distinct from (eq_bundle_run(pid, 'manual', false, 'restore', o, null::text))->>'fingerprint' then
      raise exception 'preview changed' using errcode = '40001';
    end if;
  elsif expect is distinct from 'none' then
    raise exception 'preview changed' using errcode = '40001';
  end if;
  perform set_config('eq.op', 'restore', true);
  update equipment_orders
     set status = eo.status_before_cancel, status_before_cancel = null, cancelled_at = null, cancelled_by = null, cancel_reason = null,
         restored_at = now(), restored_by = uid
   where id = o;
  perform set_config('eq.op', '', true);
  insert into equipment_order_status_history (order_id, status, changed_by, changed_by_name) values (o, eo.status_before_cancel, uid, who);
  insert into equipment_order_events (order_id, event, reason, data, created_by, created_by_name)
  values (o, 'restore', nullif(trim(note), ''),
          jsonb_build_object('from_status', 'cancelled', 'to_status', eo.status_before_cancel, 'paid', eo.paid, 'total', eo.total,
                             'cancelled_at', eo.cancelled_at, 'cancel_reason', eo.cancel_reason), uid, who);
  perform eq_bundle_auto(pid, 'restore');
end $function$;

CREATE OR REPLACE FUNCTION public.eq_add_line(o uuid, k text, sz text, qty integer DEFAULT 1)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare eo public.equipment_orders; pr numeric; lid uuid; pid uuid; b jsonb;
begin
  perform public.assert_my_club(public.club_of_order(o));  -- 0376: строка своего клуба
  perform public.eq_assert_admin();
  pid := public.eq_lock_player_of_order(o);
  select * into eo from public.equipment_orders where id = o for update;
  if qty is null or qty < 1 or qty > 10 then raise exception 'bad quantity' using errcode = '22023'; end if;
  if exists (select 1 from public.equipment_issues where order_id = o and kit = k) then raise exception 'item issued' using errcode = '22023'; end if;
  pr := public.eq_price(eo.club_id, k, current_date);
  if pr is null then raise exception 'kit not in catalog' using errcode = '22023'; end if;
  if pid is not null then perform public.eq_bundle_assert_ready(); end if;
  b := public.eq_edit_snapshot(o);
  insert into public.equipment_order_lines (order_id, kit, size, quantity, unit_price) values (o, k, nullif(trim(sz), ''), qty, pr) returning id into lid;
  update public.equipment_orders set total = total + pr * qty where id = o;
  perform public.eq_bundle_auto(pid, 'edit');
  perform public.eq_admin_edit_log(o, 'add_line', b);
  return lid;
end $function$;

CREATE OR REPLACE FUNCTION public.eq_create_order(p uuid, lines jsonb, insc text, num text, inst boolean, loc text, custom_total numeric DEFAULT NULL::numeric, req uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c uuid; oid uuid; l jsonb; pr numeric; tot numeric := 0; q int;
  uid uuid := current_user_id();
  norm jsonb := '[]'::jsonb;
  ex equipment_orders;
begin
  perform public.assert_my_club(public.club_of_player(p));  -- 0376: строка своего клуба
  perform eq_assert_admin();
  select club_id into c from players where id = p for update;
  if c is null then raise exception 'player not found' using errcode = 'P0002'; end if;
  if jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) = 0 then raise exception 'no items' using errcode = '22023'; end if;
  if custom_total is not null and custom_total < 0 then raise exception 'bad amount' using errcode = '22023'; end if;

  -- Состав приводится к виду [название, размер, количество]; ошибка формы отклоняет запрос до любой записи.
  for l in select * from jsonb_array_elements(lines) loop
    if jsonb_typeof(l) <> 'object' then raise exception 'bad line' using errcode = '22023'; end if;
    if l->'quantity' is null or jsonb_typeof(l->'quantity') = 'null' then
      q := 1;
    elsif jsonb_typeof(l->'quantity') = 'number' and (l->>'quantity') ~ '^[0-9]{1,3}$' then
      q := (l->>'quantity')::int;
    else
      raise exception 'bad quantity' using errcode = '22023';
    end if;
    if q < 1 or q > 10 then raise exception 'bad quantity' using errcode = '22023'; end if;
    norm := norm || jsonb_build_array(jsonb_build_array(l->>'kit', coalesce(l->>'size', ''), q));
  end loop;

  if req is not null then
    -- Один и тот же ключ одного автора обрабатывается по очереди: второй вызов ждёт первого и видит его заказ (без пересчёта, Б6).
    perform pg_advisory_xact_lock(hashtextextended('eq_create_order:' || uid::text || ':' || req::text, 0));
    select * into ex from equipment_orders where created_by = uid and request_id = req;
    if found then
      if ex.player_id is distinct from p
         or (select coalesce(jsonb_agg(x order by x), '[]'::jsonb)
               from (select jsonb_build_array(kit, coalesce(size, ''), quantity) as x from equipment_order_lines where order_id = ex.id) s)
            is distinct from (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from jsonb_array_elements(norm) as x) then
        raise exception 'request id reused' using errcode = '22023';
      end if;
      return ex.id;
    end if;
  end if;
  perform eq_bundle_assert_ready();

  insert into equipment_orders (club_id, player_id, ordered_on, inscription, number, installment, total, paid, location, request_id, discount_forfeited)
  values (c, p, current_date, nullif(trim(insc), ''), nullif(trim(num), ''), coalesce(inst, false), 0, 0, nullif(trim(loc), ''), req, coalesce(inst, false)) returning id into oid;
  for l in select * from jsonb_array_elements(norm) loop
    pr := eq_price(c, l->>0, current_date);
    if pr is null then raise exception 'kit not in catalog' using errcode = '22023'; end if;
    q := (l->>2)::int;
    insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values (oid, l->>0, nullif(l->>1, ''), q, pr);
    tot := tot + pr * q;
  end loop;
  update equipment_orders set total = coalesce(custom_total, tot) where id = oid;
  perform eq_bundle_auto(p, 'create');
  return oid;
end $function$;

CREATE OR REPLACE FUNCTION public.eq_catalog_save(k text, pr numeric, d date DEFAULT CURRENT_DATE)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid;
begin
  perform eq_assert_admin();
  if nullif(trim(k), '') is null or pr is null or pr < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  c := public.my_club();  -- 0376: цена в каталоге клуба администратора, не первого клуба базы
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into equipment_catalog (club_id, kit, price, valid_from) values (c, trim(k), pr, coalesce(d, current_date))
  on conflict (club_id, kit, valid_from) do update set price = excluded.price;
end $function$;
