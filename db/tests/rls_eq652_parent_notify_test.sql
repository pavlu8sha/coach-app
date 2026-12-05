-- pgTAP: #652, этап 8, уведомления родителю о заказе экипировки (0260). Условия: docs/acceptance/eq-652-stage8-parent-notifications-2026-12-06.md (У1–У9).
begin;
create extension if not exists pgtap;
select plan(34);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты миграции создаются заново и получают их автоматически
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0260_eq_parent_notify.sql

create or replace function k(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000068' || lpad(n::text, 4, '0'))::uuid $$;
-- 8001-8002 клубы; 8011.. пользователи; 8021 группа; 8031.. дети; 8041.. ключи
insert into clubs (id, name) values (k(8001), 'Клуб'), (k(8002), 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (k(8011), 968001, 'Админ Секретный', true, k(8001)),
  (k(8012), 968002, 'Тренер', false, k(8001)),
  (k(8013), 968003, 'Родитель 1', false, k(8001)),
  (k(8014), 968004, 'Родитель 2', false, k(8001)),
  (k(8015), 968005, 'Родитель с отзывом', false, k(8001)),
  (k(8016), 968006, 'Посторонний родитель', false, k(8001)),
  (k(8017), 968007, 'Родитель без уведомлений', false, k(8001));
update users set notifications_enabled = false where id = k(8017);
insert into groups (id, club_id, name, location) values (k(8021), k(8001), 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values
  (k(8031), k(8001), 'Аня', 'active', k(8021)),
  (k(8032), k(8001), 'Боря', 'active', k(8021)),
  (k(8033), k(8001), 'Чужой ребёнок', 'active', k(8021));
insert into player_guardians (player_id, user_id, relation, consent_version, consent_given_at, consent_revoked_at) values
  (k(8031), k(8013), 'parent', 'v1', now(), null),
  (k(8031), k(8014), 'parent', 'v1', now(), null),
  (k(8031), k(8015), 'parent', 'v1', now(), now()),
  (k(8031), k(8017), 'parent', 'v1', now(), null),
  (k(8032), k(8013), 'parent', 'v1', now(), null),
  (k(8033), k(8016), 'parent', 'v1', now(), null);
insert into equipment_catalog (club_id, kit, price, valid_from) values
  (k(8001), 'Игровая форма', 150, '2026-09-01'), (k(8001), 'Дождевик', 110, '2026-09-01'), (k(8001), 'Носки', 20, '2026-09-01');
insert into equipment_sizes (club_id, kit, size, sort)
  select k(8001), x, s, o from unnest(array['Игровая форма', 'Дождевик', 'Носки']) x cross join (values ('M', 1), ('L', 2)) v(s, o);
insert into club_settings (club_id, key, value) values (k(8001), 'equipment.parent_order', 'on');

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
create or replace function oi(n text) returns uuid language sql stable as $$ select case when (select v from res where k = n) ? 'order_id' then ((select v from res where k = n)->>'order_id')::uuid else trim('"' from (select v::text from res where k = n))::uuid end $$;
-- число сообщений о заказах экипировки родителю: пользователь, подстрока текста (любая, если пусто)
create or replace function nn(u uuid, sub text default '') returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from notifications where user_id = u and kind = 'eq_order_parent' and text like '%' || sub || '%' $$;
create or replace function nn_all() returns int language sql stable security definer set search_path = public as $$ select count(*)::int from notifications where kind = 'eq_order_parent' $$;
create or replace function ntext(u uuid) returns text language sql stable security definer set search_path = public as $$ select string_agg(text, ' | ' order by created_at, id) from notifications where user_id = u and kind = 'eq_order_parent' $$;
create or replace function npl(u uuid) returns text language sql stable security definer set search_path = public as $$ select player_ids::text from notifications where user_id = u and kind = 'eq_order_parent' order by created_at, id limit 1 $$;
create or replace function ostate(o uuid) returns text language sql stable security definer set search_path = public as $$ select status from equipment_orders where id = o $$;
grant execute on function nn(uuid, text), nn_all(), ntext(uuid), npl(uuid), ostate(uuid) to authenticated;

-- Заказы родителя 1 (источник parent) и заказ администратора
select as_user(k(8013));
insert into res select 'o1', eq_parent_create_order(k(8031), '[{"kit":"Игровая форма","size":"M","quantity":1},{"kit":"Дождевик","size":"L","quantity":1}]'::jsonb, 'Аня', '7', k(8041));
insert into res select 'o2', eq_parent_create_order(k(8032), '[{"kit":"Игровая форма","size":"M","quantity":1}]'::jsonb, null, null, k(8042));
select as_pg();

-- У1: выключатель выключен (нет строки): ничего в очереди
select is(nn_all(), 0, 'У1: нет equipment.notify_parent: создание родителем ничего не ставит в очередь');
select as_user(k(8011));
select eq_set_order_status(oi('o2'), 'accepted');
select as_pg();
select is(nn_all(), 0, 'У1: нет строки настройки: смена статуса клубом ничего не ставит в очередь');
insert into club_settings (club_id, key, value) values (k(8001), 'equipment.notify_parent', 'off');
select as_user(k(8011));
select eq_set_order_status(oi('o2'), 'sewing');
select as_pg();
select is(nn_all(), 0, 'У1: значение off: ничего не ставится');

-- Включение
update club_settings set value = 'on' where club_id = k(8001) and key = 'equipment.notify_parent';

-- У2, У3: смена статуса клубом (заказ o1 ребёнка Ани)
select as_user(k(8011));
select eq_set_order_status(oi('o1'), 'accepted');
select as_pg();
select is(nn(k(8013)), 1, 'У2: родитель 1 получил одно сообщение о статусе');
select is(nn(k(8014)), 1, 'У2: родитель 2 того же ребёнка получил одно сообщение');
select is(nn(k(8015)), 0, 'У2: опекун с отозванным согласием не получает');
select is(nn(k(8017)), 0, 'У2: опекун с выключенными уведомлениями не получает');
select is(nn(k(8016)) + nn(k(8011)) + nn(k(8012)), 0, 'У2: посторонний родитель, администратор и тренер не получают');
select ok(ntext(k(8013)) like '%Аня%' and ntext(k(8013)) like '%принят%', 'У3: в тексте имя ребёнка и статус «принят»');
select is(npl(k(8013)), '{' || k(8031)::text || '}', 'У3: player_ids = ребёнок заказа (подавление по согласию в очереди)');
select ok(ntext(k(8013)) !~ '[₾0-9]{3,}' and ntext(k(8013)) not like '%Секретный%' and ntext(k(8013)) not like '%' || oi('o1')::text || '%', 'У3: нет сумм, имён сотрудников и идентификаторов');
select as_user(k(8011));
select eq_set_order_status(oi('o1'), 'sewing');
select eq_set_order_status(oi('o1'), 'ready');
select as_pg();
-- «Выдан» ставит синхронизация с выдачей вещей (0133): здесь запись статуса напрямую, как делает она
insert into equipment_order_status_history (order_id, status, changed_by) values (oi('o1'), 'issued', k(8011));
select is(nn(k(8013)), 4, 'У3: все четыре статуса сообщаются (принят, в пошиве, готов, выдан)');
select ok(ntext(k(8014)) like '%пошив%' and ntext(k(8014)) like '%готов%' and ntext(k(8014)) like '%выдан%', 'У3: тексты статусов на русском');

-- У4: свои действия родителя
select is(nn(k(8013)), 4, 'У4: создание родителем 1 не породило сообщения самому родителю 1');
select as_user(k(8013));
insert into res select 'p1', eq_parent_create_order(k(8031), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, k(8043));
select as_pg();
select is(nn(k(8014), 'оформл'), 0, 'У4: создание заказа родителем не сообщается и второму опекуну (создание не в перечне событий)');
select as_user(k(8013));
select eq_parent_edit_order(oi('p1'), '[{"kit":"Носки","size":"L","quantity":2}]'::jsonb, null, null);
select as_pg();
select is(nn(k(8013), 'изменён'), 0, 'У4: своя правка не сообщается родителю 1');
select is(nn(k(8014), 'изменён родителем'), 1, 'У4: правку родителя 1 получает второй опекун: «изменён родителем»');
select as_user(k(8013));
select eq_parent_cancel_order(oi('p1'), 'Передумали');
select as_pg();
select is(nn(k(8013), 'отменён'), 0, 'У4: своя отмена не сообщается родителю 1');
select is(nn(k(8014), 'отменён родителем'), 1, 'У4: отмену родителем получает второй опекун');
select ok(ntext(k(8014)) not like '%Передумали%', 'У3: причина отмены в сообщение не попадает');

-- События клуба: отмена, восстановление, правка; заказ клуба (создание администратором само не сообщается)
select as_user(k(8011));
insert into res select 'adm', to_jsonb(eq_create_order(k(8031), '[{"kit":"Носки","size":"M","quantity":1}]'::jsonb, null, null, false, 'Isani', null, k(8044)));
select as_pg();
select is(nn_all() - (select count(*)::int from notifications where kind = 'eq_order_parent' and user_id <> all (array[k(8013), k(8014)])), nn(k(8013)) + nn(k(8014)), 'У3: создание заказа администратором сообщений не порождает (сообщается смена статуса и события)');
select as_user(k(8011));
select eq_edit_order(oi('adm'), 'Надпись', '5', false, 'Isani', 20);
select as_pg();
select is(nn(k(8013), 'изменён клубом'), 1, 'У3: правка клубом сообщается');
select as_user(k(8011));
select eq_cancel_order(oi('adm'), 'тест');
select as_pg();
select is(nn(k(8013), 'отменён клубом'), 1, 'У3: отмена клубом сообщается');
select as_user(k(8011));
select eq_restore_order(oi('adm'), 'вернули', (eq_restore_preview(oi('adm')))->>'fingerprint');
select as_pg();
select is(nn(k(8013), 'восстановлен'), 1, 'У3: восстановление сообщается');
select ok(ntext(k(8013)) not like '%тест%' and ntext(k(8013)) not like '%вернули%', 'У3: причины и примечания клуба не попадают в сообщение');

-- У5: повтор того же статуса, импорт
select as_pg();
select nn_all() as before_dup \gset
insert into equipment_order_status_history (order_id, status, changed_by) values (oi('o1'), 'issued', k(8011));
select is(nn_all(), :before_dup, 'У5: повторная запись того же статуса сообщения не добавляет');
insert into equipment_orders (club_id, player_id, ordered_on, total, paid, status, source, installment) values (k(8001), k(8031), '2026-01-01', 0, 0, 'issued', 'import', false);
select is(nn_all(), :before_dup, 'У5: импортный заказ сообщения не порождает');

-- У6: сбой постановки не ломает операцию (AC-24)
create or replace function public.enqueue_notification(u uuid, k text, t text, pls uuid[]) returns void language plpgsql as $$ begin raise exception 'очередь недоступна'; end $$;
select as_user(k(8013));
insert into res select 'o3', eq_parent_create_order(k(8032), '[{"kit":"Носки","size":"L","quantity":1}]'::jsonb, null, null, k(8045));
select as_user(k(8011));
select lives_ok($$select eq_set_order_status(oi('o3'), 'accepted')$$, 'У6: ошибка очереди не роняет смену статуса');
select as_pg();
select is(ostate(oi('o3')), 'accepted', 'У6: статус сохранён несмотря на сбой уведомления');

-- У8: права
select ok(not has_function_privilege('anon', 'public.eq_notify_parent_status()', 'execute') and not has_function_privilege('authenticated', 'public.eq_notify_parent_status()', 'execute') and not has_function_privilege('service_role', 'public.eq_notify_parent_status()', 'execute') and not has_function_privilege('public', 'public.eq_notify_parent_status()', 'execute'), 'У8: триггерная функция статусов закрыта для всех ролей');
select ok(not has_function_privilege('anon', 'public.eq_notify_parent_event()', 'execute') and not has_function_privilege('authenticated', 'public.eq_notify_parent_event()', 'execute') and not has_function_privilege('service_role', 'public.eq_notify_parent_event()', 'execute') and not has_function_privilege('public', 'public.eq_notify_parent_event()', 'execute'), 'У8: триггерная функция событий закрыта для всех ролей');
select ok(not has_function_privilege('authenticated', 'public.eq_notify_parent_enabled(uuid)', 'execute') and not has_function_privilege('anon', 'public.eq_notify_parent_enabled(uuid)', 'execute'), 'У8: проверка выключателя закрыта');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('eq_notify_parent_status', 'eq_notify_parent_event', 'eq_notify_parent_enabled', 'eq_notify_parent_send') and p.prosecdef and p.proconfig = array['search_path=""']), 4, 'У8: четыре функции security definer с пустым search_path');

-- У9: повторный запуск
\i db/migrations/0260_eq_parent_notify.sql
select is((select count(*)::int from pg_trigger where tgname in ('equipment_status_notify_parent', 'equipment_events_notify_parent') and not tgisinternal), 2, 'У9: повторное применение без ошибок и без дублей триггеров');

select * from finish();
rollback;
