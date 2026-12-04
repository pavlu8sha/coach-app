-- Разовая отметка «Передано в пошив» для старых заказов экипировки (после 0241). Выполняет ВЛАДЕЛЕЦ в Supabase SQL Editor.
-- Зачем: экран «К пошиву» показывает все заказы в статусах «Новый»/«Принят», в том числе давние; отметить их передачей одной пачкой,
-- чтобы на экране остались только новые заказы. Решение владельца 04.12: считать старые переданными.
-- Что делает: все позиции заказов с датой заказа раньше сегодняшней (по Тбилиси), в статусах new/accepted, не отменённых и ещё
-- не отмеченных, получают одну общую передачу (по каждому клубу) на имя первого администратора клуба. Статусы заказов не меняются.
-- Отмена: на экране «К пошиву» → «Передано раньше» → «Отменить» у этой передачи (пока она последняя). Повторный запуск ничего не делает.
-- Шаг 1 (только чтение): сколько позиций будет отмечено.
select o.club_id, count(distinct o.id) as orders, count(*) as lines, coalesce(sum(l.quantity), 0) as qty
  from public.equipment_orders o join public.equipment_order_lines l on l.order_id = o.id
 where o.status in ('new', 'accepted') and l.sewing_batch_id is null and o.ordered_on < (now() at time zone 'Asia/Tbilisi')::date
 group by o.club_id;
-- Шаг 2: отметка. Выполнять одним блоком, если числа из шага 1 устраивают.
do $$
declare c record; adm uuid; adm_name text; ids uuid[]; q int; bid uuid;
begin
  for c in select distinct o.club_id from public.equipment_orders o join public.equipment_order_lines l on l.order_id = o.id where o.status in ('new', 'accepted') and l.sewing_batch_id is null and o.ordered_on < (now() at time zone 'Asia/Tbilisi')::date loop
    perform pg_advisory_xact_lock(hashtextextended('eq_sewing:' || c.club_id::text, 0));
    select u.id, u.display_name into adm, adm_name from public.users u where u.club_id = c.club_id and u.is_admin order by u.id limit 1;
    if adm is null then raise exception 'в клубе % нет администратора', c.club_id; end if;
    select array_agg(l.id order by l.id), sum(l.quantity)::int into ids, q from public.equipment_order_lines l join public.equipment_orders o on o.id = l.order_id
     where o.club_id = c.club_id and o.status in ('new', 'accepted') and l.sewing_batch_id is null and o.ordered_on < (now() at time zone 'Asia/Tbilisi')::date;
    if ids is null then continue; end if;
    insert into public.equipment_sewing_batches (club_id, created_by, created_by_name, request_id, qty) values (c.club_id, adm, adm_name, gen_random_uuid(), q) returning id into bid;
    update public.equipment_order_lines set sewing_batch_id = bid where id = any (ids);
    insert into public.equipment_order_events (order_id, event, data, created_by, created_by_name)
    select l.order_id, 'sewing_mark', jsonb_build_object('batch_id', bid, 'qty', sum(l.quantity)::int, 'lines', jsonb_agg(l.id), 'baseline', true), adm, adm_name
      from public.equipment_order_lines l where l.id = any (ids) group by l.order_id;
    raise notice 'клуб %: отмечено % шт., передача %', c.club_id, q, bid;
  end loop;
end $$;
-- Проверка: select public.eq_sewing_summary() не вернёт старых заказов (нужен вход админа; в SQL Editor: select count(*) from public.equipment_sewing_batches where undone_at is null;)
