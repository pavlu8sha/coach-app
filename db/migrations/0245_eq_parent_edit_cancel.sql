-- 0245 (#652): правка и отмена заказа экипировки родителем на сервере. Условия: docs/acceptance/eq-652-stage5-parent-edit-cancel-2026-12-04.md.
-- Новые функции:
--  * eq_parent_edit_order(o, lines, insc, num): полная замена состава и надписи/номера заказа родителя в статусе «Новый» без оплат;
--  * eq_parent_cancel_order(o, reason): отмена такого заказа родителем (заказ, строки и история остаются).
-- Журнал: событие 'edit' в equipment_order_events (ограничение расширено значением edit; журнал по-прежнему только для добавления
-- и недоступен родителю напрямую), событие 'cancel' с source = parent.
-- Обе функции требуют включённого 'equipment.parent_order'. Админские функции и права существующих таблиц не меняются.
-- Функции SECURITY DEFINER: search_path = '' (пусто), все объекты квалифицированы как public.*. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.

-- Полный актуальный набор событий: 0185/0205 (cancel, restore, recalc, forfeit, forfeit_reset), 0241 (sewing_mark, sewing_unmark) и новое edit.
alter table public.equipment_order_events drop constraint if exists equipment_order_events_event_check;
alter table public.equipment_order_events add constraint equipment_order_events_event_check
  check (event in ('cancel', 'restore', 'recalc', 'forfeit', 'forfeit_reset', 'sewing_mark', 'sewing_unmark', 'edit'));

-- Снимок состава заказа для журнала: [{kit, size, quantity, unit_price}] по порядку (позиция, размер, количество).
create or replace function public.eq_parent_lines_snapshot(o uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kit', kit, 'size', coalesce(size, ''), 'quantity', quantity, 'unit_price', unit_price)
                            order by kit, coalesce(size, ''), quantity, unit_price), '[]'::jsonb)
    from public.equipment_order_lines where order_id = o
$$;
revoke execute on function public.eq_parent_lines_snapshot(uuid) from public, anon, authenticated, service_role;

-- Общая проверка: вход, ребёнок блокируется первым, доступ родителя, заказ родителя, выключатель, статус и оплата. Возвращает заказ под блокировкой.
-- Несуществующий заказ неотличим от чужого (forbidden). Режим strict = false: отменённый заказ не отклоняется (повтор отмены).
create or replace function public.eq_parent_lock_order(o uuid, allow_cancelled boolean) returns public.equipment_orders
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.current_user_id();
  pid uuid; c uuid; eo public.equipment_orders; sw boolean;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select player_id into pid from public.equipment_orders where id = o;
  if pid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  -- ребёнок блокируется первым, затем заказ (общий порядок с админскими функциями и принятием заказа)
  select club_id into c from public.players where id = pid for update;
  if c is null or c is distinct from public.club_event_current_club() or not public.parent_access_ok(uid, pid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into eo from public.equipment_orders where id = o for update;
  if not found or eo.player_id is distinct from pid or eo.source <> 'parent' then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce((select lower(btrim(value)) in ('on', 'true', '1', 'да') from public.club_settings where club_id = c and key = 'equipment.parent_order' limit 1), false) into sw;
  if not sw then raise exception 'parent order disabled' using errcode = '55000'; end if;
  if allow_cancelled and eo.status = 'cancelled' then return eo; end if;
  if eo.status <> 'new' or eo.paid <> 0
     or exists (select 1 from public.service_payments where kind = 'equipment' and ref_id = o)
     -- строка уже передана в пошив («К пошиву», 0241): заказ принят в работу, замена строк стёрла бы отметку передачи
     or exists (select 1 from public.equipment_order_lines where order_id = o and sewing_batch_id is not null) then
    raise exception 'order locked' using errcode = '22023';
  end if;
  return eo;
end $$;
revoke execute on function public.eq_parent_lock_order(uuid, boolean) from public, anon, authenticated, service_role;

create or replace function public.eq_parent_edit_order(o uuid, lines jsonb, insc text, num text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.current_user_id();
  who text := (select display_name from public.users where id = public.current_user_id());
  eo public.equipment_orders;
  l jsonb; q int; pr numeric; tot numeric := 0; oldp numeric; same boolean; nt numeric;
  norm jsonb := '[]'::jsonb;
  ins text := nullif(btrim(insc), '');
  nm text := nullif(btrim(num), '');
  before_lines jsonb; after_lines jsonb;
begin
  eo := public.eq_parent_lock_order(o, false);
  if coalesce(jsonb_typeof(lines), '') <> 'array' or jsonb_array_length(lines) = 0 then raise exception 'no items' using errcode = '22023'; end if;
  if jsonb_array_length(lines) > 20 then raise exception 'too many lines' using errcode = '22023'; end if;
  if length(coalesce(ins, '')) > 40 then raise exception 'bad inscription' using errcode = '22023'; end if;
  if length(coalesce(nm, '')) > 40 then raise exception 'bad number' using errcode = '22023'; end if;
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
    norm := norm || jsonb_build_array(jsonb_build_array(coalesce(btrim(l->>'kit'), ''), coalesce(btrim(l->>'size'), ''), q));
  end loop;

  -- Нулевая правка: тот же состав (позиция, размер, количество), надпись и номер: ничего не пишется и не пересчитывается.
  if eo.inscription is not distinct from ins and eo.number is not distinct from nm
     and (select coalesce(jsonb_agg(x order by x), '[]'::jsonb)
            from (select jsonb_build_array(kit, coalesce(size, ''), quantity) as x from public.equipment_order_lines where order_id = o) s)
         is not distinct from (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from jsonb_array_elements(norm) as x) then
    return jsonb_build_object('order_id', o, 'changed', false, 'total', eo.total);
  end if;

  -- Проверка новых и изменённых строк по текущему каталогу и списку размеров; неизменённая (позиция и размер те же) принимается как есть.
  for l in select * from jsonb_array_elements(norm) loop
    select exists (select 1 from public.equipment_order_lines where order_id = o and kit = l->>0 and coalesce(size, '') = l->>1) into same;
    if not same then
      if public.eq_price(eo.club_id, l->>0, current_date) is null then raise exception 'kit not in catalog' using errcode = '22023'; end if;
      perform public.eq_size_assert(eo.club_id, l->>0, l->>1);
    end if;
  end loop;
  perform public.eq_bundle_assert_ready();

  before_lines := public.eq_parent_lines_snapshot(o);
  delete from public.equipment_order_lines where order_id = o;
  -- цена: у позиции, которая уже была в заказе, прежняя (AC-21); у новой позиции каталог на сегодня
  for l in select * from jsonb_array_elements(norm) loop
    select unit_price into oldp from (select unit_price from jsonb_to_recordset(before_lines) as b(kit text, size text, quantity int, unit_price numeric) where kit = l->>0 limit 1) z;
    if oldp is not null then
      pr := oldp;
    else
      pr := public.eq_price(eo.club_id, l->>0, current_date);
    end if;
    q := (l->>2)::int;
    insert into public.equipment_order_lines (order_id, kit, size, quantity, unit_price) values (o, l->>0, l->>1, q, pr);
    tot := tot + pr * q;
  end loop;
  -- итог = новая сумма строк + прежняя ручная корректировка + текущая скидка комплекта (её затем пересчитает eq_bundle_auto)
  nt := tot + eo.manual_adjustment + eo.bundle_adjustment;
  update public.equipment_orders set inscription = ins, number = nm, total = nt where id = o;
  perform public.eq_bundle_auto(eo.player_id, 'edit');
  after_lines := public.eq_parent_lines_snapshot(o);
  select total into nt from public.equipment_orders where id = o;
  insert into public.equipment_order_events (order_id, event, reason, data, created_by, created_by_name)
  values (o, 'edit', null,
          jsonb_build_object('source', 'parent',
            'before', jsonb_build_object('lines', before_lines, 'inscription', eo.inscription, 'number', eo.number, 'total', eo.total),
            'after', jsonb_build_object('lines', after_lines, 'inscription', ins, 'number', nm, 'total', nt)),
          uid, who);
  return jsonb_build_object('order_id', o, 'changed', true, 'total', nt);
end $$;
revoke execute on function public.eq_parent_edit_order(uuid, jsonb, text, text) from public, anon, authenticated, service_role;
grant execute on function public.eq_parent_edit_order(uuid, jsonb, text, text) to authenticated;

create or replace function public.eq_parent_cancel_order(o uuid, reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.current_user_id();
  who text := (select display_name from public.users where id = public.current_user_id());
  eo public.equipment_orders;
  rs text := coalesce(nullif(btrim(reason), ''), 'Отменено родителем');
begin
  if length(rs) > 200 then raise exception 'bad reason' using errcode = '22023'; end if;
  eo := public.eq_parent_lock_order(o, true);
  if eo.status = 'cancelled' then return jsonb_build_object('order_id', o, 'already', true); end if;
  perform public.eq_bundle_assert_ready();
  perform set_config('eq.op', 'cancel', true);
  update public.equipment_orders
     set status = 'cancelled', status_before_cancel = eo.status, cancelled_at = now(), cancelled_by = uid, cancel_reason = rs
   where id = o;
  perform set_config('eq.op', '', true);
  insert into public.equipment_order_status_history (order_id, status, changed_by, changed_by_name) values (o, 'cancelled', uid, who);
  insert into public.equipment_order_events (order_id, event, reason, data, created_by, created_by_name)
  values (o, 'cancel', rs,
          jsonb_build_object('source', 'parent', 'from_status', eo.status, 'to_status', 'cancelled', 'paid', eo.paid, 'total', eo.total), uid, who);
  perform public.eq_bundle_auto(eo.player_id, 'cancel');
  return jsonb_build_object('order_id', o, 'already', false);
end $$;
revoke execute on function public.eq_parent_cancel_order(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.eq_parent_cancel_order(uuid, text) to authenticated;
