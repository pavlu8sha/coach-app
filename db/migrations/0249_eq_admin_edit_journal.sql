-- 0249 (#652): журнал правок админа заказа экипировки (AC-10, часть «админ»). Условия: docs/acceptance/eq-652-stage6-admin-edit-journal-2026-12-04.md.
-- Функции eq_edit_order, eq_edit_line, eq_add_line, eq_delete_line (тела 0208) пересозданы: логика, проверки, коды ошибок, права и результат прежние;
-- новое: при изменении заказа одно событие 'edit' в equipment_order_events в той же транзакции:
--   data = {source: 'admin', op: 'edit_order' | 'edit_line' | 'add_line' | 'delete_line',
--           before: {lines, inscription, number, installment, location, total}, after: {...}},
-- автор и имя автора; «после» берётся после автопересчёта комплекта (eq_bundle_auto). Если снимок заказа не изменился, событие не пишется.
-- Значение 'edit' допустимо в ограничении событий с 0245. События родителя (source = 'parent', 0245) не меняются.
-- Новый стандарт укрепления: SECURITY DEFINER, search_path = '' (пусто), все объекты public.*; execute только authenticated.
-- Внутренние функции eq_edit_snapshot и eq_admin_edit_log: у клиентов нет права. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
-- Требует 0245 (eq_parent_lines_snapshot).

-- Снимок заказа для журнала: строки, надпись, номер, рассрочка, локация, итог.
create or replace function public.eq_edit_snapshot(o uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('lines', public.eq_parent_lines_snapshot(o), 'inscription', e.inscription, 'number', e.number,
                            'installment', e.installment, 'location', e.location, 'total', e.total)
    from public.equipment_orders e where e.id = o
$$;
revoke execute on function public.eq_edit_snapshot(uuid) from public, anon, authenticated, service_role;

-- Записать событие edit, если снимок «после» отличается от «до».
create or replace function public.eq_admin_edit_log(o uuid, op text, before_s jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare after_s jsonb := public.eq_edit_snapshot(o);
begin
  if after_s is distinct from before_s then
    insert into public.equipment_order_events (order_id, event, reason, data, created_by, created_by_name)
    values (o, 'edit', null, jsonb_build_object('source', 'admin', 'op', op, 'before', before_s, 'after', after_s),
            public.current_user_id(), (select display_name from public.users where id = public.current_user_id()));
  end if;
end $$;
revoke execute on function public.eq_admin_edit_log(uuid, text, jsonb) from public, anon, authenticated, service_role;

-- Правка заказа (тело 0208): рассрочка ставит отказ, затем автопересчёт; затем журнал.
create or replace function public.eq_edit_order(o uuid, insc text, num text, inst boolean, loc text, new_total numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare pid uuid; b jsonb;
begin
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
end $$;
revoke execute on function public.eq_edit_order(uuid, text, text, boolean, text, numeric) from public, anon, authenticated, service_role;
grant execute on function public.eq_edit_order(uuid, text, text, boolean, text, numeric) to authenticated;

-- Строки (тела 0208): ребёнок, потом заказ, в конце автопересчёт; затем журнал.
create or replace function public.eq_edit_line(l uuid, sz text, qty int) returns void
language plpgsql security definer set search_path = '' as $$
declare ln public.equipment_order_lines; eo public.equipment_orders; delta numeric; pid uuid; oid uuid; b jsonb;
begin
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
end $$;
revoke execute on function public.eq_edit_line(uuid, text, int) from public, anon, authenticated, service_role;
grant execute on function public.eq_edit_line(uuid, text, int) to authenticated;

create or replace function public.eq_add_line(o uuid, k text, sz text, qty int default 1) returns uuid
language plpgsql security definer set search_path = '' as $$
declare eo public.equipment_orders; pr numeric; lid uuid; pid uuid; b jsonb;
begin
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
end $$;
revoke execute on function public.eq_add_line(uuid, text, text, int) from public, anon, authenticated, service_role;
grant execute on function public.eq_add_line(uuid, text, text, int) to authenticated;

create or replace function public.eq_delete_line(l uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare ln public.equipment_order_lines; eo public.equipment_orders; amt numeric; pid uuid; oid uuid; b jsonb;
begin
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
end $$;
revoke execute on function public.eq_delete_line(uuid) from public, anon, authenticated, service_role;
grant execute on function public.eq_delete_line(uuid) to authenticated;
