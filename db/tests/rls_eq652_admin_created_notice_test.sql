-- pgTAP: #652, сообщение родителю «заказ оформлен клубом» (0266). Условия: docs/acceptance/eq-652-admin-created-notice-2026-12-10.md (С1–С10).
begin;
create extension if not exists pgtap;
select plan(17);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0260_eq_parent_notify.sql
\i db/migrations/0266_eq_admin_created_notice.sql

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000065' || lpad(n::text, 4, '0'))::uuid $$;
insert into clubs (id, name) values (k(1), 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (k(11), 965001, 'Админ Секретный', true, k(1)),
  (k(12), 965002, 'Тренер', false, k(1)),
  (k(13), 965003, 'Родитель 1', false, k(1)),
  (k(14), 965004, 'Родитель 2', false, k(1)),
  (k(15), 965005, 'Родитель с отзывом', false, k(1)),
  (k(16), 965006, 'Посторонний родитель', false, k(1)),
  (k(17), 965007, 'Родитель без уведомлений', false, k(1));
update users set notifications_enabled = false where id = k(17);
insert into groups (id, club_id, name, location) values (k(21), k(1), 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values
  (k(31), k(1), 'Аня', 'active', k(21)),
  (k(33), k(1), 'Чужой ребёнок', 'active', k(21));
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at, consent_revoked_at) values
  (k(31), k(13), 'parent', 'v1', now(), null),
  (k(31), k(14), 'parent', 'v1', now(), null),
  (k(31), k(15), 'parent', 'v1', now(), now()),
  (k(31), k(17), 'parent', 'v1', now(), null),
  (k(33), k(16), 'parent', 'v1', now(), null);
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
  select count(*)::int from notifications where user_id = u and kind = 'eq_order_parent' and text like '%' || sub || '%' $$;
create or replace function nn_all() returns int language sql stable security definer set search_path = public as $$ select count(*)::int from notifications where kind = 'eq_order_parent' $$;
create or replace function ntext(u uuid) returns text language sql stable security definer set search_path = public as $$ select string_agg(text, ' | ' order by created_at, id) from notifications where user_id = u and kind = 'eq_order_parent' $$;
create or replace function ocount() returns int language sql stable security definer set search_path = public as $$ select count(*)::int from equipment_orders $$;
grant execute on function nn(uuid, text), nn_all(), ntext(uuid), ocount() to authenticated;

-- Устройство триггера и права (С7)
select is((select count(*)::int from pg_trigger where tgname = 'equipment_admin_created_notice' and tgconstraint <> 0 and tgdeferrable and tginitdeferred), 1, 'С1: триггер отложенный (срабатывает при фиксации, когда строки заказа уже записаны)');
select ok(not has_function_privilege('authenticated', 'public.eq_notify_parent_created()', 'execute') and not has_function_privilege('anon', 'public.eq_notify_parent_created()', 'execute') and not has_function_privilege('service_role', 'public.eq_notify_parent_created()', 'execute'), 'С7: функция триггера закрыта для authenticated, anon и service_role');
select ok((select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = to_regprocedure('public.eq_notify_parent_created()')), 'С7: security definer, search_path пустой');

-- С2: выключатель выключен — тишина
select as_user(k(11));
select eq_create_order(k(31), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(41));
select as_pg();
set constraints all immediate;
set constraints all deferred;
select is(nn_all(), 0, 'С2: выключатель equipment.notify_parent не включён: сообщений нет');

-- Включено: заказ администратора
insert into club_settings (club_id, key, value) values (k(1), 'equipment.notify_parent', 'on');
select as_user(k(11));
select eq_create_order(k(31), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Носки","size":"L","quantity":2}]'::jsonb, 'Секретная надпись', '7', false, 'Isani', null, k(42));
select as_pg();
set constraints all immediate;
set constraints all deferred;
select is(nn(k(13), 'оформлен клубом'), 1, 'С1: родитель получил сообщение «оформлен клубом»');
select is(nn(k(14), 'оформлен клубом'), 1, 'С1: второй опекун тоже получил');
select ok(ntext(k(13)) like '%Аня%' and ntext(k(13)) like '%Игровая форма M%' and ntext(k(13)) like '%Носки L ×2%', 'С1: в тексте имя ребёнка и состав с размером и количеством');
select ok(ntext(k(13)) !~ '(150|20|340|Секретн|Админ)', 'С1: без сумм, надписи и имён сотрудников');
select is(nn(k(15)) + nn(k(17)) + nn(k(16)) + nn(k(12)), 0, 'С2: отозвавший, без уведомлений, посторонний и тренер не получили');
select is(nn_all(), 2, 'С1: всего два сообщения (два опекуна), по одному на заказ');

-- С4: повтор того же ключа не создаёт заказа и не добавляет сообщений
select as_user(k(11));
select eq_create_order(k(31), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Носки","size":"L","quantity":2}]'::jsonb, 'Секретная надпись', '7', false, 'Isani', null, k(42));
select as_pg();
set constraints all immediate;
set constraints all deferred;
select is(nn_all(), 2, 'С4: повтор с тем же ключом сообщений не добавил');

-- С3: заказ родителя, вставка без пользователя
select as_user(k(13));
select eq_parent_create_order(k(31), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, k(43));
select as_pg();
set constraints all immediate;
set constraints all deferred;
select is(nn(k(14), 'оформлен клубом'), 1, 'С3: заказ родителя «оформлен клубом» не порождает');
insert into equipment_orders (club_id, player_id, ordered_on, total, paid) values (k(1), k(31), current_date, 0, 0);
set constraints all immediate;
set constraints all deferred;
select is(nn(k(13), 'оформлен клубом'), 1, 'С3: вставка без пользователя (SQL Editor) сообщения не порождает');

-- С6: откат создания — сообщения нет
savepoint s1;
select as_user(k(11));
select eq_create_order(k(31), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(44));
select as_pg();
rollback to savepoint s1;
set constraints all immediate;
set constraints all deferred;
select is(nn(k(13), 'оформлен клубом'), 1, 'С6: откат создания заказа сообщения не оставил');

-- С5: сбой постановки не ломает заказ
create or replace function public.eq_notify_parent_send(o uuid, what text, actor uuid, with_lines boolean) returns void
language plpgsql security definer set search_path = '' as $$ begin raise exception 'очередь недоступна'; end $$;
select as_user(k(11));
select eq_create_order(k(31), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(45));
select as_pg();
set constraints all immediate;
set constraints all deferred;
select is((select count(*)::int from equipment_orders where request_id = k(45)), 1, 'С5: при сбое постановки заказ сохранён');
select is(nn(k(13), 'оформлен клубом'), 1, 'С5: сбой не добавил сообщений и не уронил операцию');

-- С8: повторное применение
\i db/migrations/0266_eq_admin_created_notice.sql
select is((select count(*)::int from pg_trigger where tgname = 'equipment_admin_created_notice' and not tgisinternal), 1, 'С8: повторное применение не дублирует триггер');

select * from finish();
rollback;
