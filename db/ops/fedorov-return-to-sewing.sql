-- Разовый скрипт (#652, 10.12): вернуть в «К пошиву» две позиции «Игровая форма» (Fedorov Lev, Fedorov Matvey), попавшие в общую отметку от 04.12.
-- Выполняет ВЛАДЕЛЕЦ в SQL Editor. Шаг 1 только читает; шаг 2 меняет данные. Если Лев и Матвей уже шиты, шаг 2 не запускать.
-- Что делает шаг 2: у этих двух позиций снимает отметку передачи (sewing_batch_id = null), уменьшает число штук в общей передаче от 04.12 на две, записывает в журнал заказов событие sewing_unmark.
-- Статусы и оплата заказов не меняются. Блок перед изменением проверяет точный набор: заказ, игрок, размер (Lev 140, Matvey 116), комплект «Игровая форма», 1 шт., статус accepted, передача b826b28b не отменена (после клубной блокировки), выдачи нет, в каждом заказе ровно одна позиция. Любое расхождение останавливает блок без изменений.
-- Шаг 1: проверка (должно быть ровно 2 строки, у обеих batch b826b28b-a7b0-49dc-b64c-1f7ae92a325d, status accepted, has_issue false).
select p.full_name, o.id as order_id, o.status, l.id as line_id, l.kit, l.size, l.quantity, l.sewing_batch_id,
       exists (select 1 from public.equipment_issues i where i.order_id = l.order_id and i.kit = l.kit) as has_issue
  from public.equipment_orders o join public.players p on p.id = o.player_id join public.equipment_order_lines l on l.order_id = o.id
 where o.id in ('30441f16-21ff-40ba-ac3c-4412393aafce', 'f12f8771-7068-449f-bfb4-fa35c10f5650');
-- Шаг 2: выполнить целиком одним блоком.
do $$
declare bid uuid := 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d'; oids uuid[] := array['30441f16-21ff-40ba-ac3c-4412393aafce', 'f12f8771-7068-449f-bfb4-fa35c10f5650']::uuid[]; c uuid; n int; q int; adm uuid; adm_name text; undone timestamptz; ids uuid[]; bq int;
begin
select b.club_id into c from public.equipment_sewing_batches b where b.id = bid;
if c is null then raise exception 'передача % не найдена', bid; end if;
perform pg_advisory_xact_lock(hashtextextended('eq_sewing:' || c::text, 0));
select b.created_by, b.created_by_name, b.undone_at, b.qty into adm, adm_name, undone, bq from public.equipment_sewing_batches b where b.id = bid for update;
if undone is not null then raise exception 'передача % уже отменена', bid; end if;
if coalesce(bq, 0) < 2 then raise exception 'в передаче % записано % шт., меньше двух возвращаемых; ничего не изменено', bid, bq; end if;
perform 1 from public.equipment_orders o where o.id = any (oids) order by o.id for update;
perform 1 from public.equipment_order_lines l where l.order_id = any (oids) order by l.id for update;
select array_agg(l.id order by l.id) into ids from public.equipment_order_lines l join public.equipment_orders o on o.id = l.order_id join public.players p on p.id = o.player_id
 where o.club_id = c and l.sewing_batch_id = bid and o.status = 'accepted' and l.kit = 'Игровая форма' and l.quantity = 1
   and ((o.id = '30441f16-21ff-40ba-ac3c-4412393aafce' and p.full_name = 'Fedorov Lev' and l.size = '140') or (o.id = 'f12f8771-7068-449f-bfb4-fa35c10f5650' and p.full_name = 'Fedorov Matvey' and l.size = '116'))
   and not exists (select 1 from public.equipment_issues i where i.order_id = l.order_id and i.kit = l.kit);
if coalesce(cardinality(ids), 0) <> 2 or (select count(distinct l.order_id) from public.equipment_order_lines l where l.id = any (ids)) <> 2 or (select count(*) from public.equipment_order_lines l where l.order_id = any (oids)) <> 2 or exists (select 1 from public.equipment_order_lines l where l.order_id = any (oids) group by l.order_id having count(*) <> 1) then raise exception 'набор не совпал: ожидали Fedorov Lev 140 и Fedorov Matvey 116, Игровая форма, по 1 шт., одна позиция в каждом заказе; ничего не изменено'; end if;
with u as (update public.equipment_order_lines l set sewing_batch_id = null where l.id = any (ids) and l.sewing_batch_id = bid returning l.id, l.order_id, l.quantity),
ev as (insert into public.equipment_order_events (order_id, event, data, created_by, created_by_name) select u.order_id, 'sewing_unmark', jsonb_build_object('batch_id', bid, 'qty', sum(u.quantity)::int, 'lines', jsonb_agg(u.id), 'manual', true), adm, adm_name from u group by u.order_id returning 1)
select count(*)::int, coalesce(sum(u.quantity), 0)::int into n, q from u;
if n <> 2 then raise exception 'ожидали 2 позиции, найдено %; ничего не изменено', n; end if;
update public.equipment_sewing_batches set qty = qty - q where id = bid and qty >= q;
if not found then raise exception 'количество передачи % не уменьшилось; транзакция отменена', bid; end if;
raise notice 'возвращено % поз., % шт.', n, q;
end $$;
-- Проверка после: повторите шаг 1 (sewing_batch_id пустой), откройте «К пошиву»: обе позиции видны.
