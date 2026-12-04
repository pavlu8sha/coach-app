-- Разовая отметка «Передано в пошив» для старых заказов экипировки (после 0241). Выполняет ВЛАДЕЛЕЦ в Supabase SQL Editor.
-- Зачем: экран «К пошиву» показывает все заказы в статусах «Новый»/«Принят», в том числе давние; отметить их передачей одной пачкой,
-- чтобы на экране остались только новые заказы. Решение владельца 04.12: считать старые переданными.
-- Что делает: все позиции заказов с датой заказа раньше сегодняшней (по Тбилиси), в статусах new/accepted, не отменённых и ещё
-- не отмеченных, получают одну общую передачу (по каждому клубу) на имя первого администратора клуба. Статусы заказов не меняются.
-- Отмена: на экране «К пошиву» → «Передано раньше» → «Отменить» у этой передачи (пока она последняя). После выполнения шаг 1 вернёт пустой результат; повторная отметка (с нулями) ничего не меняет.
-- Шаг 1 (только чтение): сколько позиций будет отмечено. Запомните «lines», «qty» и «fp» (отпечаток набора: клуб, заказ, позиция, количество).
select count(distinct o.id) as orders, count(*) as lines, coalesce(sum(l.quantity), 0) as qty,
  md5(coalesce(string_agg(o.club_id::text || ':' || o.id::text || ':' || l.id::text || ':' || l.quantity::text, ',' order by l.id), '')) as fp
  from public.equipment_orders o join public.equipment_order_lines l on l.order_id = o.id
 where o.status in ('new', 'accepted') and l.sewing_batch_id is null and o.ordered_on < (now() at time zone 'Asia/Tbilisi')::date;
-- Шаг 2: отметка. Впишите lines, qty и fp из шага 1 в exp_lines, exp_qty и exp_fp (первые строки блока) и выполните блок целиком.
-- Если фактический набор в момент отметки отличается от увиденного (другие позиции, даже при тех же числах), блок откатывается целиком и ничего не меняет.
-- Порядок блокировок как у eq_sewing_mark: клубная блокировка, затем заказы (по id), затем позиции (по id); после блокировок набор выбирается заново.
do $$
declare exp_lines int := null; exp_qty int := null; exp_fp text := null;
  fp text; bids uuid[] := '{}';
  c record; adm uuid; adm_name text; oids uuid[]; ids uuid[]; q int; bid uuid; tot_lines int := 0; tot_qty int := 0;
begin
  if exp_lines is null or exp_qty is null or exp_fp is null then raise exception 'впишите lines, qty и fp из шага 1 в exp_lines, exp_qty и exp_fp'; end if;
  for c in select distinct o.club_id from public.equipment_orders o join public.equipment_order_lines l on l.order_id = o.id where o.status in ('new', 'accepted') and l.sewing_batch_id is null and o.ordered_on < (now() at time zone 'Asia/Tbilisi')::date order by o.club_id loop
    perform pg_advisory_xact_lock(hashtextextended('eq_sewing:' || c.club_id::text, 0));
    select u.id, u.display_name into adm, adm_name from public.users u where u.club_id = c.club_id and u.is_admin order by u.id limit 1;
    if adm is null then raise exception 'в клубе % нет администратора', c.club_id; end if;
    select array_agg(x.id order by x.id) into oids from (select distinct o.id from public.equipment_orders o join public.equipment_order_lines l on l.order_id = o.id where o.club_id = c.club_id and o.status in ('new', 'accepted') and l.sewing_batch_id is null and o.ordered_on < (now() at time zone 'Asia/Tbilisi')::date) x;
    perform 1 from public.equipment_orders o where o.id = any (oids) order by o.id for update;
    perform 1 from public.equipment_order_lines l where l.order_id = any (oids) order by l.id for update;
    select array_agg(l.id order by l.id), sum(l.quantity)::int into ids, q from public.equipment_order_lines l join public.equipment_orders o on o.id = l.order_id
     where o.id = any (oids) and o.club_id = c.club_id and o.status in ('new', 'accepted') and l.sewing_batch_id is null and o.ordered_on < (now() at time zone 'Asia/Tbilisi')::date;
    if ids is null then continue; end if;
    insert into public.equipment_sewing_batches (club_id, created_by, created_by_name, request_id, qty) values (c.club_id, adm, adm_name, gen_random_uuid(), q) returning id into bid;
    bids := bids || bid;
    update public.equipment_order_lines set sewing_batch_id = bid where id = any (ids);
    insert into public.equipment_order_events (order_id, event, data, created_by, created_by_name)
    select l.order_id, 'sewing_mark', jsonb_build_object('batch_id', bid, 'qty', sum(l.quantity)::int, 'lines', jsonb_agg(l.id), 'baseline', true), adm, adm_name
      from public.equipment_order_lines l where l.id = any (ids) group by l.order_id;
    tot_lines := tot_lines + cardinality(ids); tot_qty := tot_qty + q;
    raise notice 'клуб %: отмечено % поз., % шт., передача %', c.club_id, cardinality(ids), q, bid;
  end loop;
  select md5(coalesce(string_agg(o.club_id::text || ':' || o.id::text || ':' || l.id::text || ':' || l.quantity::text, ',' order by l.id), '')) into fp from public.equipment_order_lines l join public.equipment_orders o on o.id = l.order_id where l.sewing_batch_id = any (bids);
  if tot_lines <> exp_lines or tot_qty <> exp_qty or fp <> exp_fp then raise exception 'набор изменился: ожидали % поз., % шт., отпечаток %; фактически % поз., % шт., отпечаток %; ничего не отмечено, повторите с шага 1', exp_lines, exp_qty, exp_fp, tot_lines, tot_qty, fp; end if;
end $$;
-- Проверка: select count(*) from public.equipment_sewing_batches where undone_at is null; затем откройте «К пошиву».
