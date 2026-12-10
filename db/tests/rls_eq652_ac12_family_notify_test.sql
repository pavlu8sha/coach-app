-- pgTAP: #652 AC-12, одно сообщение админам на заказ нескольких детей (0268). Условия: docs/acceptance/eq-652-ac12-family-order-2026-12-10.md (Ф1–Ф9).
begin;
create extension if not exists pgtap;
select plan(12);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0268_eq_notify_each_family.sql

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000065' || lpad(n::text, 4, '0'))::uuid $$;
insert into clubs (id, name) values (k(1), 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (k(11), 965001, 'Админ Секретный', true, k(1)),
  (k(12), 965002, 'Тренер', false, k(1)),
  (k(13), 965003, 'Родитель 1', false, k(1)),
  (k(14), 965004, 'Родитель 2', false, k(1)),
  (k(15), 965005, 'Родитель с отзывом', false, k(1)),
  (k(16), 965006, 'Посторонний родитель', false, k(1)),
  (k(17), 965007, 'Родитель без уведомлений', false, k(1)),
  (k(18), 965008, 'Админ Второй', true, k(1));
update users set notifications_enabled = false where id = k(17);
insert into groups (id, club_id, name, location) values (k(21), k(1), 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values
  (k(31), k(1), 'Аня', 'active', k(21)),
  (k(33), k(1), 'Чужой ребёнок', 'active', k(21)),
  (k(32), k(1), 'Боря', 'active', k(21));
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at, consent_revoked_at) values
  (k(31), k(13), 'parent', 'v1', now(), null),
  (k(31), k(14), 'parent', 'v1', now(), null),
  (k(31), k(15), 'parent', 'v1', now(), now()),
  (k(31), k(17), 'parent', 'v1', now(), null),
  (k(33), k(16), 'parent', 'v1', now(), null),
  (k(32), k(13), 'parent', 'v1', now(), null);
insert into equipment_catalog (club_id, kit, price, valid_from) values
  (k(1), 'Игровая форма', 150, '2026-09-01'), (k(1), 'Носки', 20, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort)
  select k(1), x, s, o from unnest(array['Игровая форма', 'Носки']) x cross join (values ('M', 1), ('L', 2)) v(s, o);
insert into club_settings (club_id, key, value) values (k(1), 'equipment.parent_order', 'on');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create or replace function as_pg() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
end $$;
create or replace function nn(u uuid, sub text default '') returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from notifications where user_id = u and kind = 'eq_order' and text like '%' || sub || '%' $$;
create or replace function nn_all() returns int language sql stable security definer set search_path = public as $$ select count(*)::int from notifications where kind = 'eq_order' $$;
create or replace function ntext(u uuid) returns text language sql stable security definer set search_path = public as $$ select string_agg(text, ' | ' order by created_at, id) from notifications where user_id = u and kind = 'eq_order' $$;
create or replace function ocount() returns int language sql stable security definer set search_path = public as $$ select count(*)::int from equipment_orders $$;
grant execute on function nn(uuid, text), nn_all(), ntext(uuid), ocount() to authenticated;


-- Устройство (Ф7)
select ok(not has_function_privilege('authenticated', 'public.eq_notify_each_order()', 'execute') and not has_function_privilege('anon', 'public.eq_notify_each_order()', 'execute') and not has_function_privilege('service_role', 'public.eq_notify_each_order()', 'execute') and (select prosecdef and proconfig = array['search_path=public, pg_temp'] from pg_proc where oid = to_regprocedure('public.eq_notify_each_order()')), 'Ф7: security definer, search_path, execute закрыт');

-- Ф4: выключатель выключен — тишина
select as_user(k(13));
select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(31), 'lines', '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb), jsonb_build_object('player_id', k(32), 'lines', '[{"kit":"Носки","size":"L","quantity":1}]'::jsonb)), k(51));
select as_pg();
set constraints all immediate;
set constraints all deferred;
alter table equipment_orders disable trigger user;
update equipment_orders set created_at = created_at - interval '1 hour';
alter table equipment_orders enable trigger user;
select is(nn_all(), 0, 'Ф4: equipment.notify_each не включён: сообщений нет');

insert into club_settings (club_id, key, value) values (k(1), 'equipment.notify_each', 'on');

-- Ф1: один ребёнок через одиночную функцию: текст прежний
select as_user(k(13));
select eq_parent_create_order(k(31), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Носки","size":"L","quantity":2}]'::jsonb, null, null, k(52));
select as_pg();
set constraints all immediate;
set constraints all deferred;
alter table equipment_orders disable trigger user;
update equipment_orders set created_at = created_at - interval '1 hour';
alter table equipment_orders enable trigger user;
select is(nn(k(11), 'Новый заказ экипировки: Игровая форма M × 1, Носки L × 2'), 1, 'Ф1: один ребёнок, прежний текст без имён и счётчика');
select is(nn_all(), 2, 'Ф1: по одному сообщению каждому из двух админов');

-- Ф2, Ф3: пакет из двух детей: одно сообщение каждому админу
select as_user(k(13));
select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(31), 'lines', '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb), jsonb_build_object('player_id', k(32), 'lines', '[{"kit":"Носки","size":"L","quantity":2}]'::jsonb)), k(53));
select as_pg();
set constraints all immediate;
set constraints all deferred;
alter table equipment_orders disable trigger user;
update equipment_orders set created_at = created_at - interval '1 hour';
alter table equipment_orders enable trigger user;
select is(nn(k(11), '(2 ребёнка)'), 1, 'Ф2: админу одно сообщение на пакет из двух детей');
select is(nn(k(18), '(2 ребёнка)'), 1, 'Ф2: второму админу тоже одно');
select ok(ntext(k(11)) like '%Аня: Игровая форма M × 1; Боря: Носки L × 2%', 'Ф2: состав по детям в порядке имён, позиции с размером и количеством');
select is(nn_all(), 4, 'Ф3: всего четыре сообщения (два админа × заказ и пакет), заказы пакета не дублируют');
select is((select count(*)::int from equipment_orders where request_id in (select request_id from equipment_orders where created_at = (select max(created_at) from equipment_orders))), 2, 'Ф3: в пакете действительно два заказа с общим временем');

-- Ф6: откат пакета — сообщений нет
savepoint s1;
select as_user(k(13));
select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(31), 'lines', '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb), jsonb_build_object('player_id', k(32), 'lines', '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb)), k(54));
select as_pg();
rollback to savepoint s1;
set constraints all immediate;
set constraints all deferred;
alter table equipment_orders disable trigger user;
update equipment_orders set created_at = created_at - interval '1 hour';
alter table equipment_orders enable trigger user;
select is(nn_all(), 4, 'Ф6: откат пакета сообщений не оставил');

-- Ф5: сбой постановки не ломает пакет
create or replace function public.enqueue_notification(u uuid, k text, t text) returns void language plpgsql as $$ begin raise exception 'очередь недоступна'; end $$;
select as_user(k(13));
select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(31), 'lines', '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb), jsonb_build_object('player_id', k(32), 'lines', '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb)), k(55));
select as_pg();
set constraints all immediate;
set constraints all deferred;
alter table equipment_orders disable trigger user;
update equipment_orders set created_at = created_at - interval '1 hour';
alter table equipment_orders enable trigger user;
select is((select count(*)::int from equipment_orders where request_id is not null and created_at = (select max(created_at) from equipment_orders)), 2, 'Ф5: при сбое очереди пакет сохранён');
select is(nn_all(), 4, 'Ф5: сбой не добавил сообщений');

select * from finish();
rollback;
