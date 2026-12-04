-- pgTAP: разовая отметка старых заказов «К пошиву» (db/ops/equipment_sewing_baseline.sql, решение владельца 04.12).
begin;
create extension if not exists pgtap;
select plan(14);

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000077' || lpad(n::text, 4, '0'))::uuid $$;
insert into clubs (id, name) values (k(1), 'Клуб'), (k(2), 'Второй клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values
  (k(11), 977001, 'Админ', true, k(1), true), (k(12), 977002, 'Админ 2', true, k(2), true);
insert into equipment_orders (id, club_id, ordered_on, source, status) values
  (k(21), k(1), current_date - 5, 'parent', 'new'),
  (k(22), k(1), current_date - 1, 'admin', 'accepted'),
  (k(23), k(1), (now() at time zone 'Asia/Tbilisi')::date, 'parent', 'new'),
  (k(24), k(1), current_date - 5, 'parent', 'sewing'),
  (k(25), k(2), current_date - 3, 'parent', 'new'),
  (k(26), k(1), current_date - 4, 'parent', 'new');
insert into equipment_order_lines (id, order_id, kit, size, quantity, unit_price) values
  (k(31), k(21), 'Игровая форма', 'M', 2, 10), (k(32), k(21), 'Гамаши', null, 1, 10),
  (k(33), k(22), 'Шорты', 'S', 3, 10), (k(34), k(23), 'Шорты', 'S', 4, 10),
  (k(35), k(24), 'Шорты', 'L', 5, 10), (k(36), k(25), 'Шорты', 'M', 6, 10), (k(37), k(26), 'Шорты', 'XL', 7, 10);
select set_config('eq.op', 'cancel', true);
update equipment_orders set status = 'cancelled', status_before_cancel = 'new', cancelled_at = now() where id = k(26);
select set_config('eq.op', '', true);

select count(*) as lines, coalesce(sum(l.quantity), 0) as qty, md5(coalesce(string_agg(o.club_id::text || ':' || o.id::text || ':' || l.id::text || ':' || l.quantity::text, ',' order by l.id), '')) as fp
  from equipment_orders o join equipment_order_lines l on l.order_id = o.id
 where o.status in ('new', 'accepted') and l.sewing_batch_id is null and o.ordered_on < (now() at time zone 'Asia/Tbilisi')::date \gset
-- без чисел из шага 1 блок отказывает и ничего не меняет
\set ON_ERROR_STOP off
savepoint s0;
\i db/ops/equipment_sewing_baseline.sql
rollback to savepoint s0;
select format($q$sed "s/%s/%s/" db/ops/equipment_sewing_baseline.sql > /tmp/eq_baseline_wrong.sql$q$, 'exp_lines int := null; exp_qty int := null; exp_fp text := null;', 'exp_lines int := 99; exp_qty int := 99; exp_fp text := ''x'';') \g | sh
savepoint s1;
\i /tmp/eq_baseline_wrong.sql
rollback to savepoint s1;
select format($q$sed "s/%s/%s/" db/ops/equipment_sewing_baseline.sql > /tmp/eq_baseline_fp.sql$q$, 'exp_lines int := null; exp_qty int := null; exp_fp text := null;', format('exp_lines int := %s; exp_qty int := %s; exp_fp text := ''другой набор'';', :lines, :qty)) \g | sh
savepoint s2;
\i /tmp/eq_baseline_fp.sql
rollback to savepoint s2;
\set ON_ERROR_STOP on
select is((select count(*)::int from equipment_sewing_batches where club_id in (k(1), k(2))), 0, 'без чисел, с неверными числами и с тем же числом позиций, но другим набором ничего не отмечено');
select format($q$sed "s/%s/%s/" db/ops/equipment_sewing_baseline.sql > /tmp/eq_baseline_ok.sql$q$, 'exp_lines int := null; exp_qty int := null; exp_fp text := null;', format('exp_lines int := %s; exp_qty int := %s; exp_fp text := ''%s'';', :lines, :qty, :'fp')) \g | sh

\i /tmp/eq_baseline_ok.sql

select ok((select sewing_batch_id is null from equipment_order_lines where id = k(37)), 'заказ, отменённый до отметки, в передачу не попал');
select is((select count(*)::int from equipment_order_lines where id in (k(31), k(32), k(33)) and sewing_batch_id is not null), 3, 'старые заказы new/accepted отмечены');
select is((select count(distinct sewing_batch_id)::int from equipment_order_lines where id in (k(31), k(32), k(33))), 1, 'одной общей передачей');
select is((select qty from equipment_sewing_batches where id = (select sewing_batch_id from equipment_order_lines where id = k(31))), 6, 'в передаче 2+1+3 шт.');
select is((select created_by from equipment_sewing_batches where id = (select sewing_batch_id from equipment_order_lines where id = k(31))), k(11), 'на имя администратора своего клуба');
select ok((select sewing_batch_id is null from equipment_order_lines where id = k(34)), 'заказ сегодняшнего дня остаётся в списке');
select ok((select sewing_batch_id is null from equipment_order_lines where id = k(35)), 'заказ в другом статусе (sewing) не трогаем');
select is((select created_by from equipment_sewing_batches where club_id = k(2)), k(12), 'второй клуб: своя передача и свой администратор');
select is((select count(*)::int from equipment_order_events where event = 'sewing_mark' and order_id in (k(21), k(22), k(25))), 3, 'в журнале заказов по событию на заказ');
select is((select status from equipment_orders where id = k(21)), 'new', 'статус заказа не изменился');

select format($q$sed "s/%s/%s/" db/ops/equipment_sewing_baseline.sql > /tmp/eq_baseline_again.sql$q$, 'exp_lines int := null; exp_qty int := null; exp_fp text := null;', format('exp_lines int := 0; exp_qty int := 0; exp_fp text := ''%s'';', md5(''))) \g | sh
\i /tmp/eq_baseline_again.sql
select is((select count(*)::int from equipment_sewing_batches where club_id in (k(1), k(2))), 2, 'повторный запуск новых передач не создаёт');

select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', k(11), 'role', 'authenticated')::text, true);
select is((select (public.eq_sewing_summary()->>'total_qty')::int), 4, 'на экране остался только сегодняшний заказ (4 шт.)');
select lives_ok($$ select public.eq_sewing_unmark((select sewing_batch_id from equipment_order_lines where id = k(31))) $$, 'передачу можно отменить кнопкой «Отменить»');

select * from finish();
rollback;
