-- pgTAP: разовая отметка старых заказов «К пошиву» (db/ops/equipment_sewing_baseline.sql, решение владельца 04.12).
begin;
create extension if not exists pgtap;
select plan(12);

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000077' || lpad(n::text, 4, '0'))::uuid $$;
insert into clubs (id, name) values (k(1), 'Клуб'), (k(2), 'Второй клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values
  (k(11), 977001, 'Админ', true, k(1), true), (k(12), 977002, 'Админ 2', true, k(2), true);
insert into equipment_orders (id, club_id, ordered_on, source, status) values
  (k(21), k(1), current_date - 5, 'parent', 'new'),
  (k(22), k(1), current_date - 1, 'admin', 'accepted'),
  (k(23), k(1), (now() at time zone 'Asia/Tbilisi')::date, 'parent', 'new'),
  (k(24), k(1), current_date - 5, 'parent', 'sewing'),
  (k(25), k(2), current_date - 3, 'parent', 'new');
insert into equipment_order_lines (id, order_id, kit, size, quantity, unit_price) values
  (k(31), k(21), 'Игровая форма', 'M', 2, 10), (k(32), k(21), 'Гамаши', null, 1, 10),
  (k(33), k(22), 'Шорты', 'S', 3, 10), (k(34), k(23), 'Шорты', 'S', 4, 10),
  (k(35), k(24), 'Шорты', 'L', 5, 10), (k(36), k(25), 'Шорты', 'M', 6, 10);

\i db/ops/equipment_sewing_baseline.sql

select is((select count(*)::int from equipment_order_lines where id in (k(31), k(32), k(33)) and sewing_batch_id is not null), 3, 'старые заказы new/accepted отмечены');
select is((select count(distinct sewing_batch_id)::int from equipment_order_lines where id in (k(31), k(32), k(33))), 1, 'одной общей передачей');
select is((select qty from equipment_sewing_batches where id = (select sewing_batch_id from equipment_order_lines where id = k(31))), 6, 'в передаче 2+1+3 шт.');
select is((select created_by from equipment_sewing_batches where id = (select sewing_batch_id from equipment_order_lines where id = k(31))), k(11), 'на имя администратора своего клуба');
select ok((select sewing_batch_id is null from equipment_order_lines where id = k(34)), 'заказ сегодняшнего дня остаётся в списке');
select ok((select sewing_batch_id is null from equipment_order_lines where id = k(35)), 'заказ в другом статусе (sewing) не трогаем');
select is((select created_by from equipment_sewing_batches where club_id = k(2)), k(12), 'второй клуб: своя передача и свой администратор');
select is((select count(*)::int from equipment_order_events where event = 'sewing_mark' and order_id in (k(21), k(22), k(25))), 3, 'в журнале заказов по событию на заказ');
select is((select status from equipment_orders where id = k(21)), 'new', 'статус заказа не изменился');

\i db/ops/equipment_sewing_baseline.sql
select is((select count(*)::int from equipment_sewing_batches where club_id in (k(1), k(2))), 2, 'повторный запуск новых передач не создаёт');

select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', k(11), 'role', 'authenticated')::text, true);
select is((select (public.eq_sewing_summary()->>'total_qty')::int), 4, 'на экране остался только сегодняшний заказ (4 шт.)');
select lives_ok($$ select public.eq_sewing_unmark((select sewing_batch_id from equipment_order_lines where id = k(31))) $$, 'передачу можно отменить кнопкой «Отменить»');

select * from finish();
rollback;
