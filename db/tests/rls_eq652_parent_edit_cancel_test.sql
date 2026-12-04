-- pgTAP: #652, правка и отмена заказа родителем (0245). Условия: docs/acceptance/eq-652-stage5-parent-edit-cancel-2026-12-04.md (П1–П13).
begin;
create extension if not exists pgtap;
select plan(94);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты миграции создаются заново и получают их автоматически.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists eq_parent_edit_order(uuid, jsonb, text, text), eq_parent_cancel_order(uuid, text);
\i db/migrations/0245_eq_parent_edit_cancel.sql

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000065' || lpad(n::text, 4, '0'))::uuid $$;
-- 5001-5002 клубы; 5011.. пользователи; 5021.. группы; 5031.. дети; 5041.. ключи
insert into clubs (id, name) values (k(5001), 'Клуб'), (k(5002), 'Чужой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (k(5011), 965501, 'Админ', true, k(5001)),
  (k(5012), 965502, 'Тренер', false, k(5001)),
  (k(5013), 965503, 'Родитель 1', false, k(5001)),
  (k(5014), 965504, 'Родитель 2', false, k(5001)),
  (k(5015), 965505, 'Родитель с отзывом', false, k(5001)),
  (k(5016), 965506, 'Родитель другого клуба', false, k(5002));
insert into groups (id, club_id, name, location) values (k(5021), k(5001), 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values
  (k(5031), k(5001), 'Аня', 'active', k(5021)),
  (k(5032), k(5001), 'Боря', 'active', k(5021)),
  (k(5033), k(5001), 'Вика', 'active', k(5021)),
  (k(5034), k(5001), 'Гена', 'active', k(5021)),
  (k(5035), k(5001), 'Дима', 'active', k(5021)),
  (k(5036), k(5001), 'Женя', 'active', k(5021)),
  (k(5037), k(5001), 'Зоя', 'active', k(5021)),
  (k(5038), k(5001), 'Близнец админа', 'active', k(5021)),
  (k(5039), k(5002), 'Ребёнок другого клуба', 'active', null);
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at, consent_revoked_at) values
  (k(5031), k(5013), 'parent', 'v1', now(), null),
  (k(5031), k(5014), 'parent', 'v1', now(), null),
  (k(5032), k(5013), 'parent', 'v1', now(), null),
  (k(5033), k(5013), 'parent', 'v1', now(), null),
  (k(5034), k(5013), 'parent', 'v1', now(), null),
  (k(5035), k(5013), 'parent', 'v1', now(), null),
  (k(5036), k(5013), 'parent', 'v1', now(), null),
  (k(5037), k(5013), 'parent', 'v1', now(), null),
  (k(5037), k(5015), 'parent', 'v1', now(), now()),
  (k(5039), k(5016), 'parent', 'v1', now(), null);
insert into equipment_catalog (club_id, kit, price, valid_from) values
  (k(5001), 'Игровая форма', 150, '2026-09-01'),
  (k(5001), 'Тренировочная форма', 150, '2026-09-01'),
  (k(5001), 'Спортивный костюм', 210, '2026-09-01'),
  (k(5001), 'Дождевик', 110, '2026-09-01'),
  (k(5001), 'Носки', 20, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort)
  select k(5001), x, s, o from unnest(array['Игровая форма', 'Тренировочная форма', 'Спортивный костюм', 'Дождевик']) x cross join (values ('M', 1), ('L', 2)) v(s, o);
insert into club_settings (club_id, key, value) values (k(5001), 'equipment.parent_order', 'on');
insert into players (id, club_id, full_name, status, group_id) values (k(5061), k(5001), 'Лёва', 'active', k(5021)), (k(5062), k(5001), 'Маша', 'active', k(5021)), (k(5065), k(5001), 'Нина', 'active', k(5021));
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at) values (k(5061), k(5013), 'parent', 'v1', now()), (k(5062), k(5013), 'parent', 'v1', now()), (k(5065), k(5013), 'parent', 'v1', now());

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
create or replace function lines_of(o uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce(string_agg(kit || '/' || coalesce(size, '-') || '/' || quantity || '/' || unit_price, ';' order by kit, size), '') from equipment_order_lines where order_id = o $$;
create or replace function n_ev(o uuid, e text) returns int language sql stable security definer set search_path = public as $$ select count(*)::int from equipment_order_events where order_id = o and event = e $$;
create or replace function n_all() returns text language sql stable security definer set search_path = public as $$
  select (select count(*) from equipment_orders)::text || '/' || (select count(*) from equipment_order_lines)::text || '/' || (select count(*) from equipment_order_events)::text || '/' || (select count(*) from equipment_order_status_history)::text $$;
grant execute on function ord(uuid), lines_of(uuid), n_ev(uuid, text), n_all() to authenticated;

-- Заказы для проверок создаёт родитель этапа 4 (функции 0238)
select as_user(k(5013));
insert into res select 'o1', eq_parent_create_order(k(5031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb, 'Аня', '7', k(5041));
insert into res select 'o2', eq_parent_create_order(k(5032), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(5042));
insert into res select 'o3', eq_parent_create_order(k(5033), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(5043));
insert into res select 'o4', eq_parent_create_order(k(5034), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(5044));
insert into res select 'o5', eq_parent_create_order(k(5035), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(5045));
insert into res select 'o6', eq_parent_create_order(k(5036), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(5046));
insert into res select 'o7', eq_parent_create_order(k(5037), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(5047));
insert into res select 'o8', eq_parent_create_order(k(5061), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(5063));
insert into res select 'o9', eq_parent_create_order(k(5062), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(5064));
insert into res select 'o10', eq_parent_create_order(k(5065), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(5066));
select as_user(k(5011));
-- заказ администратора (источник admin) для проверки «родитель его не правит»
insert into res select 'adm', to_jsonb(eq_create_order(k(5031), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(5048)));
select as_pg();
create or replace function oi(n text) returns uuid language sql stable as $$ select case when (select v from res where k = n) ? 'order_id' then ((select v from res where k = n)->>'order_id')::uuid else trim('"' from (select v::text from res where k = n))::uuid end $$;

-- П10: сигнатуры, права, укрепление
select ok(to_regprocedure('public.eq_parent_edit_order(uuid,jsonb,text,text)') is not null, 'П1: eq_parent_edit_order есть');
select ok(to_regprocedure('public.eq_parent_cancel_order(uuid,text)') is not null, 'П9: eq_parent_cancel_order есть');
select ok(has_function_privilege('authenticated', 'eq_parent_edit_order(uuid,jsonb,text,text)', 'execute') and not has_function_privilege('anon', 'eq_parent_edit_order(uuid,jsonb,text,text)', 'execute') and not has_function_privilege('service_role', 'eq_parent_edit_order(uuid,jsonb,text,text)', 'execute'), 'П10: eq_parent_edit_order: только authenticated');
select ok(has_function_privilege('authenticated', 'eq_parent_cancel_order(uuid,text)', 'execute') and not has_function_privilege('anon', 'eq_parent_cancel_order(uuid,text)', 'execute') and not has_function_privilege('service_role', 'eq_parent_cancel_order(uuid,text)', 'execute'), 'П10: eq_parent_cancel_order: только authenticated');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('eq_parent_edit_order', 'eq_parent_cancel_order') and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('public', p.oid, 'execute')), 2, 'П10: security definer, search_path пустой, PUBLIC без права');
select is((select count(*)::int from unnest(array['insert', 'update', 'delete']) pr where has_table_privilege('authenticated', 'public.equipment_orders', pr) or has_table_privilege('authenticated', 'public.equipment_order_lines', pr) or has_table_privilege('authenticated', 'public.equipment_order_events', pr)), 0, 'П10: прямой insert/update/delete по заказам, строкам и событиям у authenticated закрыт');
select lives_ok($$insert into equipment_order_events (order_id, event, data) values (oi('adm'), 'edit', '{}'::jsonb)$$, 'П8: ограничение событий принимает edit');
select throws_ok($$insert into equipment_order_events (order_id, event, data) values (oi('adm'), 'bogus', '{}'::jsonb)$$, '23514', null, 'П8: произвольное событие по-прежнему отклоняется');
delete from equipment_order_events where false;

-- П4: выключатель
update club_settings set value = 'off' where club_id = k(5001) and key = 'equipment.parent_order';
select n_all() as st0 \gset
select as_user(k(5013));
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '55000', 'parent order disabled', 'П4: правка при выключенном приёме отклонена');
select throws_ok($$select eq_parent_cancel_order(oi('o2'), null)$$, '55000', 'parent order disabled', 'П4: отмена при выключенном приёме отклонена');
select as_pg();
select is(n_all(), :'st0', 'П4: после отказов записей не прибавилось');
update club_settings set value = 'ON' where club_id = k(5001) and key = 'equipment.parent_order';

-- П2: доступ
select as_user(k(5011));
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '42501', 'forbidden', 'П2: администратор без связи не обходит (правка)');
select throws_ok($$select eq_parent_cancel_order(oi('o2'), null)$$, '42501', 'forbidden', 'П2: администратор без связи не обходит (отмена)');
select as_user(k(5012));
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '42501', 'forbidden', 'П2: тренер отклонён');
select as_user(k(5014));
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '42501', 'forbidden', 'П2: чужой родитель отклонён (правка)');
select throws_ok($$select eq_parent_cancel_order(oi('o2'), null)$$, '42501', 'forbidden', 'П2: чужой родитель отклонён (отмена)');
select as_user(k(5015));
select throws_ok($$select eq_parent_edit_order(oi('o7'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '42501', 'forbidden', 'П2: отозванная связь отклонена');
select as_user(k(5016));
select throws_ok($$select eq_parent_edit_order(oi('o1'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '42501', 'forbidden', 'П2: родитель другого клуба отклонён');
select as_user(k(5013));
select throws_ok($$select eq_parent_edit_order('00000000-0000-0000-0000-000000659999', '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '42501', 'forbidden', 'П2: несуществующий заказ отвечает как чужой');
select throws_ok($$select eq_parent_edit_order(oi('adm'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '42501', 'forbidden', 'П2: заказ администратора родитель не правит');
select throws_ok($$select eq_parent_cancel_order(oi('adm'), null)$$, '42501', 'forbidden', 'П2: заказ администратора родитель не отменяет');
select as_anon();
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '42501', 'forbidden', 'П2: без пользователя отклонён');
select as_pg();
select is(n_all(), :'st0', 'П2: после всех отказов записей не прибавилось');

-- П1, П6, П8: правка
select as_user(k(5013));
insert into res select 'e1', eq_parent_edit_order(oi('o1'), '[{"kit":"Игровая форма","size":"L","quantity":2},{"kit":"Спортивный костюм","size":"M","quantity":1}]'::jsonb, '  Аня К.  ', ' 9 ');
select as_pg();
select is((select v->>'changed' from res where k = 'e1'), 'true', 'П1: changed = true');
select is(lines_of(oi('o1')), 'Игровая форма/L/2/150.00;Спортивный костюм/M/1/210.00', 'П1/П6: состав заменён, у оставшейся позиции цена прежняя, у новой каталожная');
select is((ord(oi('o1'))).inscription || '/' || (ord(oi('o1'))).number, 'Аня К./9', 'П1: надпись и номер обновлены без пробелов по краям');
select is((ord(oi('o1'))).total, 510::numeric, 'П1: итог 2×150 + 210 = 510');
select is((select (v->>'total')::numeric from res where k = 'e1'), 510::numeric, 'П1: итог в ответе');
select is((ord(oi('o1'))).status || '/' || (ord(oi('o1'))).source || '/' || (ord(oi('o1'))).paid::text, 'new/parent/0.00', 'П1: статус, источник, оплата не изменились');
select is(n_ev(oi('o1'), 'edit'), 1, 'П8: одно событие edit');
select is((select (data->'before'->>'total') || '/' || (data->'after'->>'total') || '/' || (data->>'source') from equipment_order_events where order_id = oi('o1') and event = 'edit' order by id desc limit 1), '260.00/510.00/parent', 'П8: событие: итог до и после, источник parent');
select is((select (data->'before'->>'inscription') || '/' || (data->'after'->>'inscription') || '/' || (data->'before'->>'number') || '/' || (data->'after'->>'number') from equipment_order_events where order_id = oi('o1') and event = 'edit' order by id desc limit 1), 'Аня/Аня К./7/9', 'П8: событие: надпись и номер до и после');
select is((select jsonb_array_length(data->'before'->'lines') || '/' || jsonb_array_length(data->'after'->'lines') from equipment_order_events where order_id = oi('o1') and event = 'edit' order by id desc limit 1), '2/2', 'П8: событие: строки до и после');
select is((select created_by from equipment_order_events where order_id = oi('o1') and event = 'edit' order by id desc limit 1), k(5013), 'П8: автор события — родитель');
select n_all() as st1 \gset
select as_user(k(5013));
insert into res select 'e1r', eq_parent_edit_order(oi('o1'), '[{"kit":"Игровая форма","size":"L","quantity":2},{"kit":"Спортивный костюм","size":"M","quantity":1}]'::jsonb, '  Аня К.  ', ' 9 ');
select as_pg();
select is((select v->>'changed' from res where k = 'e1r'), 'false', 'П7: повтор той же правки: changed = false');
select is(n_all(), :'st1', 'П7: повтор ничего не записал (ни строк, ни события)');

-- меняется только номер (состав и надпись те же): это правка, а не нулевая
select as_user(k(5013));
insert into res select 'e1n', eq_parent_edit_order(oi('o1'), '[{"kit":"Игровая форма","size":"L","quantity":2},{"kit":"Спортивный костюм","size":"M","quantity":1}]'::jsonb, '  Аня К.  ', '10');
select as_pg();
select is((select v->>'changed' from res where k = 'e1n'), 'true', 'П7: изменился только номер: changed = true');
select is(n_ev(oi('o1'), 'edit'), 2, 'П8: второе событие edit');
select as_user(k(5013));
insert into res select 'e1m', eq_parent_edit_order(oi('o1'), '[{"kit":"Игровая форма","size":"L","quantity":2},{"kit":"Спортивный костюм","size":"M","quantity":1}]'::jsonb, '  Аня К.  ', ' 9 ');
select as_pg();

-- цена каталога меняется: оставшаяся позиция сохраняет прежнюю цену, новая берёт новую
insert into equipment_catalog (club_id, kit, price, valid_from) values (k(5001), 'Игровая форма', 170, '2026-12-01'), (k(5001), 'Дождевик', 120, '2026-12-01');
select as_user(k(5013));
insert into res select 'e2', eq_parent_edit_order(oi('o1'), '[{"kit":"Игровая форма","size":"L","quantity":2},{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, '  Аня К.  ', ' 9 ');
select as_pg();
select is(lines_of(oi('o1')), 'Дождевик/M/1/120.00;Игровая форма/L/2/150.00', 'П6/AC-21: прежняя цена 150 осталась, новая позиция по новой цене 120');
select is((ord(oi('o1'))).total, 420::numeric, 'П6: итог 2×150 + 120 = 420');

-- П6: размеры
-- размер L у «Игровая форма» убираем из списка: неизменённая строка проходит, изменение на другой/недопустимый нет
delete from equipment_sizes where kit = 'Игровая форма' and size = 'L';
select as_user(k(5013));
select lives_ok($$select eq_parent_edit_order(oi('o1'), '[{"kit":"Игровая форма","size":"L","quantity":3},{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, '  Аня К.  ', ' 9 ')$$, 'П6: неизменённая строка (размер уже не в списке), количество меняется: принято');
select throws_ok($$select eq_parent_edit_order(oi('o1'), '[{"kit":"Игровая форма","size":"XXL","quantity":1}]'::jsonb, null, null)$$, '22023', 'bad size', 'П6: новый размер вне списка отклонён');
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '22023', 'bad size', 'П6: у новой строки размер L убран из списка: отклонён');
select throws_ok($$select eq_parent_edit_order(oi('o1'), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null)$$, '22023', 'size list missing', 'П6: у позиции нет списка размеров');
select throws_ok($$select eq_parent_edit_order(oi('o1'), '[{"kit":"Шапка","size":"M","quantity":1}]'::jsonb, null, null)$$, '22023', 'kit not in catalog', 'П6: позиции нет в каталоге');
select as_pg();
insert into equipment_sizes (club_id, kit, size, sort) values (k(5001), 'Игровая форма', 'L', 2);

-- П5, П3 (форма запроса): ошибки ничего не пишут
select n_all() as st2 \gset
select as_user(k(5013));
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[]'::jsonb, null, null)$$, '22023', 'no items', 'П5: пустой состав');
select throws_ok($$select eq_parent_edit_order(oi('o2'), '{"kit":"Игровая форма"}'::jsonb, null, null)$$, '22023', 'no items', 'П5: не массив');
select throws_ok($$select eq_parent_edit_order(oi('o2'), '["Игровая форма"]'::jsonb, null, null)$$, '22023', 'bad line', 'П5: строка не объект');
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"M","quantity":0}]'::jsonb, null, null)$$, '22023', 'bad quantity', 'П5: количество 0');
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"M","quantity":11}]'::jsonb, null, null)$$, '22023', 'bad quantity', 'П5: количество 11');
select throws_ok($$select eq_parent_edit_order(oi('o2'), (select jsonb_agg(jsonb_build_object('kit', 'Игровая форма', 'size', 'M', 'quantity', 1)) from generate_series(1, 21)), null, null)$$, '22023', 'too many lines', 'П5: больше 20 строк');
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, repeat('я', 41), null)$$, '22023', 'bad inscription', 'П5: надпись длиннее 40');
select throws_ok($$select eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, repeat('9', 41))$$, '22023', 'bad number', 'П5: номер длиннее 40');
select as_pg();
select is(n_all(), :'st2', 'П5: после всех ошибок записей не прибавилось');
-- лишние ключи не влияют
select as_user(k(5013));
insert into res select 'x1', eq_parent_edit_order(oi('o2'), '[{"kit":"Игровая форма","size":"L","quantity":2,"price":1,"unit_price":1,"total":1,"location":"Чужая","status":"issued","installment":true,"source":"admin"}]'::jsonb, null, null);
select as_pg();
select is(lines_of(oi('o2')) || '/' || (ord(oi('o2'))).total::text || '/' || (ord(oi('o2'))).status || '/' || (ord(oi('o2'))).installment::text, 'Игровая форма/L/2/150.00/300.00/new/false', 'П5: цена, итог, статус, рассрочка не из клиента');

-- П3: статус и оплата
select as_user(k(5011));
select eq_set_order_status(oi('o3'), 'accepted');
select eq_add_payment(oi('o4'), 50, null, 'Наличные');
select eq_cancel_order(oi('o5'), 'тест администратора');
select as_pg();
-- только paid без записи платежа (o8) и только запись платежа при paid = 0 (o9): каждого условия достаточно
set local session_replication_role = replica;
update equipment_orders set paid = 10 where id = oi('o8');
set local session_replication_role = origin;
set local session_replication_role = replica;
insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, op) values ('equipment', oi('o9'), k(5062), 10, current_date, 'Наличные', 'payment');
set local session_replication_role = origin;
select n_all() as st3 \gset
select as_user(k(5013));
select throws_ok($$select eq_parent_edit_order(oi('o3'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '22023', 'order locked', 'П3: принятый заказ правке не подлежит');
select throws_ok($$select eq_parent_cancel_order(oi('o3'), null)$$, '22023', 'order locked', 'П3: принятый заказ родитель не отменяет');
select throws_ok($$select eq_parent_edit_order(oi('o4'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '22023', 'order locked', 'П3: оплаченный заказ правке не подлежит');
select throws_ok($$select eq_parent_cancel_order(oi('o4'), null)$$, '22023', 'order locked', 'П3: оплаченный заказ родитель не отменяет');
select throws_ok($$select eq_parent_edit_order(oi('o8'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '22023', 'order locked', 'П3: paid > 0 без записи платежа: правка отклонена');
select throws_ok($$select eq_parent_cancel_order(oi('o8'), null)$$, '22023', 'order locked', 'П3: paid > 0 без записи платежа: отмена отклонена');
select throws_ok($$select eq_parent_edit_order(oi('o9'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '22023', 'order locked', 'П3: запись платежа при paid = 0: правка отклонена');
select throws_ok($$select eq_parent_cancel_order(oi('o9'), null)$$, '22023', 'order locked', 'П3: запись платежа при paid = 0: отмена отклонена');
select throws_ok($$select eq_parent_edit_order(oi('o5'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '22023', 'order locked', 'П3: отменённый заказ правке не подлежит');
select as_pg();
select is(n_all(), :'st3', 'П3: после отказов записей не прибавилось');

-- П9: отмена
select as_user(k(5013));
insert into res select 'c1', eq_parent_cancel_order(oi('o6'), '  не нужна  ');
select as_pg();
select is((select v->>'already' from res where k = 'c1'), 'false', 'П9: already = false');
select is((ord(oi('o6'))).status || '/' || (ord(oi('o6'))).status_before_cancel, 'cancelled/new', 'П9: статус cancelled, до отмены new');
select is((ord(oi('o6'))).cancel_reason, 'не нужна', 'П9: причина без пробелов по краям');
select is((ord(oi('o6'))).cancelled_by, k(5013), 'П9: отменил родитель');
select is((select count(*)::int from equipment_order_status_history where order_id = oi('o6') and status = 'cancelled' and changed_by = k(5013)), 1, 'П9: запись «Отменён» в истории статусов');
select is((select (data->>'source') || '/' || (data->>'from_status') from equipment_order_events where order_id = oi('o6') and event = 'cancel'), 'parent/new', 'П9/П8: событие cancel с source = parent');
select is(lines_of(oi('o6')), 'Игровая форма/M/1/150.00', 'П9/AC-19: заказ и строки остались');
select n_all() as st4 \gset
select as_user(k(5013));
insert into res select 'c1r', eq_parent_cancel_order(oi('o6'), 'ещё раз');
select as_user(k(5014));
select throws_ok($$select eq_parent_cancel_order(oi('o6'), null)$$, '42501', 'forbidden', 'П9: чужой родитель отмену не повторит');
select as_pg();
select is((select v->>'already' from res where k = 'c1r'), 'true', 'П9: повтор отмены: already = true');
select is(n_all(), :'st4', 'П9: повтор отмены ничего не записал');
select as_user(k(5013));
select throws_ok($$select eq_parent_edit_order(oi('o6'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '22023', 'order locked', 'П3: после отмены правка отклонена');
select as_user(k(5014));
insert into res select 'c2', eq_parent_cancel_order(oi('o1'), null);
select as_pg();
select is((ord(oi('o1'))).cancel_reason, 'Отменено родителем', 'П9: причина по умолчанию');
select is((ord(oi('o1'))).cancelled_by, k(5014), 'П9: второй родитель с доступом может отменить');

-- родитель события напрямую не читает (политика чтения только админам)
select as_user(k(5013));
select is((select count(*)::int from equipment_order_events), 0, 'П8: родитель журнал событий не читает');
select as_pg();

-- П1: тот же движок скидки, что у админа (близнец: родитель правит, администратор создаёт готовый состав)
select as_user(k(5013));
insert into res select 'p1', eq_parent_create_order(k(5031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, null, null, k(5051));
select as_user(k(5011));
insert into res select 'q1', to_jsonb(eq_create_order(k(5038), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(5052)));
select eq_add_payment(oi('p1'), 300, null, 'Наличные');
select eq_add_payment(oi('q1'), 300, null, 'Наличные');
select as_pg();
update equipment_orders set ordered_on = current_date - 10 where id in (oi('p1'), oi('q1'));
select as_user(k(5013));
insert into res select 'p2', eq_parent_create_order(k(5031), '[{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, null, null, k(5053));
insert into res select 'p2e', eq_parent_edit_order(oi('p2'), '[{"kit":"Спортивный костюм","size":"M","quantity":1},{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, null, null);
select as_user(k(5011));
insert into res select 'q2', to_jsonb(eq_create_order(k(5038), '[{"kit":"Спортивный костюм","size":"M","quantity":1},{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(5054)));
select as_pg();
select isnt((ord(oi('p2'))).total, 0::numeric, 'П1: итог после правки посчитан');
select is((ord(oi('p2'))).total, (ord(oi('q2'))).total, 'П1: итог правки родителя равен итогу админского близнеца');

-- 0241 («К пошиву»): события sewing_mark / sewing_unmark сохранены, строка в пошиве блокирует правку и отмену родителя
select lives_ok($$insert into equipment_order_events (order_id, event, data) values (oi('adm'), 'sewing_mark', '{}'::jsonb)$$, '0241: ограничение событий принимает sewing_mark');
select lives_ok($$insert into equipment_order_events (order_id, event, data) values (oi('adm'), 'sewing_unmark', '{}'::jsonb)$$, '0241: ограничение событий принимает sewing_unmark');
select lives_ok($$insert into equipment_order_events (order_id, event, data) values (oi('adm'), 'edit', '{}'::jsonb)$$, '0245: ограничение событий принимает edit');
select is((select count(*)::int from pg_constraint where conrelid = 'public.equipment_order_events'::regclass and conname = 'equipment_order_events_event_check' and pg_get_constraintdef(oid) like '%sewing_mark%' and pg_get_constraintdef(oid) like '%sewing_unmark%' and pg_get_constraintdef(oid) like '%forfeit_reset%' and pg_get_constraintdef(oid) like '%recalc%' and pg_get_constraintdef(oid) like '%edit%'), 1, 'П8: полный набор событий: 0185, 0205, 0241 и edit');
select as_user(k(5011));
insert into res select 'sw', eq_sewing_mark(array[(select id from equipment_order_lines where order_id = oi('o10') limit 1)], k(5067));
select as_pg();
select is(n_ev(oi('o10'), 'sewing_mark'), 1, '0241: eq_sewing_mark записал событие sewing_mark');
select as_user(k(5013));
select throws_ok($$select eq_parent_edit_order(oi('o10'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, '22023', 'order locked', 'П3: строка передана в пошив: правка отклонена');
select throws_ok($$select eq_parent_cancel_order(oi('o10'), null)$$, '22023', 'order locked', 'П3: строка передана в пошив: отмена отклонена');
select as_user(k(5011));
select eq_sewing_unmark(((select v from res where k = 'sw')->>'batch_id')::uuid);
select as_pg();
select is(n_ev(oi('o10'), 'sewing_unmark'), 1, '0241: eq_sewing_unmark записал событие sewing_unmark');
select as_user(k(5013));
select lives_ok($$select eq_parent_edit_order(oi('o10'), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null)$$, 'П3: после снятия передачи правка снова возможна');
select as_pg();
select is(n_ev(oi('o10'), 'edit'), 1, 'П8: после снятия передачи одно событие edit');
-- полный ACL всех четырёх функций: ни у PUBLIC, anon, service_role нет EXECUTE; внутренние недоступны и authenticated
select is((select count(*)::int from (values ('public.eq_parent_edit_order(uuid,jsonb,text,text)', true), ('public.eq_parent_cancel_order(uuid,text)', true), ('public.eq_parent_lock_order(uuid,boolean)', false), ('public.eq_parent_lines_snapshot(uuid)', false)) f(fn, pub) cross join unnest(array['public', 'anon', 'authenticated', 'service_role']) r where has_function_privilege(r, to_regprocedure(f.fn), 'execute') <> (r = 'authenticated' and f.pub)), 0, 'П10: полный ACL четырёх функций соответствует контракту');

-- П12: повторное применение
select ok(to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)') is not null and to_regprocedure('public.eq_parent_create_order(uuid,jsonb,text,text,uuid)') is not null, 'П11: админская и родительская функции создания на месте');
\i db/migrations/0245_eq_parent_edit_cancel.sql
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('eq_parent_edit_order', 'eq_parent_cancel_order')), 2, 'П12: повторное применение без ошибок и без дублей функций');

select * from finish();
rollback;
