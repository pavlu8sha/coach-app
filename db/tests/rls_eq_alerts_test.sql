-- pgTAP: оповещение о заказах экипировки (0241): ежедневная сводка админам, экран «К пошиву», выключенное мгновенное сообщение.
-- Условия: docs/acceptance/eq-order-alerts-2026-12-04.md (А1–А7, Б1–Б10, В1).
begin;
create extension if not exists pgtap;
select plan(108);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты миграции создаются заново и получают их.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
drop function if exists eq_digest_run(), eq_sewing_summary(), eq_sewing_mark(uuid[], uuid), eq_sewing_unmark(uuid), eq_digest_enabled(uuid), eq_notify_each_enabled(uuid), eq_notify_each_order(), eq_sewing_lines_reset() cascade;
alter table equipment_order_lines drop column if exists sewing_batch_id;
drop table if exists equipment_sewing_batches;
set constraints equipment_admin_created_notice immediate; set constraints equipment_admin_created_notice deferred;
alter table equipment_orders drop column if exists digest_sent_at;

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000066' || lpad(n::text, 4, '0'))::uuid $$;
-- 5001-5002 клубы; 5011.. пользователи; 5021 группа; 5031.. дети; 5101.. ключи; 5201.. старые заказы
insert into clubs (id, name) values (k(5001), 'Клуб'), (k(5002), 'Чужой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values
  (k(5011), 966501, 'Админ', true, k(5001), true),
  (k(5012), 966502, 'Тренер', false, k(5001), true),
  (k(5013), 966503, 'Родитель', false, k(5001), true),
  (k(5014), 966504, 'Админ чужого клуба', true, k(5002), true),
  (k(5015), 966505, 'Второй админ', true, k(5001), true),
  (k(5016), 966506, 'Админ без уведомлений', true, k(5001), false);
insert into groups (id, club_id, name, location) values (k(5021), k(5001), 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values
  (k(5031), k(5001), 'Аня', 'active', k(5021)),
  (k(5032), k(5001), 'Боря', 'active', null),
  (k(5033), k(5002), 'Чужой', 'active', null);
insert into equipment_catalog (club_id, kit, price, valid_from) values
  (k(5001), 'Игровая форма', 150, '2026-09-01'), (k(5001), 'Шорты', 50, '2026-09-01'), (k(5001), 'Гамаши', 20, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort) values
  (k(5001), 'Игровая форма', 'S', 1), (k(5001), 'Игровая форма', 'M', 2), (k(5001), 'Игровая форма', 'L', 3),
  (k(5001), 'Шорты', 'M', 1), (k(5001), 'Шорты', 'L', 2);

-- Старые заказы до миграции: родительский и отменённый родительский (А2: помечаются учтёнными).
insert into equipment_orders (id, club_id, player_id, ordered_on, source, status) values
  (k(5201), k(5001), k(5031), '2026-11-01', 'parent', 'new'), (k(5202), k(5001), k(5031), '2026-11-02', 'parent', 'new');
insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values (k(5201), 'Игровая форма', 'M', 1, 150), (k(5202), 'Шорты', 'M', 1, 50);
select set_config('eq.op', 'cancel', true);
update equipment_orders set status = 'cancelled', status_before_cancel = 'new', cancelled_at = now() where id = k(5202);
select set_config('eq.op', '', true);

\i db/migrations/0241_eq_order_alerts.sql
\i db/migrations/0241_eq_order_alerts.sql
\i db/migrations/0246_eq_digest_admin_orders.sql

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
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end $$;
create or replace function as_service() returns void language plpgsql as $$
begin
  perform set_config('role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end $$;
create temp table res (k text, v jsonb);
grant all on res to authenticated, service_role;
create temp table o (name text primary key, id uuid);
grant all on o to authenticated, service_role;

-- Заказ с заданным составом [[позиция, размер, количество], ...]; создаётся под суперпользователем.
create or replace function mk_order(nm text, src text, st text, spec jsonb, pid uuid default null, cid uuid default k(5001)) returns uuid language plpgsql as $$
declare oid_ uuid := gen_random_uuid(); l jsonb;
begin
  insert into equipment_orders (id, club_id, player_id, ordered_on, source, status) values (oid_, cid, pid, current_date, src, 'new');
  for l in select * from jsonb_array_elements(spec) loop
    insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values (oid_, l->>0, nullif(l->>1, ''), (l->>2)::int, 10);
  end loop;
  if st = 'cancelled' then
    perform set_config('eq.op', 'cancel', true);
    update equipment_orders set status = 'cancelled', status_before_cancel = 'new', cancelled_at = now() where id = oid_;
    perform set_config('eq.op', '', true);
  elsif st <> 'new' then
    update equipment_orders set status = st where id = oid_;
  end if;
  insert into o values (nm, oid_);
  return oid_;
end $$;
create or replace function oid_of(nm text) returns uuid language sql stable as $$ select id from o where name = nm $$;
-- 0363: помощники фикстуры читают строки без RLS (строка чужого клуба нужна тесту как идентификатор).
create or replace function line_ids(names text[]) returns uuid[] language sql stable security definer as $$
  select coalesce(array_agg(l.id order by l.id), '{}') from equipment_order_lines l join o on o.id = l.order_id where o.name = any (names)
$$;
create or replace function line_of(nm text, kit_ text, size_ text) returns uuid language sql stable security definer as $$
  select l.id from equipment_order_lines l where l.order_id = oid_of(nm) and l.kit = kit_ and l.size is not distinct from nullif(size_, '')
$$;
create or replace function marked(nm text) returns int language sql stable as $$
  select count(*)::int from equipment_order_lines where order_id = oid_of(nm) and sewing_batch_id is not null
$$;
create or replace function summ() returns jsonb language sql stable as $$ select public.eq_sewing_summary() $$;
grant execute on function summ(), oid_of(text), line_ids(text[]), line_of(text, text, text) to authenticated;
grant select on o to authenticated;

-- ===== Структура, права, укрепление (А6, Б8, В1) =====
select ok(to_regprocedure('public.eq_digest_run()') is not null, 'А1: eq_digest_run есть');
select ok(to_regprocedure('public.eq_sewing_summary()') is not null, 'Б1: eq_sewing_summary есть');
select ok(to_regprocedure('public.eq_sewing_mark(uuid[],uuid)') is not null, 'Б4: eq_sewing_mark есть');
select ok(to_regprocedure('public.eq_sewing_unmark(uuid)') is not null, 'Б6: eq_sewing_unmark есть');
select ok(has_function_privilege('service_role', 'eq_digest_run()', 'execute') and not has_function_privilege('authenticated', 'eq_digest_run()', 'execute')
  and not has_function_privilege('anon', 'eq_digest_run()', 'execute') and not has_function_privilege('public', 'eq_digest_run()', 'execute'), 'А6: eq_digest_run только у service_role');
select ok((select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')
  and not has_function_privilege('service_role', f, 'execute') and not has_function_privilege('public', f, 'execute'))
  from unnest(array['eq_sewing_summary()', 'eq_sewing_mark(uuid[],uuid)', 'eq_sewing_unmark(uuid)']) f), 'Б8: функции «К пошиву» только у authenticated');
select ok((select bool_and(not has_function_privilege(r, f, 'execute'))
  from unnest(array['eq_digest_enabled(uuid)', 'eq_notify_each_enabled(uuid)', 'eq_notify_each_order()', 'eq_sewing_lines_reset()']) f
  cross join unnest(array['anon', 'authenticated', 'service_role', 'public']) r), 'А6/Б8: внутренние функции и триггерные закрыты для клиентов');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
  and p.proname in ('eq_digest_run', 'eq_sewing_summary', 'eq_sewing_mark', 'eq_sewing_unmark', 'eq_digest_enabled', 'eq_notify_each_enabled', 'eq_notify_each_order', 'eq_sewing_lines_reset')
  and p.prosecdef and p.proconfig = array['search_path=public, pg_temp']), 8, 'А6/Б8: все восемь функций security definer с search_path = public, pg_temp');
select ok(to_regclass('public.equipment_sewing_batches') is not null and (select relrowsecurity from pg_class where oid = 'public.equipment_sewing_batches'::regclass), 'Б8: таблица передач есть, RLS включён');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'public']) r cross join unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) pr
  where has_table_privilege(r, 'public.equipment_sewing_batches', pr)), 0, 'Б8: у клиентских ролей и PUBLIC на таблицу передач привилегий нет');
select ok(not has_table_privilege('authenticated', 'public.equipment_order_lines', 'update') and not has_table_privilege('authenticated', 'public.equipment_orders', 'update'), 'Б8: прямого UPDATE строк и заказов у authenticated по-прежнему нет');
select ok(exists (select 1 from pg_trigger where tgname = 'equipment_orders_notify_each' and tgrelid = 'public.equipment_orders'::regclass and tgdeferrable and tginitdeferred), 'А7: триггер мгновенного сообщения отложенный (после строк заказа)');
select ok((select digest_sent_at is not null from equipment_orders where id = k(5201)), 'А2/В1: старый родительский заказ помечен учтённым');
select ok((select digest_sent_at is not null from equipment_orders where id = k(5202)), 'А2/В1: старый отменённый заказ помечен учтённым');

-- ===== А1–А5: ежедневная сводка =====
select as_pg();
select mk_order('d1', 'parent', 'new', '[["Игровая форма","M",2],["Игровая форма","L",1],["Шорты","M",1]]', k(5031));
select mk_order('d2', 'parent', 'new', '[["Игровая форма","M",1],["Гамаши","",2]]', k(5032));
select mk_order('d3', 'admin', 'new', '[["Шорты","L",5]]', k(5031));
select mk_order('d4', 'parent', 'cancelled', '[["Игровая форма","S",9]]', k(5031));
select mk_order('dx', 'parent', 'new', '[["Игровая форма","M",1]]', k(5033), k(5002));

-- А2: выключатель выключен — ничего не отправляется и заказы не помечаются
select as_service();
insert into res select 'run_off', to_jsonb(eq_digest_run());
select as_pg();
select is((select v from res where k = 'run_off'), '0'::jsonb, 'А2: выключено — сообщений 0');
select is((select count(*)::int from notifications where kind = 'eq_digest'), 0, 'А2: выключено — в очереди пусто');
select is((select count(*)::int from equipment_orders where id in (oid_of('d1'), oid_of('d2')) and digest_sent_at is not null), 0, 'А2: выключено — заказы не помечены');
insert into club_settings (club_id, key, value) values (k(5001), 'equipment.digest', 'off');
select as_service();
insert into res select 'run_off2', to_jsonb(eq_digest_run());
select as_pg();
select is((select v from res where k = 'run_off2'), '0'::jsonb, 'А2: значение off — сообщений 0');

-- А6: клиенты не вызывают
select as_user(k(5011));
select throws_ok($$select eq_digest_run()$$, '42501', null, 'А6: администратор не может вызвать сводку');
select as_user(k(5013));
select throws_ok($$select eq_digest_run()$$, '42501', null, 'А6: родитель не может вызвать сводку');
select as_anon();
select throws_ok($$select eq_digest_run()$$, '42501', null, 'А6: anon не может вызвать сводку');
select as_pg();

-- А1/А5: включено
update club_settings set value = ' ДА ' where club_id = k(5001) and key = 'equipment.digest';
select as_service();
insert into res select 'run1', to_jsonb(eq_digest_run());
select as_pg();
select is((select v from res where k = 'run1'), '2'::jsonb, 'А5: два администратора с включёнными уведомлениями, два сообщения');
select is((select count(*)::int from notifications where kind = 'eq_digest'), 2, 'А5: в очереди два сообщения eq_digest');
select is((select count(distinct user_id)::int from notifications where kind = 'eq_digest' and user_id in (k(5011), k(5015))), 2, 'А5: получатели — администраторы клуба');
select is((select count(*)::int from notifications where kind = 'eq_digest' and user_id in (k(5014), k(5016), k(5012), k(5013))), 0, 'А5: чужой админ, админ без уведомлений, тренер и родитель не получают');
select is((select count(*)::int from notifications where kind = 'eq_digest' and state = 'pending' and player_ids is null), 2, 'А5: сообщения общие (player_ids пусто), ожидают отправки');
select is((select text from notifications where kind = 'eq_digest' and user_id = k(5011)),
  E'🧵 Заказы экипировки за сутки\n\nГамаши\n  без размера — 2\nИгровая форма\n  M — 3\n  L — 1\nШорты\n  M — 1\n  L — 5\n\nИтого: 12 шт., заказов: 3\nПередать в пошив: приложение → Экипировка → К пошиву',
  'А1/А5: текст сводки: заказы родителей и админа, не отменённые, группировка по позиции и размеру (0246)');
select is((select count(*)::int from equipment_orders where id in (oid_of('d1'), oid_of('d2'), oid_of('d3')) and digest_sent_at is not null), 3, 'А3: заказы родителей и админа помечены (0246)');
select is((select count(*)::int from equipment_orders where id in (oid_of('d4'), oid_of('dx')) and digest_sent_at is not null), 0, 'А1: отменённый и чужого клуба не помечены');

-- А3: повтор не дублирует
select as_service();
insert into res select 'run2', to_jsonb(eq_digest_run());
select as_pg();
select is((select v from res where k = 'run2'), '0'::jsonb, 'А3/А2: повторный запуск — 0, тишина');
select is((select count(*)::int from notifications where kind = 'eq_digest'), 2, 'А3: сообщений по-прежнему два');

-- Новый заказ после сводки
select mk_order('d5', 'parent', 'accepted', '[["Шорты","L",2]]', k(5031));
select as_service();
insert into res select 'run3', to_jsonb(eq_digest_run());
select as_pg();
select is((select v from res where k = 'run3'), '2'::jsonb, 'А3: следующая сводка только про новый заказ');
select is((select count(*)::int from notifications where kind = 'eq_digest' and user_id = k(5011)
  and text = E'🧵 Заказы экипировки за сутки\n\nШорты\n  L — 2\n\nИтого: 2 шт., заказов: 1\nПередать в пошив: приложение → Экипировка → К пошиву'), 1,
  'А3: во вторую сводку попал только новый заказ');

-- А4: отмена до сводки: заказ не попадает, после восстановления попадёт
select mk_order('d6', 'parent', 'cancelled', '[["Гамаши","",4]]', k(5031));
select as_service();
insert into res select 'run4', to_jsonb(eq_digest_run());
select as_pg();
select is((select v from res where k = 'run4'), '0'::jsonb, 'А4: отменённый до сводки заказ в неё не попадает');

-- А2/А3 (замечание ревью): нет получателей — заказы не помечаются и попадут в сводку, когда получатель появится
update users set notifications_enabled = false where id in (k(5011), k(5015));
select mk_order('d7', 'parent', 'new', '[["Шорты","M",1]]', k(5031));
select as_service();
insert into res select 'run_norecip', to_jsonb(eq_digest_run());
select as_pg();
select is((select v from res where k = 'run_norecip'), '0'::jsonb, 'А2: нет получателей — сообщений 0');
select is((select digest_sent_at from equipment_orders where id = oid_of('d7')), null, 'А2: нет получателей — заказ не помечен учтённым');
update users set notifications_enabled = true where id = k(5011);
select as_service();
insert into res select 'run_recip', to_jsonb(eq_digest_run());
select as_pg();
select is((select v from res where k = 'run_recip'), '1'::jsonb, 'А3: получатель появился — одно сообщение');
select is((select count(*)::int from notifications where kind = 'eq_digest' and user_id = k(5011)
  and text = E'🧵 Заказы экипировки за сутки\n\nШорты\n  M — 1\n\nИтого: 1 шт., заказов: 1\nПередать в пошив: приложение → Экипировка → К пошиву'), 1, 'А3: заказ из периода без получателей вошёл в сводку');
select ok((select digest_sent_at is not null from equipment_orders where id = oid_of('d7')), 'А3: заказ помечен после постановки в очередь');
update users set notifications_enabled = true where id = k(5015);

-- А5: длинный список обрезается
select mk_order('big', 'parent', 'new', '[]', k(5031));
insert into equipment_order_lines (order_id, kit, size, quantity, unit_price)
  select oid_of('big'), 'Позиция ' || lpad(g::text, 3, '0'), null, 1, 10 from generate_series(1, 150) g;
select as_service();
insert into res select 'run5', to_jsonb(eq_digest_run());
select as_pg();
select is((select count(*)::int from notifications where kind = 'eq_digest' and user_id = k(5011)
  and length(text) <= 3500 and text like '%и ещё %' and text like '%К пошиву%' and text like '%Итого: 150 шт., заказов: 1%'), 1,
  'А5: длинный список обрезан до 3500 знаков, итог и подсказка на месте');

-- ===== А7: мгновенное сообщение (выключено по умолчанию) =====
select as_pg();
select is((select count(*)::int from notifications where kind = 'eq_order'), 0, 'А7: до включения сообщений на заказ нет');
select mk_order('n0', 'parent', 'new', '[["Игровая форма","M",1]]', k(5031));
set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from notifications where kind = 'eq_order'), 0, 'А7: настройки нет — выключено');
insert into club_settings (club_id, key, value) values (k(5001), 'equipment.notify_each', 'maybe');
select mk_order('n0b', 'parent', 'new', '[["Игровая форма","M",1]]', k(5031));
set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from notifications where kind = 'eq_order'), 0, 'А7: непонятное значение — выключено');
update club_settings set value = 'on' where club_id = k(5001) and key = 'equipment.notify_each';
select mk_order('n1', 'parent', 'new', '[["Игровая форма","M",2],["Шорты","L",1]]', k(5031));
select mk_order('n2', 'admin', 'new', '[["Шорты","L",1]]', k(5031));
set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from notifications where kind = 'eq_order'), 2, 'А7: включено — одно сообщение каждому админу, заказ админа без сообщения');
select is((select text from notifications where kind = 'eq_order' and user_id = k(5011)), 'Новый заказ экипировки: Игровая форма M × 2, Шорты L × 1', 'А7: текст без имени ребёнка');
select is((select count(*)::int from notifications where kind = 'eq_order' and user_id in (k(5014), k(5016), k(5012), k(5013))), 0, 'А7: чужой админ, админ без уведомлений, тренер, родитель не получают');
select is((select count(*)::int from notifications where kind = 'eq_order' and text like '%Аня%'), 0, 'А7: имени ребёнка в сообщении нет');

-- ===== Б: «К пошиву». Чистый набор заказов =====
delete from notifications;
delete from equipment_orders where club_id in (k(5001), k(5002));
delete from o;
select mk_order('s1', 'parent', 'new', '[["Игровая форма","M",2],["Шорты","L",1]]', k(5031));
update equipment_orders set inscription = 'АНЯ', number = '7' where id = oid_of('s1');
select mk_order('s2', 'admin', 'accepted', '[["Игровая форма","M",1],["Игровая форма","S",1]]', k(5032));
select mk_order('s3', 'parent', 'cancelled', '[["Игровая форма","L",4]]', k(5031));
select mk_order('s4', 'admin', 'sewing', '[["Шорты","M",3]]', k(5031));
select mk_order('s5', 'admin', 'issued', '[["Шорты","M",1]]', k(5031));
select mk_order('sx', 'parent', 'new', '[["Игровая форма","M",1]]', k(5033), k(5002));

-- Б1: доступ
select as_user(k(5012));
select throws_ok($$select eq_sewing_summary()$$, '42501', null, 'Б8: тренер не видит «К пошиву»');
select as_user(k(5013));
select throws_ok($$select eq_sewing_summary()$$, '42501', null, 'Б8: родитель не видит «К пошиву»');
select as_anon();
select throws_ok($$select eq_sewing_summary()$$, '42501', null, 'Б8: anon не видит «К пошиву»');

-- Б1: сводка
select as_user(k(5011));
insert into res select 's0', summ();
select as_pg();
select is((select jsonb_array_length(v->'rows') from res where k = 's0'), 3, 'Б1: три строки сводки (отменённый, «пошив», «выдан» и чужой клуб не входят)');
select is((select v->'rows'->0 from res where k = 's0'), '{"kit":"Игровая форма","size":"S","qty":1,"orders":1}'::jsonb, 'Б1: Игровая форма S');
select is((select v->'rows'->1 from res where k = 's0'), '{"kit":"Игровая форма","size":"M","qty":3,"orders":2}'::jsonb, 'Б1: Игровая форма M: 3 шт. из двух заказов (родитель и админ вместе), размеры по списку');
select is((select v->'rows'->2 from res where k = 's0'), '{"kit":"Шорты","size":"L","qty":1,"orders":1}'::jsonb, 'Б1: Шорты L');
select is((select (v->>'total_qty')::int || '/' || (v->>'total_orders')::int from res where k = 's0'), '5/2', 'Б2: итого 5 шт., заказов 2');
select is((select jsonb_array_length(v->'lines') from res where k = 's0'), 4, 'Б1: детализация — четыре строки');
select ok((select exists (select 1 from jsonb_array_elements(v->'lines') l where l->>'player' = 'Аня' and l->>'group' = 'U9' and l->>'inscription' = 'АНЯ' and l->>'number' = '7' and l->>'kit' = 'Шорты')
  from res where k = 's0'), 'Б1: в детализации игрок, группа, надпись и номер');
select is((select jsonb_array_length(v->'batches') from res where k = 's0'), 0, 'Б2: передач ещё не было');
select as_user(k(5014));
insert into res select 'sx0', summ();
select as_pg();
select is((select (v->>'total_qty')::int from res where k = 'sx0'), 1, 'Б1: админ чужого клуба видит только свой заказ');

-- Б4: отметка
select as_user(k(5011));
insert into res select 'm1', eq_sewing_mark(line_ids(array['s1', 's2']), k(5101));
select as_pg();
select is((select (v->>'qty')::int from res where k = 'm1'), 5, 'Б4: передано 5 шт.');
select is((select v->>'duplicate' from res where k = 'm1'), 'false', 'Б4: duplicate = false');
select is((select count(*)::int from equipment_order_lines where sewing_batch_id = (select (v->>'batch_id')::uuid from res where k = 'm1')), 4, 'Б4: у четырёх строк проставлена передача');
select is((select status from equipment_orders where id = oid_of('s1')) || '/' || (select status from equipment_orders where id = oid_of('s2')), 'new/accepted', 'Б4: статусы заказов не изменились');
select as_user(k(5011));
insert into res select 's1', summ();
select as_pg();
select is((select jsonb_array_length(v->'rows') || '/' || (v->>'total_qty') from res where k = 's1'), '0/0', 'Б4: после отметки список пуст');
select is((select v->'batches'->0->>'qty' || '/' || (v->'batches'->0->>'can_undo') from res where k = 's1'), '5/true', 'Б2: передача в блоке «Передано раньше», отменить можно');
select is((select v->'batches'->0->>'by' from res where k = 's1'), 'Админ', 'Б2: указан, кто передал');

-- Б5: идемпотентность и отказы
select as_user(k(5011));
insert into res select 'm1b', eq_sewing_mark(line_ids(array['s1', 's2']), k(5101));
select as_pg();
select is((select v->>'duplicate' from res where k = 'm1b'), 'true', 'Б5: повтор с тем же ключом — duplicate = true');
select is((select v->>'batch_id' from res where k = 'm1b'), (select v->>'batch_id' from res where k = 'm1'), 'Б5: та же передача');
select is((select count(*)::int from equipment_sewing_batches), 1, 'Б5: передача одна');
select as_user(k(5011));
select throws_ok($$select eq_sewing_mark('{}'::uuid[], k(5102))$$, '22023', 'bad lines', 'Б5: пустой список');
select throws_ok($$select eq_sewing_mark(null, k(5102))$$, '22023', 'bad lines', 'Б5: список null');
select throws_ok($$select eq_sewing_mark(line_ids(array['s1']), null)$$, '22023', 'request id required', 'Б5: без ключа');
select throws_ok($$select eq_sewing_mark((select array_agg(gen_random_uuid()) from generate_series(1, 501)), k(5102))$$, '22023', 'bad lines', 'Б5: больше 500 строк');
select throws_ok($$select eq_sewing_mark(array[line_of('s1', 'Шорты', 'L')], k(5103))$$, '22023', 'already sent', 'Б5: строка уже передана');
select throws_ok($$select eq_sewing_mark(array[line_of('s3', 'Игровая форма', 'L')], k(5104))$$, '22023', 'order cancelled', 'Б5: строка отменённого заказа');
select throws_ok($$select eq_sewing_mark(array[line_of('s4', 'Шорты', 'M')], k(5105))$$, '22023', 'not eligible', 'Б5: заказ уже в статусе «Начался пошив»');
select throws_ok($$select eq_sewing_mark(array[gen_random_uuid()], k(5106))$$, '22023', 'line not found', 'Б5: строки нет');
select throws_ok($$select eq_sewing_mark(line_ids(array['sx']), k(5107))$$, '22023', 'line not found', 'Б5: строка чужого клуба (не раскрываем существование)');
select as_user(k(5012));
select throws_ok($$select eq_sewing_mark(line_ids(array['s1']), k(5108))$$, '42501', null, 'Б8: тренер не отмечает');
select as_user(k(5013));
select throws_ok($$select eq_sewing_mark(line_ids(array['s1']), k(5108))$$, '42501', null, 'Б8: родитель не отмечает');
select as_anon();
select throws_ok($$select eq_sewing_mark(line_ids(array['s1']), k(5108))$$, '42501', null, 'Б8: anon не отмечает');
select as_pg();

-- Б5: всё или ничего; Б4: новая строка после передачи попадает в список
select mk_order('s6', 'parent', 'new', '[["Шорты","M",1]]', k(5031));
select as_user(k(5011));
select throws_ok($$select eq_sewing_mark(array[line_of('s6', 'Шорты', 'M'), line_of('s3', 'Игровая форма', 'L')], k(5109))$$, '22023', 'order cancelled', 'Б5: смесь годной и отменённой строки отклонена');
select as_pg();
select is(marked('s6'), 0, 'Б5: при отказе годная строка не отмечена (всё или ничего)');
select is((select count(*)::int from equipment_sewing_batches), 1, 'Б5: при отказе передача не создана');
insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values (oid_of('s1'), 'Гамаши', null, 1, 20);
select as_user(k(5011));
insert into res select 's2', summ();
select as_pg();
select is((select string_agg((r->>'kit') || ':' || coalesce(r->>'size', '-') || ':' || (r->>'qty'), ',' order by ord) from res, jsonb_array_elements(v->'rows') with ordinality t(r, ord) where k = 's2'),
  'Гамаши:-:1,Шорты:M:1', 'Б4: строка, добавленная в уже переданный заказ, и новый заказ попадают в список');

-- Б10: правка позиции, размера или количества снимает отметку; остальное нет
update equipment_order_lines set unit_price = 11 where id = line_of('s2', 'Игровая форма', 'S');
select is(marked('s2'), 2, 'Б10: смена цены не снимает отметку');
update equipment_order_lines set size = 'L' where id = line_of('s1', 'Игровая форма', 'M');
select is(marked('s1'), 1, 'Б10: смена размера снимает отметку у этой строки');
update equipment_order_lines set quantity = 3 where id = line_of('s2', 'Игровая форма', 'S');
select is(marked('s2'), 1, 'Б10: смена количества снимает отметку');
update equipment_order_lines set quantity = 1 where id = line_of('s2', 'Игровая форма', 'S');

-- Б6: отмена передачи
select as_user(k(5011));
insert into res select 'm2', eq_sewing_mark(array[line_of('s1', 'Гамаши', null), line_of('s1', 'Игровая форма', 'L'), line_of('s6', 'Шорты', 'M'), line_of('s2', 'Игровая форма', 'S')], k(5102));
select as_pg();
select is((select (v->>'qty')::int from res where k = 'm2'), 1 + 2 + 1 + 1, 'Б4: вторая передача 5 шт. (размер L у s1 теперь 2 шт.)');
select as_user(k(5011));
select throws_ok($$select eq_sewing_unmark((select (v->>'batch_id')::uuid from res where k = 'm1'))$$, '22023', 'not latest', 'Б6: первую передачу нельзя снять раньше последней');
select throws_ok($$select eq_sewing_unmark(gen_random_uuid())$$, '22023', 'batch not found', 'Б6: передачи нет');
select as_user(k(5014));
select throws_ok($$select eq_sewing_unmark((select (v->>'batch_id')::uuid from res where k = 'm2'))$$, '22023', 'batch not found', 'Б6: админ чужого клуба не находит передачу');
select as_user(k(5012));
select throws_ok($$select eq_sewing_unmark((select (v->>'batch_id')::uuid from res where k = 'm2'))$$, '42501', null, 'Б8: тренер не снимает передачу');
select as_anon();
select throws_ok($$select eq_sewing_unmark((select (v->>'batch_id')::uuid from res where k = 'm2'))$$, '42501', null, 'Б8: anon не снимает передачу');
-- заказ отменили после передачи: его строка заморожена, снятие не падает
select as_user(k(5011));
select eq_cancel_order(oid_of('s6'), 'тест');
insert into res select 'u2', eq_sewing_unmark((select (v->>'batch_id')::uuid from res where k = 'm2'));
select as_pg();
select is((select (v->>'restored')::int from res where k = 'u2'), 3, 'Б6: возвращено 3 строки (строка отменённого заказа остаётся)');
select is(marked('s6'), 1, 'Б6: строка отменённого заказа не тронута');
select is(marked('s1'), 1, 'Б6: у s1 остаётся отметка первой передачи (Шорты L)');
select as_user(k(5011));
select throws_ok($$select eq_sewing_unmark((select (v->>'batch_id')::uuid from res where k = 'm2'))$$, '22023', 'already undone', 'Б6: повторное снятие отклонено');
insert into res select 's3', summ();
select as_pg();
select is((select string_agg((r->>'kit') || ':' || coalesce(r->>'size', '-') || ':' || (r->>'qty'), ',' order by ord) from res, jsonb_array_elements(v->'rows') with ordinality t(r, ord) where k = 's3'),
  'Гамаши:-:1,Игровая форма:S:1,Игровая форма:L:2', 'Б6: после снятия строки снова в списке');
select is((select jsonb_array_length(v->'batches') || '/' || (v->'batches'->0->>'can_undo') from res where k = 's3'), '1/true', 'Б2/Б6: в списке только неснятая передача, её снять можно');
select as_user(k(5011));
insert into res select 'u1', eq_sewing_unmark((select (v->>'batch_id')::uuid from res where k = 'm1'));
select as_pg();
select is((select (v->>'restored')::int from res where k = 'u1'), 2, 'Б6: первая передача снята, возвращено 2 строки');
select is((select count(*)::int from equipment_order_lines l join o on o.id = l.order_id where l.sewing_batch_id is not null), 1, 'Б6: отмеченной осталась только строка отменённого заказа');
select is((select count(*)::int from equipment_sewing_batches where undone_at is not null and undone_by is not null), 2, 'Б6: в передачах записано, кто и когда снял');

-- Б7: журнал
select is((select count(*)::int from equipment_order_events where event = 'sewing_mark'), 5, 'Б7: событий передачи 5 (по заказу на передачу)');
select is((select count(*)::int from equipment_order_events where event = 'sewing_unmark'), 4, 'Б7: событий снятия 4 (заказ отменённый к снятию пропущен)');
select is((select data->>'qty' from equipment_order_events where event = 'sewing_mark' and order_id = oid_of('s2') order by id limit 1), '2', 'Б7: в событии количество штук заказа');

-- Б8: прямые записи клиента запрещены
select as_user(k(5011));
select throws_ok($$update equipment_order_lines set sewing_batch_id = null$$, '42501', null, 'Б8: прямой UPDATE строк запрещён');
select throws_ok($$select count(*) from equipment_sewing_batches$$, '42501', null, 'Б8: таблица передач закрыта для чтения');
select as_pg();

select * from finish();
rollback;
