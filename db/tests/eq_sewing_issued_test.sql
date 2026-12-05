-- pgTAP: «К пошиву» не показывает выданные вещи (0252; docs/acceptance/eq-sewing-skip-issued-2026-12-04.md, В1–В3).
begin;
create extension if not exists pgtap;
select plan(9);

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000078' || lpad(n::text, 4, '0'))::uuid $$;
insert into clubs (id, name) values (k(1), 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values (k(11), 978001, 'Админ', true, k(1)), (k(12), 978002, 'Тренер', false, k(1));
insert into equipment_orders (id, club_id, ordered_on, source, status) values
  (k(21), k(1), current_date - 5, 'parent', 'accepted'),
  (k(22), k(1), current_date - 4, 'parent', 'new');
insert into equipment_order_lines (id, order_id, kit, size, quantity, unit_price) values
  (k(31), k(21), 'Игровая форма', 'M', 2, 10), (k(32), k(21), 'Гамаши', null, 1, 10),
  (k(33), k(22), 'Шорты', 'S', 3, 10);

select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', k(11), 'role', 'authenticated')::text, true);
select is((select (public.eq_sewing_summary()->>'total_qty')::int), 6, 'В1 до выдачи: все три строки в списке (2+1+3 шт.)');

-- выдача комплекта «Игровая форма» заказа 21
select set_config('role', 'postgres', true);
insert into equipment_issues (order_id, kit, issued_on, issued_by) values (k(21), 'Игровая форма', current_date - 1, 'Паша');
select set_config('role', 'authenticated', true);
select is((select (public.eq_sewing_summary()->>'total_qty')::int), 4, 'В1: выданный комплект ушёл из списка (остались 1+3 шт.)');
select is((select count(*)::int from jsonb_array_elements(public.eq_sewing_summary()->'lines') x where x->>'kit' = 'Игровая форма'), 0, 'В1: строки «Игровая форма» в lines нет');
select is((select count(*)::int from jsonb_array_elements(public.eq_sewing_summary()->'rows') x where x->>'kit' = 'Игровая форма'), 0, 'В1: и в rows нет');
select is((select (public.eq_sewing_summary()->>'total_orders')::int), 2, 'В1: невыданный «Гамаши» того же заказа остаётся, заказов 2');
select is((select count(*)::int from jsonb_array_elements(public.eq_sewing_summary()->'lines') x where x->>'kit' = 'Гамаши'), 1, 'В1: невыданный комплект того же заказа в lines');

-- выдача снята: вещь возвращается
select set_config('role', 'postgres', true);
delete from equipment_issues where order_id = k(21) and kit = 'Игровая форма';
select set_config('role', 'authenticated', true);
select is((select (public.eq_sewing_summary()->>'total_qty')::int), 6, 'В3: после снятия выдачи вещь снова в списке');

-- В2: права без изменений
select throws_ok($$ set local role authenticated; select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-000000780012', 'role', 'authenticated')::text, true); select public.eq_sewing_summary() $$, '42501', null, 'В2: тренер не видит «К пошиву»');
select set_config('role', 'postgres', true);
select ok(has_function_privilege('authenticated', 'public.eq_sewing_summary()', 'execute') and not has_function_privilege('anon', 'public.eq_sewing_summary()', 'execute') and not has_function_privilege('service_role', 'public.eq_sewing_summary()', 'execute'), 'В2: права на функцию как в 0241');

select * from finish();
rollback;
