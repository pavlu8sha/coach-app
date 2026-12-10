-- pgTAP: разовый возврат двух позиций в «К пошиву» (db/ops/fedorov-return-to-sewing.sql, решение владельца 10.12, #652).
begin;
create extension if not exists pgtap;
select plan(12);

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000078' || lpad(n::text, 4, '0'))::uuid $$;
insert into clubs (id, name) values (k(1), 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values (k(11), 978001, 'Coach_Siordia', true, k(1), true);
insert into players (id, club_id, full_name, status) values (k(6), k(1), 'Fedorov Lev', 'active'), (k(7), k(1), 'Fedorov Matvey', 'active');
insert into equipment_sewing_batches (id, club_id, created_by, created_by_name, request_id, qty) values ('b826b28b-a7b0-49dc-b64c-1f7ae92a325d', k(1), k(11), 'Coach_Siordia', gen_random_uuid(), 5);
insert into equipment_orders (id, club_id, player_id, ordered_on, source, status) values
  ('30441f16-21ff-40ba-ac3c-4412393aafce', k(1), k(6), '2026-12-01', 'admin', 'accepted'),
  ('f12f8771-7068-449f-bfb4-fa35c10f5650', k(1), k(7), '2026-12-01', 'admin', 'accepted'),
  (k(22), k(1), null, '2026-12-01', 'admin', 'accepted');
insert into equipment_order_lines (id, order_id, kit, size, quantity, unit_price, sewing_batch_id) values
  (k(31), '30441f16-21ff-40ba-ac3c-4412393aafce', 'Игровая форма', '140', 1, 10, 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d'),
  (k(32), 'f12f8771-7068-449f-bfb4-fa35c10f5650', 'Игровая форма', '116', 1, 10, 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d'),
  (k(33), k(22), 'Шорты', 'S', 3, 10, 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d');

-- блок останавливается и ничего не меняет, если по одной из позиций есть выдача
insert into equipment_issues (order_id, kit) values ('30441f16-21ff-40ba-ac3c-4412393aafce', 'Игровая форма');
\set ON_ERROR_STOP off
savepoint s0;
\i db/ops/fedorov-return-to-sewing.sql
rollback to savepoint s0;
\set ON_ERROR_STOP on
select is((select count(*)::int from equipment_order_lines where sewing_batch_id is not null), 3, 'при выдаче по одной позиции блок отказал и ничего не изменил');
delete from equipment_issues where order_id = '30441f16-21ff-40ba-ac3c-4412393aafce';
update equipment_orders set status = 'accepted' where id = '30441f16-21ff-40ba-ac3c-4412393aafce';

-- другой игрок в заказе (данные изменились): блок отказывает и ничего не меняет
update players set full_name = 'Fedorov Ivan' where id = k(6);
\set ON_ERROR_STOP off
savepoint s1;
\i db/ops/fedorov-return-to-sewing.sql
rollback to savepoint s1;
\set ON_ERROR_STOP on
select is((select count(*)::int from equipment_order_lines where sewing_batch_id is not null), 3, 'при другом игроке в заказе блок отказал и ничего не изменил');
update players set full_name = 'Fedorov Lev' where id = k(6);

-- две подходящие позиции в одном заказе и ни одной во втором (общее число строк 2): блок отказывает
update equipment_order_lines set order_id = '30441f16-21ff-40ba-ac3c-4412393aafce', size = '140' where id = k(32);
update equipment_order_lines set sewing_batch_id = 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d' where id = k(32);
\set ON_ERROR_STOP off
savepoint s2;
\i db/ops/fedorov-return-to-sewing.sql
rollback to savepoint s2;
\set ON_ERROR_STOP on
select is((select count(*)::int from equipment_order_lines where sewing_batch_id is not null), 3, 'две позиции в одном заказе и ноль в другом: блок отказал и ничего не изменил');
update equipment_order_lines set order_id = 'f12f8771-7068-449f-bfb4-fa35c10f5650', size = '116' where id = k(32);
update equipment_order_lines set sewing_batch_id = 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d' where id = k(32);

-- счётчик передачи меньше возвращаемого (qty = 1): блок отказывает и ничего не меняет
update equipment_sewing_batches set qty = 1 where id = 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d';
\set ON_ERROR_STOP off
savepoint s3;
\i db/ops/fedorov-return-to-sewing.sql
rollback to savepoint s3;
\set ON_ERROR_STOP on
select is((select count(*)::int from equipment_order_lines where sewing_batch_id is not null), 3, 'qty передачи меньше возвращаемого: блок отказал и ничего не изменил');
update equipment_sewing_batches set qty = 5 where id = 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d';

\i db/ops/fedorov-return-to-sewing.sql

select ok((select sewing_batch_id is null from equipment_order_lines where id = k(31)), 'Fedorov Lev: отметка снята');
select ok((select sewing_batch_id is null from equipment_order_lines where id = k(32)), 'Fedorov Matvey: отметка снята');
select ok((select sewing_batch_id is not null from equipment_order_lines where id = k(33)), 'чужая позиция из той же передачи не тронута');
select is((select qty from equipment_sewing_batches where id = 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d'), 3, 'в общей передаче осталось 5 − 2 = 3 шт.');
select ok((select undone_at is null from equipment_sewing_batches where id = 'b826b28b-a7b0-49dc-b64c-1f7ae92a325d'), 'передача не отменена');
select is((select count(*)::int from equipment_order_events where event = 'sewing_unmark' and order_id in ('30441f16-21ff-40ba-ac3c-4412393aafce', 'f12f8771-7068-449f-bfb4-fa35c10f5650')), 2, 'в журнале заказов по событию sewing_unmark на заказ');
select is((select status from equipment_orders where id = '30441f16-21ff-40ba-ac3c-4412393aafce'), 'accepted', 'статус заказа не изменился');
select is((select count(*)::int from equipment_order_lines l join equipment_orders o on o.id = l.order_id where o.status in ('new', 'accepted') and l.sewing_batch_id is null and not exists (select 1 from equipment_issues i where i.order_id = l.order_id and i.kit = l.kit)), 2, 'обе позиции подходят под условие сводки «К пошиву» (0252)');

select * from finish();
rollback;
