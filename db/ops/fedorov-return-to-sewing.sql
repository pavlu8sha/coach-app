-- Разовый скрипт (#652, 10.12): вернуть в «К пошиву» две позиции «Игровая форма» (Fedorov Lev, Fedorov Matvey), попавшие в общую отметку от 04.12.
-- Выполняет ВЛАДЕЛЕЦ в SQL Editor. Шаг 1 только читает; шаг 2 меняет данные. Если Лев и Матвей уже шиты, шаг 2 не запускать.
-- Что делает шаг 2: у этих двух позиций снимает отметку передачи (sewing_batch_id = null), уменьшает число штук в общей передаче от 04.12 на две, записывает в журнал заказов событие sewing_unmark.
-- Статусы и оплата заказов не меняются. Номера заказов и передачи те же, что в вашем ответе на проверку. Если картина другая, блок остановится и ничего не изменит.
-- Шаг 1: проверка (должно быть ровно 2 строки, у обеих batch b826b28b-a7b0-49dc-b64c-1f7ae92a325d, status accepted, has_issue false).
select p.full_name, o.id as order_id, o.status, l.id as line_id, l.kit, l.size, l.quantity, l.sewing_batch_id,
       exists (select 1 from public.equipment_issues i where i.order_id = l.order_id and i.kit = l.kit) as has_issue
  from public.equipment_orders o join public.players p on p.id = o.player_id join public.equipment_order_lines l on l.order_id = o.id
 where o.id in ('30441f16-21ff-40ba-ac3c-4412393aafce', 'f12f8771-7068-449f-bfb4-fa35c10f5650');
-- Шаг 2: выполнить целиком одним блоком.
do $$
declare bid uuid := 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d'; oids uuid[] := array['30441f16-21ff-40ba-ac3c-4412393aafce', 'f12f8771-7068-449f-bfb4-fa35c10f5650']::uuid[]; n int; q int; adm uuid; adm_name text;
begin
select b.created_by, b.created_by_name into adm, adm_name from public.equipment_sewing_batches b where b.id = bid and b.undone_at is null;
if adm_name is null then raise exception 'передача % не найдена или уже отменена', bid; end if;
perform pg_advisory_xact_lock(hashtextextended('eq_sewing:' || (select club_id::text from public.equipment_sewing_batches where id = bid), 0));
perform 1 from public.equipment_orders o where o.id = any (oids) and o.status = 'accepted' order by o.id for update;
with u as (update public.equipment_order_lines l set sewing_batch_id = null from public.equipment_orders o where o.id = l.order_id and o.id = any (oids) and o.status = 'accepted' and l.sewing_batch_id = bid and not exists (select 1 from public.equipment_issues i where i.order_id = l.order_id and i.kit = l.kit) returning l.id, l.order_id, l.quantity),
ev as (insert into public.equipment_order_events (order_id, event, data, created_by, created_by_name) select u.order_id, 'sewing_unmark', jsonb_build_object('batch_id', bid, 'qty', sum(u.quantity)::int, 'lines', jsonb_agg(u.id), 'manual', true), adm, adm_name from u group by u.order_id returning 1)
select count(*)::int, coalesce(sum(u.quantity), 0)::int into n, q from u;
if n <> 2 then raise exception 'ожидали 2 позиции, найдено %; ничего не изменено', n; end if;
update public.equipment_sewing_batches set qty = qty - q where id = bid;
raise notice 'возвращено % поз., % шт.', n, q;
end $$;
-- Проверка после: повторите шаг 1 (sewing_batch_id пустой), откройте «К пошиву»: обе позиции видны.
