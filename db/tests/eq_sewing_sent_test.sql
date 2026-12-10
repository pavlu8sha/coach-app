-- pgTAP: «К пошиву», список sent: переданные в пошив, но не выданные позиции (0263; docs/acceptance/eq-652-sewing-sent-block-2026-12-10.md, Б1-Б4).
begin;
create extension if not exists pgtap;
select plan(14);

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000079' || lpad(n::text, 4, '0'))::uuid $$;
insert into clubs (id, name) values (k(1), 'Клуб'), (k(2), 'Второй клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values (k(11), 979001, 'Админ', true, k(1)), (k(12), 979002, 'Тренер', false, k(1)), (k(13), 979003, 'Админ 2', true, k(2));
insert into groups (id, club_id, name, location) values (k(5), k(1), 'U7-A', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values (k(6), k(1), 'Fedorov Lev', 'active', k(5)), (k(7), k(2), 'Чужой Игрок', 'active', null);
insert into equipment_sewing_batches (id, club_id, created_by, created_by_name, request_id, qty) values
  (k(41), k(1), k(11), 'Админ', gen_random_uuid(), 9), (k(42), k(2), k(13), 'Админ 2', gen_random_uuid(), 1);
insert into equipment_orders (id, club_id, player_id, ordered_on, source, status) values
  (k(21), k(1), k(6), '2026-12-01', 'admin', 'accepted'),  -- передана, не выдана: в sent
  (k(22), k(1), k(6), '2026-12-01', 'admin', 'accepted'),  -- передана и выдана: не в sent
  (k(23), k(1), k(6), '2026-12-02', 'parent', 'new'),      -- без передачи: основной список, не sent
  (k(24), k(1), k(6), '2026-12-02', 'parent', 'sewing'),   -- другой статус
  (k(25), k(2), k(7), '2026-12-01', 'admin', 'accepted'),  -- чужой клуб
  (k(26), k(1), k(6), '2026-12-01', 'admin', 'accepted'),  -- передача отменена
  (k(27), k(1), k(6), '2026-12-01', 'parent', 'new');      -- передана, заказ ещё «Новый»: в sent
insert into equipment_order_lines (id, order_id, kit, size, quantity, unit_price, sewing_batch_id) values
  (k(31), k(21), 'Игровая форма', '140', 2, 10, k(41)),
  (k(32), k(22), 'Шорты', 'S', 1, 10, k(41)),
  (k(33), k(23), 'Гамаши', null, 1, 10, null),
  (k(34), k(24), 'Шорты', 'M', 1, 10, k(41)),
  (k(35), k(25), 'Шорты', 'L', 1, 10, k(42)),
  (k(36), k(26), 'Шапка', null, 1, 10, k(41)),
  (k(37), k(27), 'Шорты', 'M', 1, 10, k(41));
insert into equipment_issues (order_id, kit) values (k(22), 'Шорты');
-- заказ 26: передача отменена (строка снова без передачи, но с отметкой старой передачи быть не может, поэтому снимаем отметку и ставим отмену у второй передачи)
insert into equipment_sewing_batches (id, club_id, created_by, created_by_name, request_id, qty, undone_at, undone_by, undone_by_name) values (k(43), k(1), k(11), 'Админ', gen_random_uuid(), 1, now(), k(11), 'Админ');
update equipment_order_lines set sewing_batch_id = k(43) where id = k(36);

select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', k(11), 'role', 'authenticated')::text, true);
create temp table res on commit drop as select public.eq_sewing_summary() as j;
grant all on res to authenticated;

select is((select jsonb_array_length(j->'sent') from res), 2, 'Б1/Б2: в sent две позиции: заказы accepted и new (передана, не выдана, не отменена, свой клуб)');
select is((select j->'sent'->1->>'line_id' from res), k(37)::text, 'Б1: вторая позиция: заказ в статусе «Новый»');
select is((select j->'sent'->0->>'line_id' from res), k(31)::text, 'Б1: это позиция заказа 21');
select is((select j->'sent'->0->>'player' from res), 'Fedorov Lev', 'Б1: имя игрока');
select is((select j->'sent'->0->>'group' from res), 'U7-A', 'Б1: группа');
select is((select j->'sent'->0->>'kit' from res) || '|' || (select j->'sent'->0->>'size' from res) || '|' || (select j->'sent'->0->>'qty' from res), 'Игровая форма|140|2', 'Б1: комплект, размер, число');
select ok((select (j->'sent'->0->>'batch_at') is not null from res), 'Б1: дата передачи есть');
select ok((select not exists (select 1 from jsonb_array_elements(j->'sent') x where x->>'line_id' in (k(32)::text, k(33)::text, k(34)::text, k(35)::text, k(36)::text)) from res), 'Б2: выданная, без передачи, другой статус, чужой клуб и отменённая передача в sent не входят');
select is((select (j->>'total_qty')::int from res), 1, 'Б3: основной список прежний: только позиция без передачи (заказ 23)');
select is((select j->'lines'->0->>'line_id' from res), k(33)::text, 'Б3: lines без изменений');
select is((select jsonb_array_length(j->'batches') from res), 1, 'Б3: batches без изменений (одна неотменённая передача клуба)');

select is((select jsonb_array_length(public.eq_sewing_summary()->'sent')), 2, 'Б3: повторный вызов даёт тот же sent');

select set_config('request.jwt.claims', json_build_object('sub', k(12), 'role', 'authenticated')::text, true);
select throws_ok($$ select public.eq_sewing_summary() $$, '42501', 'forbidden', 'Б4: не администратору forbidden');
select set_config('role', 'postgres', true);
select ok(has_function_privilege('authenticated', 'public.eq_sewing_summary()', 'execute') and not has_function_privilege('anon', 'public.eq_sewing_summary()', 'execute') and not has_function_privilege('service_role', 'public.eq_sewing_summary()', 'execute') and (select p.prosecdef from pg_proc p where p.oid = 'public.eq_sewing_summary()'::regprocedure), 'Б4: EXECUTE только у authenticated, SECURITY DEFINER');

select * from finish();
rollback;
