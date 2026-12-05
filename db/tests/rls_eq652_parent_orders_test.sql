-- pgTAP: #652, безопасный вид заказов экипировки для родителя (0255). Условия: docs/acceptance/eq-652-stage7-parent-orders-history-2026-12-05.md (Р1–Р10).
begin;
create extension if not exists pgtap;
select plan(56);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: объект миграции создаётся заново и получает их автоматически.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists eq_parent_orders(uuid);
\i db/migrations/0255_eq_parent_orders.sql

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000067' || lpad(n::text, 4, '0'))::uuid $$;
-- 7001-7002 клубы; 7011.. пользователи; 7021.. группы; 7031.. дети; 7041.. ключи
insert into clubs (id, name) values (k(7001), 'Клуб'), (k(7002), 'Чужой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (k(7011), 967001, 'Админ Секретный', true, k(7001)),
  (k(7012), 967002, 'Тренер Секретный', false, k(7001)),
  (k(7013), 967003, 'Родитель Первый', false, k(7001)),
  (k(7014), 967004, 'Родитель Второй', false, k(7001)),
  (k(7015), 967005, 'Родитель с отзывом', false, k(7001)),
  (k(7016), 967006, 'Родитель другого клуба', false, k(7002)),
  (k(7017), 967007, 'Родитель без детей', false, k(7001));
insert into groups (id, club_id, name, location) values (k(7021), k(7001), 'U9', 'Isani'), (k(7022), k(7002), 'U9 чужой', 'Другая площадка');
insert into players (id, club_id, full_name, status, group_id) values
  (k(7031), k(7001), 'Аня', 'active', k(7021)),
  (k(7032), k(7001), 'Боря', 'active', k(7021)),
  (k(7033), k(7001), 'Вика', 'active', k(7021)),
  (k(7034), k(7001), 'Гена', 'active', k(7021)),
  (k(7035), k(7002), 'Ребёнок другого клуба', 'active', k(7022));
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at, consent_revoked_at) values
  (k(7031), k(7013), 'parent', 'v1', now(), null),
  (k(7031), k(7014), 'parent', 'v1', now(), null),
  (k(7032), k(7013), 'parent', 'v1', now(), null),
  (k(7033), k(7014), 'parent', 'v1', now(), null),
  (k(7034), k(7015), 'parent', 'v1', now(), now()),
  (k(7035), k(7016), 'parent', 'v1', now(), null);
insert into equipment_catalog (club_id, kit, price, valid_from) values
  (k(7001), 'Игровая форма', 150, '2026-09-01'),
  (k(7001), 'Дождевик', 110, '2026-09-01'),
  (k(7001), 'Носки', 20, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort)
  select k(7001), x, s, o from unnest(array['Игровая форма', 'Дождевик']) x cross join (values ('M', 1), ('L', 2)) v(s, o);
insert into club_settings (club_id, key, value) values (k(7001), 'equipment.parent_order', 'on');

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
create or replace function as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
end $$;
create temp table res (k text, v jsonb);
grant all on res to authenticated;
create or replace function ord(o uuid) returns equipment_orders language sql stable security definer set search_path = public as $$ select * from equipment_orders where id = o $$;
create or replace function n_all() returns text language sql stable security definer set search_path = public as $$
  select (select count(*) from equipment_orders)::text || '/' || (select count(*) from equipment_order_lines)::text || '/' || (select count(*) from equipment_order_events)::text || '/' || (select count(*) from equipment_order_status_history)::text || '/' || (select count(*) from service_payments)::text $$;
grant execute on function ord(uuid), n_all() to authenticated;
create or replace function oi(n text) returns uuid language sql stable as $$
  select case when (select v from res where k = n) ? 'order_id' then ((select v from res where k = n)->>'order_id')::uuid else trim('"' from (select v::text from res where k = n))::uuid end $$;
create or replace function rv(n text) returns jsonb language sql stable as $$ select v from res where k = n $$;
-- заказ в ответе по id: объект
create or replace function oo(n text, o uuid) returns jsonb language sql stable as $$
  select e from jsonb_array_elements((select v from res where k = n)->'orders') e where (e->>'id')::uuid = o $$;
create or replace function ks(j jsonb) returns text language sql immutable as $$ select string_agg(x, ',' order by x) from jsonb_object_keys(j) x $$;

-- Заказы: родитель 1 (дети А и Б) и администратор
select as_user(k(7013));
insert into res select 'oA', eq_parent_create_order(k(7031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb, 'Аня', '7', k(7041));
insert into res select 'oB', eq_parent_create_order(k(7032), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(7042));
insert into res select 'oC', eq_parent_create_order(k(7032), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null, k(7043));
insert into res select 'oP', eq_parent_create_order(k(7032), '[{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, null, null, k(7044));
select as_user(k(7011));
insert into res select 'oAdm', to_jsonb(eq_create_order(k(7031), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(7045)));
select as_pg();
-- заказы вне видимости родителя 1 (прямая вставка владельцем): отозванное согласие и чужой клуб
insert into equipment_orders (id, club_id, player_id, ordered_on, source, status, total, paid, location)
  values (k(7051), k(7001), k(7034), '2026-12-01', 'admin', 'new', 20, 0, 'Isani'), (k(7052), k(7002), k(7035), '2026-12-01', 'admin', 'new', 20, 0, 'Другая площадка');
insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values (k(7051), 'Носки', 'M', 1, 20), (k(7052), 'Носки', 'M', 1, 20);

-- Состояния: принят (оБ), отменён родителем (оС), оплата + отмена + возврат (оП), правка родителем (оА), правка админом (оАдм)
select as_user(k(7011));
select eq_set_order_status(oi('oB'), 'accepted');
select eq_add_payment(oi('oP'), 50, null, 'Наличные');
select eq_cancel_order(oi('oP'), 'Передумали');
select eq_refund(oi('oP'), 30, null, 'Наличные', 'возврат', null);
select eq_edit_order(oi('oAdm'), 'Надпись клуба', null, false, 'Isani', (select total from ord(oi('oAdm'))));
select as_user(k(7013));
select eq_parent_cancel_order(oi('oC'), 'Не подошёл размер');
select eq_parent_edit_order(oi('oA'), '[{"kit":"Игровая форма","size":"L","quantity":1},{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb, 'Аня', '9');
select as_pg();
-- служебные события и «входящий остаток» не должны попадать в ответ родителю
insert into equipment_order_events (order_id, event, data, created_by_name) values
  (oi('oA'), 'forfeit', '{"x":1}'::jsonb, 'Админ Секретный'), (oi('oA'), 'sewing_mark', '{"x":1}'::jsonb, 'Админ Секретный'), (oi('oA'), 'recalc', '{"x":1}'::jsonb, 'Админ Секретный');
set local session_replication_role = replica;
insert into service_payments (kind, ref_id, player_id, amount, paid_on, op, note) values ('equipment', oi('oAdm'), k(7031), 10, '2026-12-01', 'opening_balance', 'секретная заметка');
set local session_replication_role = origin;

-- Р8: сигнатура, права, укрепление
select ok(to_regprocedure('public.eq_parent_orders(uuid)') is not null, 'Р8: eq_parent_orders(uuid) есть');
select ok(has_function_privilege('authenticated', 'eq_parent_orders(uuid)', 'execute') and not has_function_privilege('anon', 'eq_parent_orders(uuid)', 'execute') and not has_function_privilege('service_role', 'eq_parent_orders(uuid)', 'execute') and not has_function_privilege('public', 'eq_parent_orders(uuid)', 'execute'), 'Р8: execute только у authenticated (база с привилегиями по умолчанию Supabase)');
select is((select count(*)::int from pg_proc p where p.oid = to_regprocedure('public.eq_parent_orders(uuid)') and p.prosecdef and p.proconfig = array['search_path=""'] and p.provolatile = 's'), 1, 'Р8, Р7: security definer, search_path пусто, stable');
select is((select count(*)::int from pg_proc p cross join lateral aclexplode(p.proacl) a
            where p.oid = to_regprocedure('public.eq_parent_orders(uuid)') and a.privilege_type = 'EXECUTE'
              and a.grantee not in (p.proowner, (select oid from pg_roles where rolname = 'authenticated'))), 0, 'Р8: других получателей execute нет (кроме владельца)');

-- Р1: вход без пользователя
select as_anon();
select throws_ok($$select eq_parent_orders(null)$$, '42501', null, 'Р1: без пользователя 42501');
select as_pg();

-- Родитель 1
select as_user(k(7013));
insert into res select 'p1', eq_parent_orders(null);
insert into res select 'p1a', eq_parent_orders(k(7031));
insert into res select 'p1b', eq_parent_orders(k(7032));
select as_pg();
select is(ks(rv('p1')), 'enabled,orders', 'Р2: верхний уровень: только enabled и orders');
select is((rv('p1')->>'enabled')::boolean, true, 'Р5: enabled = true при включённом выключателе');
select is(jsonb_array_length(rv('p1')->'orders'), 5, 'Р1, Р4: родитель 1 видит 5 заказов своих детей (оА, оАдм, оБ, оС, оП)');
select is((select count(*)::int from jsonb_array_elements(rv('p1')->'orders') e where (e->>'id')::uuid in (k(7051), k(7052))), 0, 'Р1: заказы чужих детей и другого клуба не попадают');
select is(ks(oo('p1', oi('oA'))), 'bundle_adjustment,can_edit,cancel_reason,created_at,due,events,id,inscription,lines,location,number,ordered_on,paid,payments,player_id,player_name,source,status,statuses,total', 'Р2, Р3: точный набор ключей заказа');
select is(ks((oo('p1', oi('oA'))->'lines'->0)), 'kit,quantity,size,unit_price', 'Р2: точный набор ключей строки');
select is(ks((oo('p1', oi('oB'))->'statuses'->0)), 'at,status', 'Р2: точный набор ключей смены статуса');
select is(ks((oo('p1', oi('oC'))->'events'->0)), 'at,by,event,reason', 'Р2: точный набор ключей события');
select is(ks((oo('p1', oi('oP'))->'payments'->0)), 'amount,op,paid_on', 'Р2: точный набор ключей платежа');
select ok(rv('p1')::text not like '%Секретн%' and rv('p1')::text not like '%Родитель Первый%' and rv('p1')::text not like '%секретная заметка%', 'Р3: имён сотрудников, родителей и примечаний в ответе нет');
select ok(rv('p1')::text not like '%' || k(7011)::text || '%' and rv('p1')::text not like '%' || k(7012)::text || '%' and rv('p1')::text not like '%' || k(7013)::text || '%', 'Р3: идентификаторов пользователей в ответе нет');
select ok(rv('p1')::text !~ '(created_by|cancelled_by|restored_by|request_id|changed_by|recorded_by|discount_forfeited|discount_state|manual_adjustment|method|note)', 'Р3: служебных ключей в ответе нет');
select is(oo('p1', oi('oA'))->>'player_name', 'Аня', 'Р2: имя ребёнка');
select is(oo('p1', oi('oA'))->>'inscription', 'Аня', 'Р2: надпись');
select is(oo('p1', oi('oA'))->>'number', '9', 'Р2: номер после правки родителем');
select is(oo('p1', oi('oA'))->>'location', 'Isani', 'Р2: площадка по группе ребёнка');
select is(oo('p1', oi('oA'))->>'source', 'parent', 'Р2: источник заказа');
select is(jsonb_array_length(oo('p1', oi('oA'))->'lines'), 2, 'Р2: две строки состава');
select is((oo('p1', oi('oA'))->>'total')::numeric, (select total from ord(oi('oA'))), 'Р2: итог совпадает с заказом');
select is((oo('p1', oi('oA'))->>'due')::numeric, (select total - paid from ord(oi('oA'))), 'Р2: остаток = итог минус оплата');
select is(oo('p1', oi('oAdm'))->>'source', 'admin', 'Р4: заказ администратора своего ребёнка виден');
select is(oo('p1', oi('oB'))->>'status', 'accepted', 'Р4: принятый заказ');
select is(jsonb_path_query_array(oo('p1', oi('oB'))->'statuses', '$[*].status'), '["new","accepted"]'::jsonb, 'Р2: история статусов принятого заказа (создание и принятие)');
select is(oo('p1', oi('oC'))->>'status', 'cancelled', 'Р4: отменённый заказ виден (AC-20)');
select is(oo('p1', oi('oC'))->>'cancel_reason', 'Не подошёл размер', 'Р2: причина отмены');
select is(jsonb_path_query_array(oo('p1', oi('oC'))->'events', '$[*].by'), '["parent"]'::jsonb, 'Р2: отмену сделал родитель');
select is(jsonb_path_query_array(oo('p1', oi('oA'))->'events', '$[*].event'), '["edit"]'::jsonb, 'Р3: у оА только событие правки (forfeit, sewing_mark, recalc скрыты)');
select is(jsonb_path_query_array(oo('p1', oi('oAdm'))->'events', '$[*].by'), '["club"]'::jsonb, 'Р2: правка администратора помечена «клуб»');
select is(jsonb_array_length(oo('p1', oi('oAdm'))->'payments'), 0, 'Р3: «входящий остаток» (opening_balance) не показывается');
select is(oo('p1', oi('oP'))->>'status', 'cancelled', 'Р4: отменённый заказ с оплатой виден');
select is(jsonb_path_query_array(oo('p1', oi('oP'))->'payments', '$[*].op'), '["payment","refund"]'::jsonb, 'Р4: оплата и возврат отдельными операциями (AC-19)');
select is((oo('p1', oi('oP'))->>'paid')::numeric, 20::numeric, 'Р4: оплачено 50 - 30 = 20');

-- Р5: can_edit
select is(oo('p1', oi('oA'))->>'can_edit', 'true', 'Р5: новый заказ родителя без оплат можно править');
select is((select count(*)::int from jsonb_array_elements(rv('p1')->'orders') e where e->>'can_edit' = 'true'), 1, 'Р5: правка возможна ровно у одного заказа (оА)');

-- Р6: параметр p и изоляция
select is(jsonb_array_length(rv('p1a')->'orders'), 2, 'Р6: p = ребёнок А: два заказа (оА, оАдм)');
select is(jsonb_array_length(rv('p1b')->'orders'), 3, 'Р6: p = ребёнок Б: три заказа (оБ, оС, оП)');
select as_user(k(7013));
select throws_ok(format($$select eq_parent_orders(%L)$$, k(7035)), '42501', 'forbidden', 'Р1: p чужого ребёнка: forbidden');
select throws_ok(format($$select eq_parent_orders(%L)$$, k(7099)), '42501', 'forbidden', 'Р1: p несуществующий: тот же forbidden');
select throws_ok(format($$select eq_parent_orders(%L)$$, k(7033)), '42501', 'forbidden', 'Р1: p ребёнок другого родителя: forbidden');
select as_pg();

-- Другие пользователи
select as_user(k(7014));
insert into res select 'p2', eq_parent_orders(null);
select as_user(k(7015));
insert into res select 'p3', eq_parent_orders(null);
select as_user(k(7016));
insert into res select 'p4', eq_parent_orders(null);
select as_user(k(7017));
insert into res select 'p5', eq_parent_orders(null);
select as_user(k(7011));
insert into res select 'adm', eq_parent_orders(null);
select as_user(k(7012));
insert into res select 'coach', eq_parent_orders(null);
select as_pg();
select is(jsonb_array_length(rv('p2')->'orders'), 2, 'Р6: родитель 2 видит заказы ребёнка А (оА, оАдм), заказов Б нет');
select is(jsonb_array_length(rv('p3')->'orders'), 0, 'Р1: отозванное согласие: заказов нет');
select is(jsonb_array_length(rv('p4')->'orders'), 1, 'Р1: родитель другого клуба видит только свой заказ');
select is(jsonb_array_length(rv('p5')->'orders'), 0, 'Р1: родитель без детей: пусто, ошибки нет');
select is(jsonb_array_length(rv('adm')->'orders') + jsonb_array_length(rv('coach')->'orders'), 0, 'Р1: администратор и тренер без связи с ребёнком заказов не получают');
select as_user(k(7015));
select throws_ok(format($$select eq_parent_orders(%L)$$, k(7034)), '42501', 'forbidden', 'Р1: p ребёнка с отозванным согласием: forbidden');
select as_pg();

-- Р7: только чтение и повтор
select as_user(k(7013));
insert into res select 'before', to_jsonb(n_all());
insert into res select 'p1again', eq_parent_orders(null);
insert into res select 'after', to_jsonb(n_all());
select as_pg();
select is(rv('before'), rv('after'), 'Р7: вызов ничего не записал');
select is(rv('p1again'), rv('p1'), 'Р7: повторный вызов даёт тот же ответ');

-- Р5: выключатель
update club_settings set value = 'off' where club_id = k(7001) and key = 'equipment.parent_order';
select as_user(k(7013));
insert into res select 'off', eq_parent_orders(null);
select as_pg();
select is((rv('off')->>'enabled')::boolean, false, 'Р5: выключатель off: enabled = false');
select is((select count(*)::int from jsonb_array_elements(rv('off')->'orders') e where e->>'can_edit' = 'true'), 0, 'Р5: выключатель off: can_edit нигде не истина');
delete from club_settings where club_id = k(7001) and key = 'equipment.parent_order';
select as_user(k(7013));
insert into res select 'nosetting', eq_parent_orders(null);
select as_pg();
select is((rv('nosetting')->>'enabled')::boolean, false, 'Р5: без строки настройки приём выключен');
select is(jsonb_array_length(rv('nosetting')->'orders'), 5, 'Р4: история остаётся видимой при выключенном приёме');

select * from finish();
rollback;
