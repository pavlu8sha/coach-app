-- pgTAP: #652, журнал правок админа (0249). Условия: docs/acceptance/eq-652-stage6-admin-edit-journal-2026-12-04.md (А1–А10).
begin;
create extension if not exists pgtap;
select plan(47);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты миграции создаются заново и получают их автоматически.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0249_eq_admin_edit_journal.sql

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000066' || lpad(n::text, 4, '0'))::uuid $$;
-- 6001 клуб; 6011.. пользователи; 6021 группа; 6031.. дети; 6041.. ключи
insert into clubs (id, name) values (k(6001), 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (k(6011), 966501, 'Админ', true, k(6001)),
  (k(6012), 966502, 'Тренер', false, k(6001)),
  (k(6013), 966503, 'Родитель', false, k(6001));
insert into groups (id, club_id, name, location) values (k(6021), k(6001), 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values
  (k(6031), k(6001), 'Аня', 'active', k(6021)),
  (k(6032), k(6001), 'Боря', 'active', k(6021)),
  (k(6033), k(6001), 'Вика', 'active', k(6021)),
  (k(6034), k(6001), 'Гена', 'active', k(6021));
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at) values
  (k(6031), k(6013), 'parent', 'v1', now()), (k(6032), k(6013), 'parent', 'v1', now());
insert into equipment_catalog (club_id, kit, price, valid_from) values
  (k(6001), 'Игровая форма', 150, '2026-09-01'),
  (k(6001), 'Тренировочная форма', 150, '2026-09-01'),
  (k(6001), 'Спортивный костюм', 210, '2026-09-01'),
  (k(6001), 'Дождевик', 110, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort)
  select k(6001), x, s, o from unnest(array['Игровая форма', 'Тренировочная форма', 'Спортивный костюм', 'Дождевик']) x cross join (values ('M', 1), ('L', 2)) v(s, o);
insert into club_settings (club_id, key, value) values (k(6001), 'equipment.parent_order', 'on');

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
create temp table res (k text, v jsonb);
grant all on res to authenticated;
create or replace function oi(n text) returns uuid language sql stable as $$ select trim('"' from (select v::text from res where k = n))::uuid $$;
create or replace function ord(o uuid) returns equipment_orders language sql stable security definer set search_path = public as $$ select * from equipment_orders where id = o $$;
create or replace function lid(o uuid, kt text) returns uuid language sql stable security definer set search_path = public as $$ select id from equipment_order_lines where order_id = o and kit = kt limit 1 $$;
create or replace function n_ev(o uuid, e text) returns int language sql stable security definer set search_path = public as $$ select count(*)::int from equipment_order_events where order_id = o and event = e $$;
create or replace function last_ev(o uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(e) from equipment_order_events e where order_id = o and event = 'edit' order by id desc limit 1 $$;
create or replace function n_all() returns text language sql stable security definer set search_path = public as $$
  select (select count(*) from equipment_orders)::text || '/' || (select count(*) from equipment_order_lines)::text || '/' || (select count(*) from equipment_order_events)::text $$;
grant execute on function oi(text), ord(uuid), lid(uuid, text), n_ev(uuid, text), last_ev(uuid), n_all() to authenticated;

-- Заказы создаёт администратор (eq_create_order, 0208), заказ родителя — функция этапа 4 (0238)
select as_user(k(6011));
insert into res select 'o1', to_jsonb(eq_create_order(k(6031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, 'Аня', '7', false, 'Isani', null, k(6041)));
insert into res select 'o2', to_jsonb(eq_create_order(k(6033), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(6042)));
insert into res select 'od', to_jsonb(eq_create_order(k(6034), '[{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(6045)));
select eq_add_payment(oi('od'), 50, null, 'Наличные');
select as_user(k(6013));
insert into res select 'pc', (eq_parent_create_order(k(6032), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(6043))) - 'location_missing' - 'duplicate';
select as_pg();
create or replace function oid_p() returns uuid language sql stable as $$ select ((select v from res where k = 'pc')->>'order_id')::uuid $$;

-- А7: сигнатуры, права, укрепление
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('eq_edit_order', 'eq_edit_line', 'eq_add_line', 'eq_delete_line') and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('public', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')), 4, 'А7: четыре функции: security definer, search_path пустой, execute только у authenticated');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('eq_edit_order', 'eq_edit_line', 'eq_add_line', 'eq_delete_line')), 4, 'А5: сигнатуры не размножились (по одной функции)');
select is(pg_get_function_result('eq_add_line(uuid,text,text,int)'::regprocedure), 'uuid', 'А5: eq_add_line по-прежнему возвращает uuid');
select is(pg_get_function_result('eq_edit_order(uuid,text,text,boolean,text,numeric)'::regprocedure), 'void', 'А5: eq_edit_order по-прежнему возвращает void');
select is((select count(*)::int from unnest(array['insert', 'update', 'delete']) pr where has_table_privilege('authenticated', 'public.equipment_orders', pr) or has_table_privilege('authenticated', 'public.equipment_order_lines', pr) or has_table_privilege('authenticated', 'public.equipment_order_events', pr)), 0, 'А7: прямой insert/update/delete по заказам, строкам и событиям у authenticated закрыт');

-- А1: eq_edit_order
select as_user(k(6011));
select eq_edit_order(oi('o1'), '  Аня К.  ', ' 9 ', false, ' Isani ', 260);
select as_pg();
select is(n_ev(oi('o1'), 'edit'), 1, 'А1: eq_edit_order с изменением: одно событие edit');
select is((last_ev(oi('o1'))->'data'->>'source') || '/' || (last_ev(oi('o1'))->'data'->>'op'), 'admin/edit_order', 'А1: source = admin, op = edit_order');
select is((last_ev(oi('o1'))->'data'->'before'->>'inscription') || '/' || (last_ev(oi('o1'))->'data'->'after'->>'inscription') || '/' || (last_ev(oi('o1'))->'data'->'before'->>'number') || '/' || (last_ev(oi('o1'))->'data'->'after'->>'number'), 'Аня/Аня К./7/9', 'А1: надпись и номер до и после (без пробелов по краям)');
select is((last_ev(oi('o1'))->>'created_by')::uuid, k(6011), 'А1: автор события — администратор');
select is((last_ev(oi('o1'))->>'created_by_name'), 'Админ', 'А1: имя автора');
select ok((last_ev(oi('o1'))->>'reason') is null, 'А1: reason пусто');
select is(jsonb_array_length(last_ev(oi('o1'))->'data'->'before'->'lines') || '/' || jsonb_array_length(last_ev(oi('o1'))->'data'->'after'->'lines'), '2/2', 'А1: строки до и после');
select n_all() as st1 \gset
select as_user(k(6011));
select eq_edit_order(oi('o1'), '  Аня К.  ', ' 9 ', false, 'Isani', 260);
select as_pg();
select is(n_all(), :'st1', 'А2: eq_edit_order с теми же значениями ничего не записал (ни события, ни строки)');
-- смена рассрочки, локации и итога
select as_user(k(6011));
select eq_edit_order(oi('o1'), 'Аня К.', '9', false, 'Red Garden', 300);
select as_pg();
select is(n_ev(oi('o1'), 'edit'), 2, 'А1: смена локации и итога: второе событие edit');
select is((last_ev(oi('o1'))->'data'->'before'->>'location') || '/' || (last_ev(oi('o1'))->'data'->'after'->>'location') || '/' || (last_ev(oi('o1'))->'data'->'before'->>'total') || '/' || (last_ev(oi('o1'))->'data'->'after'->>'total'), 'Isani/Red Garden/260.00/300.00', 'А1: локация и итог до и после');
select is((last_ev(oi('o1'))->'data'->'after'->>'total')::numeric, (ord(oi('o1'))).total, 'А4: итог «после» равен итогу заказа после автопересчёта');

-- А1: eq_edit_line
select as_user(k(6011));
select eq_edit_line(lid(oi('o1'), 'Игровая форма'), 'L', 1);
select as_pg();
select is(n_ev(oi('o1'), 'edit'), 3, 'А1: eq_edit_line (размер): одно событие edit');
select is((last_ev(oi('o1'))->'data'->>'op'), 'edit_line', 'А1: op = edit_line');
select is((select string_agg(x->>'size', ',' order by x->>'kit') from jsonb_array_elements(last_ev(oi('o1'))->'data'->'before'->'lines') x), 'M,M', 'А1: размеры строк до (Дождевик M, Игровая форма M)');
select is((select string_agg(x->>'size', ',' order by x->>'kit') from jsonb_array_elements(last_ev(oi('o1'))->'data'->'after'->'lines') x), 'M,L', 'А1: размеры строк после (Дождевик M, Игровая форма L)');
select n_all() as st2 \gset
select as_user(k(6011));
select eq_edit_line(lid(oi('o1'), 'Игровая форма'), 'L', 1);
select as_pg();
select is(n_all(), :'st2', 'А2: eq_edit_line с теми же значениями ничего не записал');
select as_user(k(6011));
select eq_edit_line(lid(oi('o1'), 'Игровая форма'), 'L', 2);
select as_pg();
select is(n_ev(oi('o1'), 'edit'), 4, 'А1: eq_edit_line (количество): событие edit');
select is((last_ev(oi('o1'))->'data'->'after'->>'total')::numeric, (ord(oi('o1'))).total, 'А4: итог «после» равен итогу заказа (количество изменено)');
select is((last_ev(oi('o1'))->'data'->'after'->>'total')::numeric - (last_ev(oi('o1'))->'data'->'before'->>'total')::numeric, 150::numeric, 'А4: итог вырос на цену строки');

-- А1: eq_add_line / eq_delete_line
select as_user(k(6011));
insert into res select 'al', to_jsonb(eq_add_line(oi('o1'), 'Спортивный костюм', 'M', 1));
select as_pg();
select is(n_ev(oi('o1'), 'edit'), 5, 'А1: eq_add_line: событие edit');
select is((last_ev(oi('o1'))->'data'->>'op') || '/' || jsonb_array_length(last_ev(oi('o1'))->'data'->'before'->'lines') || '/' || jsonb_array_length(last_ev(oi('o1'))->'data'->'after'->'lines'), 'add_line/2/3', 'А1: op = add_line, строк было 2, стало 3');
select as_user(k(6011));
select eq_delete_line(oi('al'));
select as_pg();
select is(n_ev(oi('o1'), 'edit'), 6, 'А1: eq_delete_line: событие edit');
select is((last_ev(oi('o1'))->'data'->>'op') || '/' || jsonb_array_length(last_ev(oi('o1'))->'data'->'before'->'lines') || '/' || jsonb_array_length(last_ev(oi('o1'))->'data'->'after'->'lines'), 'delete_line/3/2', 'А1: op = delete_line, строк было 3, стало 2');
select is((last_ev(oi('o1'))->'data'->'after'->>'total')::numeric, (ord(oi('o1'))).total, 'А4: итог «после» равен итогу заказа (удаление)');

-- А3: отказы ничего не пишут
select n_all() as st3 \gset
select as_user(k(6012));
select throws_ok($$select eq_edit_order(oi('o1'), 'Х', null, false, null, 100)$$, '42501', 'forbidden', 'А3: тренер: eq_edit_order отклонён');
select throws_ok($$select eq_edit_line(lid(oi('o1'), 'Игровая форма'), 'M', 1)$$, '42501', 'forbidden', 'А3: тренер: eq_edit_line отклонён');
select throws_ok($$select eq_add_line(oi('o1'), 'Дождевик', 'M', 1)$$, '42501', 'forbidden', 'А3: тренер: eq_add_line отклонён');
select throws_ok($$select eq_delete_line(lid(oi('o1'), 'Игровая форма'))$$, '42501', 'forbidden', 'А3: тренер: eq_delete_line отклонён');
select as_user(k(6011));
select throws_ok($$select eq_edit_line(lid(oi('o1'), 'Игровая форма'), 'L', 0)$$, '22023', 'bad quantity', 'А3: количество 0 отклонено');
select throws_ok($$select eq_add_line(oi('o1'), 'Шапка', 'M', 1)$$, '22023', 'kit not in catalog', 'А3: позиции нет в каталоге');
select throws_ok($$select eq_edit_order(oi('o1'), null, null, false, null, -5)$$, '22023', 'bad amount', 'А3: отрицательная сумма отклонена');
select throws_ok($$select eq_edit_order('00000000-0000-0000-0000-000000669999', null, null, false, null, 1)$$, 'P0002', 'order not found', 'А3: несуществующий заказ');
select as_pg();
select is(n_all(), :'st3', 'А3: после всех отказов записей не прибавилось');

-- А6: заказ родителя: админская правка пишет source = admin, родительская правка остаётся source = parent
select as_user(k(6013));
select eq_parent_edit_order(oid_p(), '[{"kit":"Игровая форма","size":"L","quantity":2}]'::jsonb, 'Боря', null);
select as_user(k(6011));
select eq_edit_order(oid_p(), 'Боря Б.', null, false, 'Isani', 300);
select as_pg();
select is((select string_agg(data->>'source', ',' order by id) from equipment_order_events where order_id = oid_p() and event = 'edit'), 'parent,admin', 'А6: события правок заказа родителя: parent, затем admin');
select as_user(k(6013));
select is((select count(*)::int from equipment_order_events), 0, 'А6: родитель журнал событий не читает');
select as_pg();

-- А12: удаление: заказ с оплатой без правок: «order has payments»; после правки админом: «order has events» (журнал привязан к заказу)
select as_user(k(6011));
select throws_ok($$select eq_delete_order(oi('od'))$$, '22023', 'order has payments', 'А12: заказ с оплатой без правок: order has payments');
select eq_edit_order(oi('od'), 'правка', null, false, 'Isani', 110);
select throws_ok($$select eq_delete_order(oi('od'))$$, '22023', 'order has events', 'А12: после правки админом заказ не удаляется: order has events');
select as_pg();
select is(n_ev(oi('od'), 'edit'), 1, 'А12: правка записана в журнал');

-- А4: двойник комплекта: итог «после» совпадает с фактическим итогом при скидке комплекта
update equipment_orders set ordered_on = current_date - 10 where id = oi('o2');
select as_user(k(6011));
select eq_add_payment(oi('o2'), 100, null, 'Наличные');
insert into res select 'o3', to_jsonb(eq_create_order(k(6033), '[{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(6044)));
select eq_add_line(oi('o3'), 'Спортивный костюм', 'M', 1);
select as_pg();
select is((last_ev(oi('o3'))->'data'->'after'->>'total')::numeric, (ord(oi('o3'))).total, 'А4: комплект: итог «после» равен итогу заказа с учётом скидки');
select is((last_ev(oi('o3'))->'data'->'before'->>'total')::numeric <> (last_ev(oi('o3'))->'data'->'after'->>'total')::numeric, true, 'А4: итог изменился');

-- А9: повторное применение
\i db/migrations/0249_eq_admin_edit_journal.sql
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('eq_edit_order', 'eq_edit_line', 'eq_add_line', 'eq_delete_line')), 4, 'А9: повторное применение без ошибок и без дублей функций');
select as_user(k(6011));
select eq_edit_order(oi('o2'), 'После повторного применения', null, false, 'Isani', 260);
select as_pg();
select is(n_ev(oi('o2'), 'edit'), 1, 'А9: после повторного применения функции работают и пишут событие');

select * from finish();
rollback;
