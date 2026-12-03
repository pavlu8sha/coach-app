-- pgTAP: #652, заказ экипировки родителем (0238). Условия: docs/acceptance/eq-652-stage4-parent-create-order-2026-12-03.md (Ч1–Ч11, Ч13).
begin;
create extension if not exists pgtap;
select plan(134);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты миграции создаются заново и получают их автоматически.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists eq_parent_create_order(uuid, jsonb, text, text, uuid), eq_parent_create_batch(jsonb, uuid), eq_parent_make_order(uuid, jsonb, text, text, uuid), eq_parent_batch_key(uuid, uuid);
drop table if exists equipment_order_batches;
\i db/migrations/0238_eq_parent_order.sql

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000065' || lpad(n::text, 4, '0'))::uuid $$;
-- 4001-4002 клубы; 4011.. пользователи; 4021.. группы; 4031.. дети; 4041.. ключи
insert into clubs (id, name) values (k(4001), 'Клуб'), (k(4002), 'Чужой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (k(4011), 965401, 'Админ', true, k(4001)),
  (k(4012), 965402, 'Тренер', false, k(4001)),
  (k(4013), 965403, 'Родитель 1', false, k(4001)),
  (k(4014), 965404, 'Родитель 2', false, k(4001)),
  (k(4015), 965405, 'Родитель с отзывом', false, k(4001));
insert into groups (id, club_id, name, location) values
  (k(4021), k(4001), 'U9', 'Isani'),
  (k(4022), k(4001), 'U11', 'Ortachala');
insert into players (id, club_id, full_name, status, group_id) values
  (k(4031), k(4001), 'Аня', 'active', k(4021)),
  (k(4032), k(4001), 'Боря', 'active', k(4022)),
  (k(4033), k(4001), 'Вика без группы', 'active', null),
  (k(4034), k(4001), 'Чужой ребёнок', 'active', k(4021)),
  (k(4035), k(4001), 'Гена с отзывом', 'active', k(4021)),
  (k(4036), k(4002), 'Дима другого клуба', 'active', null),
  (k(4037), k(4001), 'Близнец родителя', 'active', k(4021)),
  (k(4038), k(4001), 'Близнец админа', 'active', k(4021));
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at, consent_revoked_at) values
  (k(4031), k(4013), 'parent', 'v1', now(), null),
  (k(4032), k(4013), 'parent', 'v1', now(), null),
  (k(4037), k(4013), 'parent', 'v1', now(), null),
  (k(4033), k(4014), 'parent', 'v1', now(), null),
  (k(4035), k(4015), 'parent', 'v1', now(), now()),
  (k(4036), k(4013), 'parent', 'v1', now(), null);
insert into equipment_catalog (club_id, kit, price, valid_from) values
  (k(4001), 'Игровая форма', 150, '2026-09-01'),
  (k(4001), 'Тренировочная форма', 150, '2026-09-01'),
  (k(4001), 'Спортивный костюм', 210, '2026-09-01'),
  (k(4001), 'Дождевик', 110, '2026-09-01'),
  (k(4001), 'Носки', 20, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort)
  select k(4001), x, s, o from unnest(array['Игровая форма', 'Тренировочная форма', 'Спортивный костюм', 'Дождевик']) x cross join (values ('M', 1), ('L', 2)) v(s, o);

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
create or replace function n_orders() returns int language sql stable security definer set search_path = public as $$ select count(*)::int from equipment_orders $$;
create or replace function n_lines() returns int language sql stable security definer set search_path = public as $$ select count(*)::int from equipment_order_lines $$;
grant execute on function n_orders(), n_lines() to authenticated;
create or replace function ord(o uuid) returns equipment_orders language sql stable security definer set search_path = public as $$ select * from equipment_orders where id = o $$;
grant execute on function ord(uuid) to authenticated;
create or replace function lines_of(o uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce(string_agg(kit || '/' || coalesce(size, '-') || '/' || quantity || '/' || unit_price, ';' order by kit, size), '') from equipment_order_lines where order_id = o $$;
grant execute on function lines_of(uuid) to authenticated;

-- Ч11: сигнатуры, права, укрепление
select ok(to_regprocedure('public.eq_parent_create_order(uuid,jsonb,text,text,uuid)') is not null, 'Ч1: eq_parent_create_order есть');
select ok(to_regprocedure('public.eq_parent_create_batch(jsonb,uuid)') is not null, 'Ч10: eq_parent_create_batch есть');
select ok(has_function_privilege('authenticated', 'eq_parent_create_order(uuid,jsonb,text,text,uuid)', 'execute') and not has_function_privilege('anon', 'eq_parent_create_order(uuid,jsonb,text,text,uuid)', 'execute') and not has_function_privilege('service_role', 'eq_parent_create_order(uuid,jsonb,text,text,uuid)', 'execute'), 'Ч11: eq_parent_create_order: только authenticated');
select ok(has_function_privilege('authenticated', 'eq_parent_create_batch(jsonb,uuid)', 'execute') and not has_function_privilege('anon', 'eq_parent_create_batch(jsonb,uuid)', 'execute') and not has_function_privilege('service_role', 'eq_parent_create_batch(jsonb,uuid)', 'execute'), 'Ч11: eq_parent_create_batch: только authenticated');
select ok(not has_function_privilege('authenticated', 'eq_parent_make_order(uuid,jsonb,text,text,uuid)', 'execute') and not has_function_privilege('anon', 'eq_parent_make_order(uuid,jsonb,text,text,uuid)', 'execute') and not has_function_privilege('service_role', 'eq_parent_make_order(uuid,jsonb,text,text,uuid)', 'execute'), 'Ч11: внутренняя eq_parent_make_order закрыта');
select ok(not has_function_privilege('authenticated', 'eq_parent_batch_key(uuid,uuid)', 'execute') and not has_function_privilege('anon', 'eq_parent_batch_key(uuid,uuid)', 'execute') and not has_function_privilege('service_role', 'eq_parent_batch_key(uuid,uuid)', 'execute'), 'Ч11: внутренняя eq_parent_batch_key закрыта');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('eq_parent_create_order', 'eq_parent_create_batch', 'eq_parent_make_order', 'eq_parent_batch_key')
  and p.prosecdef and p.proconfig = array['search_path=""']), 4, 'Ч11: все четыре: security definer и search_path пустой');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('eq_parent_create_order', 'eq_parent_create_batch', 'eq_parent_make_order', 'eq_parent_batch_key') and has_function_privilege('public', p.oid, 'execute')), 0, 'Ч11: PUBLIC не имеет права на выполнение');
select is((select count(*)::int from unnest(array['insert', 'update', 'delete']) pr where has_table_privilege('authenticated', 'public.equipment_orders', pr) or has_table_privilege('authenticated', 'public.equipment_order_lines', pr)), 0, 'Ч11: прямой insert/update/delete по заказам у authenticated закрыт');

select ok(to_regclass('public.equipment_order_batches') is not null and (select relrowsecurity from pg_class where oid = 'public.equipment_order_batches'::regclass), 'Ч11: таблица отпечатков пакетов есть, RLS включён');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'public']) r cross join unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) pr
  where has_table_privilege(r, 'public.equipment_order_batches', pr)), 0, 'Ч11: у anon, authenticated, service_role, PUBLIC на таблицу отпечатков привилегий нет (привилегии по умолчанию Supabase)');

-- Ч3: выключатель (строки нет = выключено)
select as_user(k(4013));
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4101))$$, '55000', 'parent order disabled', 'Ч3: нет настройки: заказ отклонён');
select throws_ok($$select eq_parent_create_batch('[{"player_id":"00000000-0000-0000-0000-000000654031","lines":[{"kit":"Игровая форма","size":"M","quantity":1}]}]'::jsonb, k(4102))$$, '55000', 'parent order disabled', 'Ч3: пакет при выключателе отклонён');
select as_pg();
insert into club_settings (club_id, key, value) values (k(4001), 'equipment.parent_order', 'off');
select as_user(k(4013));
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4101))$$, '55000', 'parent order disabled', 'Ч3: значение off: отклонён');
select as_pg();
select is(n_orders(), 0, 'Ч3: заказов нет');
update club_settings set value = ' ДА ' where club_id = k(4001) and key = 'equipment.parent_order';

-- Ч2: доступ
select as_user(k(4011));
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4111))$$, '42501', 'forbidden', 'Ч2: администратор без связи не обходит');
select as_user(k(4012));
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4112))$$, '42501', 'forbidden', 'Ч2: тренер отклонён');
select as_user(k(4014));
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4113))$$, '42501', 'forbidden', 'Ч2: чужой родитель отклонён');
select as_user(k(4013));
select throws_ok($$select eq_parent_create_order(k(4034), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4114))$$, '42501', 'forbidden', 'Ч2: ребёнок без связи отклонён');
select throws_ok($$select eq_parent_create_order(k(4036), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4115))$$, '42501', 'forbidden', 'Ч2: ребёнок другого клуба отклонён даже при связи');
select throws_ok($$select eq_parent_create_order(k(4999), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4116))$$, '42501', 'forbidden', 'Ч2: несуществующий ребёнок отвечает как чужой (ничего не раскрывается)');
select as_user(k(4015));
select throws_ok($$select eq_parent_create_order(k(4035), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4117))$$, '42501', 'forbidden', 'Ч2: отозванная связь отклонена');
select as_anon();
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4118))$$, '42501', 'forbidden', 'Ч2: без пользователя отклонён');
select as_pg();
select is(n_orders(), 0, 'Ч2: после всех отказов заказов нет');

-- Ч1: создание
select as_user(k(4013));
insert into res select 'a1', eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, '  Аня  ', ' 7 ', k(4121));
select as_pg();
select is((select v->>'duplicate' from res where k = 'a1'), 'false', 'Ч1: duplicate = false');
select is((select v->>'location_missing' from res where k = 'a1'), 'false', 'Ч1: location_missing = false');
select is((select (ord((v->>'order_id')::uuid)).status from res where k = 'a1'), 'new', 'Ч1: статус «Новый»');
select is((select (ord((v->>'order_id')::uuid)).source from res where k = 'a1'), 'parent', 'Ч1: источник parent');
select is((select (ord((v->>'order_id')::uuid)).created_by from res where k = 'a1'), k(4013), 'Ч1: автор — родитель');
select is((select (ord((v->>'order_id')::uuid)).installment from res where k = 'a1'), false, 'Ч1: рассрочки нет');
select is((select (ord((v->>'order_id')::uuid)).discount_forfeited from res where k = 'a1'), false, 'Ч1: отказа от скидки нет');
select is((select (ord((v->>'order_id')::uuid)).ordered_on from res where k = 'a1'), current_date, 'Ч1: дата заказа сегодня');
select is((select (ord((v->>'order_id')::uuid)).paid from res where k = 'a1'), 0::numeric, 'Ч1: оплачено 0');
select is((select (ord((v->>'order_id')::uuid)).total from res where k = 'a1'), 300::numeric, 'Ч1: итог 300 по каталогу');
select is((select (ord((v->>'order_id')::uuid)).inscription from res where k = 'a1'), 'Аня', 'Ч1: надпись без пробелов по краям');
select is((select (ord((v->>'order_id')::uuid)).number from res where k = 'a1'), '7', 'Ч1: номер без пробелов по краям');
select is((select lines_of((v->>'order_id')::uuid) from res where k = 'a1'), 'Игровая форма/M/1/150.00;Тренировочная форма/L/1/150.00', 'Ч1: строки с ценой каталога');
select is((select count(*)::int from equipment_order_status_history h join res r on h.order_id = (r.v->>'order_id')::uuid where r.k = 'a1' and h.status = 'new' and h.changed_by = k(4013)), 1, 'Ч1: в истории статусов «Новый» от родителя');

-- Ч7: локация
select is((select (ord((v->>'order_id')::uuid)).location from res where k = 'a1'), 'Isani', 'Ч7: локация по группе ребёнка');
select as_user(k(4013));
insert into res select 'b1', eq_parent_create_order(k(4032), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4122));
select as_user(k(4014));
insert into res select 'c1', eq_parent_create_order(k(4033), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null, k(4123));
select as_pg();
select is((select (ord((v->>'order_id')::uuid)).location from res where k = 'b1'), 'Ortachala', 'Ч7: другая группа — другая локация');
select is((select (ord((v->>'order_id')::uuid)).location from res where k = 'c1'), null, 'Ч7: нет группы: локация NULL');
select is((select v->>'location_missing' from res where k = 'c1'), 'true', 'Ч7: нет группы: location_missing = true');
update players set group_id = k(4022) where id = k(4031);
select as_user(k(4013));
insert into res select 'a2', eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null, k(4124));
select as_pg();
select is((select (ord((v->>'order_id')::uuid)).location from res where k = 'a1'), 'Isani', 'Ч7: после перевода старый заказ не изменился');
select is((select (ord((v->>'order_id')::uuid)).location from res where k = 'a2'), 'Ortachala', 'Ч7: после перевода новый заказ получает новую локацию');
update players set group_id = k(4021) where id = k(4031);

-- Ч4: лишние ключи игнорируются
select as_user(k(4013));
insert into res select 'x1', eq_parent_create_order(k(4037), '[{"kit":"Игровая форма","size":"M","quantity":2,"price":1,"unit_price":1,"total":1,"location":"Чужая","status":"issued","installment":true,"source":"admin","club_id":"00000000-0000-0000-0000-000000654002"}]'::jsonb, null, null, k(4125));
select as_pg();
select is((select lines_of((v->>'order_id')::uuid) from res where k = 'x1'), 'Игровая форма/M/2/150.00', 'Ч4: цена из каталога, лишние ключи не влияют');
select is((select (ord((v->>'order_id')::uuid)).total from res where k = 'x1'), 300::numeric, 'Ч4: итог 300');
select is((select (ord((v->>'order_id')::uuid)).location from res where k = 'x1'), 'Isani', 'Ч4: локация не из клиента');
select is((select (ord((v->>'order_id')::uuid)).status || '/' || (ord((v->>'order_id')::uuid)).source || '/' || (ord((v->>'order_id')::uuid)).installment::text from res where k = 'x1'), 'new/parent/false', 'Ч4: статус, источник, рассрочка не из клиента');

-- Ч5, Ч6: ошибки состава ничего не пишут
select as_pg();
select n_orders() as o0, n_lines() as l0 \gset
select as_user(k(4013));
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"XXL","quantity":1}]'::jsonb, null, null, k(4131))$$, '22023', 'bad size', 'Ч5: размер вне списка');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"m","quantity":1}]'::jsonb, null, null, k(4132))$$, '22023', 'bad size', 'Ч5: другой регистр');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"","quantity":1}]'::jsonb, null, null, k(4133))$$, '22023', 'bad size', 'Ч5: пустой размер');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","quantity":1}]'::jsonb, null, null, k(4134))$$, '22023', 'bad size', 'Ч5: размера нет');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":null,"quantity":1}]'::jsonb, null, null, k(4135))$$, '22023', 'bad size', 'Ч5: размер null');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, k(4136))$$, '22023', 'size list missing', 'Ч5: у позиции нет списка размеров');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Шапка","size":"M","quantity":1}]'::jsonb, null, null, k(4137))$$, '22023', 'kit not in catalog', 'Ч5: позиции нет в каталоге');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Игровая форма","size":"XXL","quantity":1}]'::jsonb, null, null, k(4138))$$, '22023', 'bad size', 'Ч5: плохая вторая строка отклоняет весь заказ');
select throws_ok($$select eq_parent_create_order(k(4031), '[]'::jsonb, null, null, k(4139))$$, '22023', 'no items', 'Ч6: пустой состав');
select throws_ok($$select eq_parent_create_order(k(4031), '{"kit":"Игровая форма"}'::jsonb, null, null, k(4140))$$, '22023', 'no items', 'Ч6: не массив');
select throws_ok($$select eq_parent_create_order(k(4031), '["Игровая форма"]'::jsonb, null, null, k(4141))$$, '22023', 'bad line', 'Ч6: строка не объект');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":0}]'::jsonb, null, null, k(4142))$$, '22023', 'bad quantity', 'Ч6: количество 0');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":11}]'::jsonb, null, null, k(4143))$$, '22023', 'bad quantity', 'Ч6: количество 11');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":"2"}]'::jsonb, null, null, k(4144))$$, '22023', 'bad quantity', 'Ч6: количество строкой');
select throws_ok($$select eq_parent_create_order(k(4031), (select jsonb_agg(jsonb_build_object('kit', 'Игровая форма', 'size', 'M', 'quantity', 1)) from generate_series(1, 21)), null, null, k(4145))$$, '22023', 'too many lines', 'Ч6: больше 20 строк');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, repeat('я', 41), null, k(4146))$$, '22023', 'bad inscription', 'Ч6: надпись длиннее 40');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, repeat('9', 41), k(4147))$$, '22023', 'bad number', 'Ч6: номер длиннее 40');
select as_pg();
select is(n_orders() = :o0 and n_lines() = :l0, true, 'Ч5/Ч6: после всех ошибок записей не прибавилось');
select as_user(k(4013));
select lives_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb, null, null, k(4148))$$, 'Ч6: одинаковые позиции с разными размерами допустимы');

-- Ч8: идемпотентность
insert into res select 'a1r', eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, '  Аня  ', ' 7 ', k(4121));
select as_pg();
select is((select v->>'order_id' from res where k = 'a1r'), (select v->>'order_id' from res where k = 'a1'), 'Ч8: повтор вернул тот же заказ');
select is((select v->>'duplicate' from res where k = 'a1r'), 'true', 'Ч8: duplicate = true');
select is((select count(*)::int from equipment_orders where request_id = k(4121)), 1, 'Ч8: заказ один');
select is((select (ord((v->>'order_id')::uuid)).total from res where k = 'a1r'), 300::numeric, 'Ч8: итог при повторе прежний');
select as_user(k(4013));
select throws_ok($$select eq_parent_create_order(k(4032), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, '  Аня  ', ' 7 ', k(4121))$$, '22023', 'request id reused', 'Ч8: тот же ключ, другой ребёнок');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"L","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, '  Аня  ', ' 7 ', k(4121))$$, '22023', 'request id reused', 'Ч8: тот же ключ, другой состав');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, null)$$, '22023', 'request id required', 'Ч8: ключ обязателен');
select as_pg();

-- Ч9: тот же движок скидки, что у админа (близнецы: родитель и администратор делают одно и то же)
select as_user(k(4013));
insert into res select 'p1', eq_parent_create_order(k(4037), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, null, null, k(4151));
select as_user(k(4011));
insert into res select 'q1', to_jsonb(eq_create_order(k(4038), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(4152)));
select eq_add_payment((select (v->>'order_id')::uuid from res where k = 'p1'), 300, null, 'Наличные');
select eq_add_payment(trim('"' from (select v::text from res where k = 'q1'))::uuid, 300, null, 'Наличные');
-- Одна транзакция даёт всем заказам одинаковый created_at: порядок комплекта задаём датой заказа (первые заказы старше)
select as_pg();
update equipment_orders set ordered_on = current_date - 10 where request_id in (k(4151), k(4152));
select as_user(k(4013));
insert into res select 'p2', eq_parent_create_order(k(4037), '[{"kit":"Спортивный костюм","size":"M","quantity":1},{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, null, null, k(4153));
select as_user(k(4011));
insert into res select 'q2', to_jsonb(eq_create_order(k(4038), '[{"kit":"Спортивный костюм","size":"M","quantity":1},{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(4154)));
select as_pg();
select is((select (ord((v->>'order_id')::uuid)).total from res where k = 'p2'), (select (ord(trim('"' from v::text)::uuid)).total from res where k = 'q2'), 'Ч9: итог второго заказа родителя равен итогу админского близнеца');
select is((select (ord((v->>'order_id')::uuid)).total from res where k = 'p2'), 225::numeric, 'Ч9: контрольный сценарий 620 → 525: итог 225');
select is((select (ord((v->>'order_id')::uuid)).discount_forfeited from res where k = 'p2'), false, 'Ч9: отказа от скидки у родителя нет');
select is((select (ord((v->>'order_id')::uuid)).total from res where k = 'a1'), 300::numeric, 'Ч9: заказ другого ребёнка скидкой не затронут (AC-14)');

-- Ч10: пакет
select as_user(k(4013));
insert into res select 'bt1', eq_parent_create_batch(jsonb_build_array(
  jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, 'inscription', 'Боря', 'number', '5'),
  jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb)), k(4161));
select as_pg();
select is((select jsonb_array_length(v->'orders') from res where k = 'bt1'), 2, 'Ч10: два заказа');
select is((select v->'orders'->0->>'player_id' from res where k = 'bt1'), k(4032)::text, 'Ч10: порядок как во входе');
select is((select v->>'duplicate' from res where k = 'bt1'), 'false', 'Ч10: duplicate = false');
select is((select (ord((v->'orders'->0->>'order_id')::uuid)).location || '/' || (ord((v->'orders'->0->>'order_id')::uuid)).inscription || '/' || (ord((v->'orders'->0->>'order_id')::uuid)).number from res where k = 'bt1'), 'Ortachala/Боря/5', 'Ч10: первый заказ: локация и надпись');
select is((select (ord((v->'orders'->1->>'order_id')::uuid)).location || '/' || (ord((v->'orders'->1->>'order_id')::uuid)).source || '/' || (ord((v->'orders'->1->>'order_id')::uuid)).status from res where k = 'bt1'), 'Isani/parent/new', 'Ч10: второй заказ: локация, источник, статус');
select is((select count(distinct (ord((e->>'order_id')::uuid)).player_id)::int from res, jsonb_array_elements(v->'orders') e where k = 'bt1'), 2, 'Ч10/AC-03: отдельный заказ на каждого ребёнка');
select as_user(k(4013));
insert into res select 'bt1r', eq_parent_create_batch(jsonb_build_array(
  jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, 'inscription', 'Боря', 'number', '5'),
  jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb)), k(4161));
select as_pg();
select is((select v->'orders' from res where k = 'bt1r'), (select v->'orders' from res where k = 'bt1'), 'Ч10: повтор пакета вернул те же заказы');
select is((select v->>'duplicate' from res where k = 'bt1r'), 'true', 'Ч10: повтор: duplicate = true');
select is((select count(*)::int from equipment_orders where created_by = k(4013) and request_id in (eq_parent_batch_key(k(4161), k(4032)), eq_parent_batch_key(k(4161), k(4031)))), 2, 'Ч10: заказов по ключам пакета два');
select as_user(k(4013));
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb), jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb)), k(4161))$$, '22023', 'request id reused', 'Ч10: тот же ключ пакета, другой состав');
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, 'inscription', 'Боря', 'number', '5'), jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb), jsonb_build_object('player_id', k(4037), 'lines', '[{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb)), k(4161))$$, '22023', 'request id reused', 'Ч10: тот же ключ, добавлен третий ребёнок: частичный повтор отклонён');
select as_pg();
select n_orders() as ob, n_lines() as lb \gset
select as_user(k(4013));
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, 'inscription', 'Боря', 'number', '5')), k(4161))$$, '22023', 'request id reused', 'Ч10/TECH-02: тот же ключ, ребёнок убран: отклонён');
select as_pg();
select is(n_orders() = :ob and n_lines() = :lb, true, 'Ч10/TECH-02: после этого отказа заказов и строк не прибавилось');
select as_user(k(4013));
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4037), 'lines', '[{"kit":"Дождевик","size":"M","quantity":1}]'::jsonb)), k(4161))$$, '22023', 'request id reused', 'Ч10/TECH-02: тот же ключ, дети полностью заменены: отклонён');
select as_pg();
select is(n_orders() = :ob and n_lines() = :lb, true, 'Ч10/TECH-02: после этого отказа заказов и строк не прибавилось');
select as_user(k(4013));
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, 'inscription', 'Боря2', 'number', '5'), jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb)), k(4161))$$, '22023', 'request id reused', 'Ч10/TECH-02: тот же ключ, другая надпись: отклонён');
select as_pg();
select is(n_orders() = :ob and n_lines() = :lb, true, 'Ч10/TECH-02: после этого отказа заказов и строк не прибавилось');
select as_user(k(4013));
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, 'inscription', 'Боря', 'number', '6'), jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb)), k(4161))$$, '22023', 'request id reused', 'Ч10/TECH-02: тот же ключ, другой номер: отклонён');
select as_pg();
select is(n_orders() = :ob and n_lines() = :lb, true, 'Ч10/TECH-02: после этого отказа заказов и строк не прибавилось');
select is((select count(*)::int from equipment_order_batches where request_id = k(4161)), 1, 'Ч10/TECH-02: отпечаток пакета один');

-- TECH-03 (ревью #935): отсутствующее quantity и JSON null дают один отпечаток (оба = 1)
select as_user(k(4013));
insert into res select 'qa1', eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4037), 'lines', '[{"kit":"Дождевик","size":"M"}]'::jsonb)), k(4171));
insert into res select 'qa2', eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4037), 'lines', '[{"kit":"Дождевик","size":"M","quantity":null}]'::jsonb)), k(4171));
insert into res select 'qb1', eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Дождевик","size":"M","quantity":null}]'::jsonb)), k(4172));
insert into res select 'qb2', eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Дождевик","size":"M"}]'::jsonb)), k(4172));
select as_pg();
select is((select v->>'duplicate' from res where k = 'qa2'), 'true', 'TECH-03: сначала quantity нет, повтор с quantity: null: duplicate = true');
select is((select v->'orders' from res where k = 'qa2'), (select v->'orders' from res where k = 'qa1'), 'TECH-03: сначала quantity нет, повтор с null: те же заказы');
select is((select v->>'duplicate' from res where k = 'qb2'), 'true', 'TECH-03: сначала quantity: null, повтор без поля: duplicate = true');
select is((select v->'orders' from res where k = 'qb2'), (select v->'orders' from res where k = 'qb1'), 'TECH-03: сначала null, повтор без поля: те же заказы');
select as_user(k(4013));
insert into res select 'q3a', eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Дождевик","size":"M","quantity":3}]'::jsonb)), k(4173));
insert into res select 'q3b', eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Дождевик","size":"M","quantity":3}]'::jsonb)), k(4173));
select as_pg();
select is((select v->>'duplicate' from res where k = 'q3b') || '/' || (select (v->'orders'->0->>'order_id') = (select v->'orders'->0->>'order_id' from res where k = 'q3a') from res where k = 'q3b'), 'true/true', 'TECH-03: обычное quantity = 3 работает, точный повтор возвращает тот же заказ');
select is((select sum(quantity)::int from equipment_order_lines where order_id = (select (v->'orders'->0->>'order_id')::uuid from res where k = 'q3a')), 3, 'TECH-03: количество 3 сохранено');
select n_orders() as oq, n_lines() as lq \gset
select as_user(k(4013));
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4037), 'lines', '[{"kit":"Дождевик","size":"M","quantity":2}]'::jsonb)), k(4171))$$, '22023', 'request id reused', 'TECH-03: действительное изменение quantity под тем же ключом: request id reused');
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Дождевик","size":"M","quantity":2}]'::jsonb)), k(4173))$$, '22023', 'request id reused', 'TECH-03: quantity 3 → 2 под тем же ключом: request id reused');
select as_pg();
select is(n_orders() = :oq and n_lines() = :lq, true, 'TECH-03: после отказов заказов и строк не прибавилось');
select as_pg();
select n_orders() as o1, n_lines() as l1 \gset
select as_user(k(4013));
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb), jsonb_build_object('player_id', k(4034), 'lines', '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb)), k(4162))$$, '42501', 'forbidden', 'Ч10: чужой ребёнок в пакете отклоняет весь пакет');
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb), jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Игровая форма","size":"XXL","quantity":1}]'::jsonb)), k(4163))$$, '22023', 'bad size', 'Ч10: плохой размер у второго отклоняет весь пакет');
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb), jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Игровая форма","size":"L","quantity":1}]'::jsonb)), k(4164))$$, '22023', 'duplicate player', 'Ч10: один ребёнок дважды');
select throws_ok($$select eq_parent_create_batch('[]'::jsonb, k(4165))$$, '22023', 'no items', 'Ч10: пустой пакет');
select throws_ok($$select eq_parent_create_batch((select jsonb_agg(jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb)) from generate_series(1, 11)), k(4166))$$, '22023', 'too many children', 'Ч10: больше 10 детей');
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('lines', '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb)), k(4167))$$, '22023', 'bad item', 'Ч10: нет player_id');
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb)), null)$$, '22023', 'request id required', 'Ч10: ключ пакета обязателен');
select as_pg();
select is(n_orders() = :o1 and n_lines() = :l1, true, 'Ч10: после отказов пакета записей не прибавилось (всё или ничего)');
select is((select count(*)::int from equipment_order_batches where request_id in (k(4162), k(4163), k(4164), k(4165), k(4166), k(4167))), 0, 'Ч10/TECH-02: неудавшийся пакет не оставляет отпечатка');
update club_settings set value = 'off' where club_id = k(4001) and key = 'equipment.parent_order';
select as_user(k(4013));
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb)), k(4168))$$, '55000', 'parent order disabled', 'Ч3: пакет при выключенном выключателе: отказ');

-- Ч16 (ревью #935): повтор уже созданного заказа возвращает его без проверки выключателя и каталога; доступ проверяется всегда
select as_pg();
select n_orders() as o2 \gset
select as_user(k(4013));
insert into res select 'a1s', eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, '  Аня  ', ' 7 ', k(4121));
select as_pg();
select is((select v->>'order_id' from res where k = 'a1s'), (select v->>'order_id' from res where k = 'a1'), 'Ч16: повтор при выключенном equipment.parent_order возвращает исходный заказ');
select is((select v->>'duplicate' from res where k = 'a1s'), 'true', 'Ч16: повтор при выключателе: duplicate = true');
delete from equipment_sizes where kit in ('Тренировочная форма', 'Дождевик') and size = 'L';
select as_user(k(4013));
insert into res select 'a1t', eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, '  Аня  ', ' 7 ', k(4121));
insert into res select 'bt1t', eq_parent_create_batch(jsonb_build_array(
  jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, 'inscription', 'Боря', 'number', '5'),
  jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb)), k(4161));
select as_pg();
select is((select v->>'order_id' from res where k = 'a1t'), (select v->>'order_id' from res where k = 'a1'), 'Ч16: повтор после удаления размера из каталога возвращает исходный заказ');
select is((select v->'orders' from res where k = 'bt1t'), (select v->'orders' from res where k = 'bt1'), 'Ч16: пакетный повтор после удаления размера и при выключателе: те же заказы');
select is((select v->>'duplicate' from res where k = 'bt1t'), 'true', 'Ч16: пакетный повтор: duplicate = true');
select as_user(k(4013));
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, 'Другая', ' 7 ', k(4121))$$, '22023', 'request id reused', 'Ч16: тот же ключ, другая надпись: отклонён');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, '  Аня  ', '8', k(4121))$$, '22023', 'request id reused', 'Ч16: тот же ключ, другой номер: отклонён');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, null, ' 7 ', k(4121))$$, '22023', 'request id reused', 'Ч16: тот же ключ, надпись убрана: отклонён');
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(4181))$$, '55000', 'parent order disabled', 'Ч16: новый запрос при выключенном приёме по-прежнему отклоняется');
select as_pg();
update player_guardians set consent_revoked_at = now() where player_id = k(4031) and user_id = k(4013);
select as_user(k(4013));
select throws_ok($$select eq_parent_create_order(k(4031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Тренировочная форма","size":"L","quantity":1}]'::jsonb, '  Аня  ', ' 7 ', k(4121))$$, '42501', 'forbidden', 'Ч16: повтор после потери доступа к ребёнку отклонён: сведения о заказе не раскрываются');
select throws_ok($$select eq_parent_create_batch(jsonb_build_array(jsonb_build_object('player_id', k(4032), 'lines', '[{"kit":"Тренировочная форма","size":"M","quantity":1}]'::jsonb, 'inscription', 'Боря', 'number', '5'), jsonb_build_object('player_id', k(4031), 'lines', '[{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb)), k(4161))$$, '42501', 'forbidden', 'Ч16: точный пакетный повтор после потери доступа к одному ребёнку отклонён');
select as_pg();
select is(n_orders(), :o2, 'Ч16: все повторы и отказы не создали заказов');
update player_guardians set consent_revoked_at = null where player_id = k(4031) and user_id = k(4013);
insert into equipment_sizes (club_id, kit, size, sort) select k(4001), x, 'L', 2 from unnest(array['Тренировочная форма', 'Дождевик']) x;
select as_user(k(4013));

-- Ч11: прямая запись у родителя по-прежнему закрыта
select throws_ok($$insert into equipment_orders (club_id, player_id, total, paid) values (k(4001), k(4031), 1, 0)$$, '42501', null, 'Ч11: прямой insert заказа запрещён');
select throws_ok($$update equipment_orders set total = 0$$, '42501', null, 'Ч11: прямой update заказа запрещён');
select throws_ok($$delete from equipment_order_lines$$, '42501', null, 'Ч11: прямой delete строк запрещён');
select as_pg();

-- Ч13: повторное применение (откат с отпечатком заказов проверяет concurrency_eq_parent_order.sh: в нём своя транзакция)
select ok(to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)') is not null, 'Ч12: админская eq_create_order на месте');
\i db/migrations/0238_eq_parent_order.sql
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('eq_parent_create_order', 'eq_parent_create_batch', 'eq_parent_make_order', 'eq_parent_batch_key')), 4, 'Ч13: повторное применение без ошибок и без дублей функций');

select * from finish();
rollback;
