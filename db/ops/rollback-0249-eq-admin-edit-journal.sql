-- Откат 0249: вернуть прежние тела eq_edit_order, eq_edit_line, eq_add_line, eq_delete_line (из 0208, search_path = public) и убрать внутренние функции журнала.
-- События edit, уже записанные в equipment_order_events, остаются (журнал только для добавления); заказы, строки и события не затрагиваются.
-- Права функций не меняются (create or replace сохраняет ACL): execute остаётся только у authenticated.
begin;
create or replace function public.eq_edit_order(o uuid, insc text, num text, inst boolean, loc text, new_total numeric) returns void
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  perform eq_assert_admin();
  pid := eq_lock_player_of_order(o);
  perform 1 from equipment_orders where id = o for update;
  if new_total is null or new_total < 0 then raise exception 'bad amount' using errcode = '22023'; end if;
  if pid is not null then perform eq_bundle_assert_ready(); end if;
  update equipment_orders set inscription = nullif(trim(insc), ''), number = nullif(trim(num), ''), installment = coalesce(inst, false),
    location = nullif(trim(loc), ''), total = new_total where id = o;
  if coalesce(inst, false) then perform eq_forfeit_mark(o, 'installment'); end if;
  perform eq_bundle_auto(pid, 'edit');
end $$;
create or replace function public.eq_edit_line(l uuid, sz text, qty int) returns void
language plpgsql security definer set search_path = public as $$
declare ln equipment_order_lines; eo equipment_orders; delta numeric; pid uuid; oid uuid;
begin
  perform eq_assert_admin();
  select order_id into oid from equipment_order_lines where id = l;
  if oid is null then raise exception 'line not found' using errcode = 'P0002'; end if;
  pid := eq_lock_player_of_order(oid);
  select * into eo from equipment_orders where id = oid for update;
  select * into ln from equipment_order_lines where id = l;
  if not found then raise exception 'line not found' using errcode = 'P0002'; end if;
  if qty is null or qty < 1 or qty > 10 then raise exception 'bad quantity' using errcode = '22023'; end if;
  if pid is not null then perform eq_bundle_assert_ready(); end if;
  delta := 0;
  if qty <> ln.quantity then
    if exists (select 1 from equipment_issues where order_id = ln.order_id and kit = ln.kit) then raise exception 'item issued' using errcode = '22023'; end if;
    delta := ln.unit_price * (qty - ln.quantity);
  end if;
  update equipment_order_lines set size = nullif(trim(sz), ''), quantity = qty where id = l;
  if delta <> 0 then update equipment_orders set total = total + delta where id = eo.id; end if;
  perform eq_bundle_auto(pid, 'edit');
end $$;
create or replace function public.eq_add_line(o uuid, k text, sz text, qty int default 1) returns uuid
language plpgsql security definer set search_path = public as $$
declare eo equipment_orders; pr numeric; lid uuid; pid uuid;
begin
  perform eq_assert_admin();
  pid := eq_lock_player_of_order(o);
  select * into eo from equipment_orders where id = o for update;
  if qty is null or qty < 1 or qty > 10 then raise exception 'bad quantity' using errcode = '22023'; end if;
  if exists (select 1 from equipment_issues where order_id = o and kit = k) then raise exception 'item issued' using errcode = '22023'; end if;
  pr := eq_price(eo.club_id, k, current_date);
  if pr is null then raise exception 'kit not in catalog' using errcode = '22023'; end if;
  if pid is not null then perform eq_bundle_assert_ready(); end if;
  insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values (o, k, nullif(trim(sz), ''), qty, pr) returning id into lid;
  update equipment_orders set total = total + pr * qty where id = o;
  perform eq_bundle_auto(pid, 'edit');
  return lid;
end $$;
create or replace function public.eq_delete_line(l uuid) returns void
language plpgsql security definer set search_path = public as $$
declare ln equipment_order_lines; eo equipment_orders; amt numeric; pid uuid; oid uuid;
begin
  perform eq_assert_admin();
  select order_id into oid from equipment_order_lines where id = l;
  if oid is null then raise exception 'line not found' using errcode = 'P0002'; end if;
  pid := eq_lock_player_of_order(oid);
  select * into eo from equipment_orders where id = oid for update;
  select * into ln from equipment_order_lines where id = l;
  if not found then raise exception 'line not found' using errcode = 'P0002'; end if;
  if exists (select 1 from equipment_issues where order_id = ln.order_id and kit = ln.kit) then raise exception 'item issued' using errcode = '22023'; end if;
  if (select count(*) from equipment_order_lines where order_id = ln.order_id) <= 1 then raise exception 'last line' using errcode = '22023'; end if;
  if pid is not null then perform eq_bundle_assert_ready(); end if;
  amt := ln.unit_price * ln.quantity;
  delete from equipment_order_lines where id = l;
  update equipment_orders set total = total - amt where id = eo.id;
  perform eq_bundle_auto(pid, 'edit');
end $$;
drop function if exists public.eq_admin_edit_log(uuid, text, jsonb);
drop function if exists public.eq_edit_snapshot(uuid);
commit;
