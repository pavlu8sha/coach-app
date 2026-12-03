-- pgTAP: #652, каталог размеров и серверная локация (0237). Условия: docs/acceptance/eq-652-stage3-sizes-location-2026-12-03.md (Р1–Р9).
begin;
create extension if not exists pgtap;
select plan(63);

-- Права проверяются на базе с привилегиями по умолчанию Supabase: объекты миграции создаются заново и получают их автоматически.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
drop function if exists eq_kit_sizes(), eq_sizes_save(text, text[]), eq_size_assert(uuid, text, text), eq_player_location(uuid);
drop table if exists equipment_sizes;
\i db/migrations/0237_eq_sizes_location.sql

insert into clubs (id, name) values ('00000000-0000-0000-0000-0000006531c1', 'Клуб'), ('00000000-0000-0000-0000-0000006531c2', 'Чужой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000006531a1', 965301, 'Админ', true, '00000000-0000-0000-0000-0000006531c1'),
  ('00000000-0000-0000-0000-0000006531b1', 965302, 'Тренер', false, '00000000-0000-0000-0000-0000006531c1'),
  ('00000000-0000-0000-0000-0000006531b2', 965303, 'Родитель', false, '00000000-0000-0000-0000-0000006531c1'),
  ('00000000-0000-0000-0000-0000006531b3', 965304, 'Админ чужого клуба', true, '00000000-0000-0000-0000-0000006531c2');
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000006531e1', '00000000-0000-0000-0000-0000006531c1', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-0000006531e2', '00000000-0000-0000-0000-0000006531c1', 'U11', 'Ortachala'),
  ('00000000-0000-0000-0000-0000006531e3', '00000000-0000-0000-0000-0000006531c1', 'Без локации', null),
  ('00000000-0000-0000-0000-0000006531e4', '00000000-0000-0000-0000-0000006531c1', 'Пробелы', '   '),
  ('00000000-0000-0000-0000-0000006531e5', '00000000-0000-0000-0000-0000006531c2', 'Группа чужого клуба', 'Чужая локация');
insert into players (id, club_id, full_name, status, group_id) values
  ('00000000-0000-0000-0000-0000006531d1', '00000000-0000-0000-0000-0000006531c1', 'Аня', 'active', '00000000-0000-0000-0000-0000006531e1'),
  ('00000000-0000-0000-0000-0000006531d2', '00000000-0000-0000-0000-0000006531c1', 'Боря', 'active', '00000000-0000-0000-0000-0000006531e3'),
  ('00000000-0000-0000-0000-0000006531d3', '00000000-0000-0000-0000-0000006531c1', 'Вика', 'active', '00000000-0000-0000-0000-0000006531e4'),
  ('00000000-0000-0000-0000-0000006531d4', '00000000-0000-0000-0000-0000006531c1', 'Гена без группы', 'active', null),
  ('00000000-0000-0000-0000-0000006531d5', '00000000-0000-0000-0000-0000006531c2', 'Дима чужой', 'active', null),
  ('00000000-0000-0000-0000-0000006531d6', '00000000-0000-0000-0000-0000006531c1', 'Женя с группой чужого клуба', 'active', '00000000-0000-0000-0000-0000006531e5');
insert into equipment_catalog (club_id, kit, price, valid_from) values
  ('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', 100, '2026-09-01'),
  ('00000000-0000-0000-0000-0000006531c1', 'Спортивный костюм', 170, '2026-09-01'),
  ('00000000-0000-0000-0000-0000006531c1', 'Носки', 20, '2026-09-01'),
  ('00000000-0000-0000-0000-0000006531c1', 'Гетры', 25, '2026-09-01');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
-- Внутренняя функция вызывается из обёртки владельца: так она работает в контексте вошедшего, как из будущей родительской функции.
create function t_loc(p uuid) returns text language sql security definer set search_path = '' as $$ select public.eq_player_location(p) $$;
grant execute on function t_loc(uuid) to authenticated;
create function t_assert(c uuid, k text, s text) returns void language sql security definer set search_path = '' as $$ select public.eq_size_assert(c, k, s) $$;
grant execute on function t_assert(uuid, text, text) to authenticated;
create function t_sizes() returns text language sql stable set search_path = '' as $$ select coalesce(string_agg(size, ',' order by sort), '') from public.eq_kit_sizes() where kit = 'Тренировочная форма' $$;
grant execute on function t_sizes() to authenticated;

-- Р1, Р2: права и закрытая таблица
select ok(to_regclass('public.equipment_sizes') is not null, 'Р1: таблица есть');
select ok((select relrowsecurity from pg_class where oid = 'equipment_sizes'::regclass), 'Р1: RLS включён');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'public']) r cross join unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) pr
  where has_table_privilege(r, 'public.equipment_sizes', pr)), 0, 'Р1: ни у anon, authenticated, service_role, PUBLIC нет ни одной привилегии на таблицу (привилегии по умолчанию Supabase)');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'public']) r cross join unnest(array['select', 'insert', 'update', 'references']) pr
  where has_any_column_privilege(r, 'public.equipment_sizes', pr)), 0, 'Р1: и колоночных привилегий нет');
select ok(has_function_privilege('authenticated', 'eq_kit_sizes()', 'execute') and not has_function_privilege('anon', 'eq_kit_sizes()', 'execute'), 'Р2: eq_kit_sizes: authenticated да, anon нет');
select ok(has_function_privilege('authenticated', 'eq_sizes_save(text,text[])', 'execute') and not has_function_privilege('anon', 'eq_sizes_save(text,text[])', 'execute'), 'Р3: eq_sizes_save: authenticated да, anon нет');
select ok(not has_function_privilege('authenticated', 'eq_size_assert(uuid,text,text)', 'execute') and not has_function_privilege('anon', 'eq_size_assert(uuid,text,text)', 'execute') and not has_function_privilege('service_role', 'eq_size_assert(uuid,text,text)', 'execute'), 'Р4: eq_size_assert внутренняя');
select ok(not has_function_privilege('authenticated', 'eq_player_location(uuid)', 'execute') and not has_function_privilege('anon', 'eq_player_location(uuid)', 'execute') and not has_function_privilege('service_role', 'eq_player_location(uuid)', 'execute'), 'Р6: eq_player_location внутренняя');

-- Р8: сид (каталог в тесте создан после миграции, поэтому проверяем повторным запуском сидового блока через повтор файла)
\i db/migrations/0237_eq_sizes_location.sql
select is((select string_agg(size, ',' order by sort) from equipment_sizes where kit = 'Тренировочная форма'), '116,128,140,152,164,S,M,L,XL', 'Р8: тренировочная форма: размеры и порядок');
select is((select string_agg(size, ',' order by sort) from equipment_sizes where kit = 'Спортивный костюм'), '128,134,140,146,152,158,164,170,S,M,L,XL', 'Р8: костюм: размеры и порядок');
select is((select count(*)::int from equipment_sizes where kit = 'Носки'), 0, 'Р8: у носков списка нет');
select is((select count(*)::int from equipment_sizes where club_id = '00000000-0000-0000-0000-0000006531c2'), 0, 'Р8: у чужого клуба без каталога строк нет');
select is((select count(*)::int from equipment_sizes), 21, 'Р9: повторный запуск миграции без дублей (9 + 12)');

-- Р2: чтение
select throws_ok($$select * from eq_kit_sizes()$$, '42501', 'not authenticated', 'Р2: без входа нельзя');
select as_user('00000000-0000-0000-0000-0000006531b2');
select is(t_sizes(), '116,128,140,152,164,S,M,L,XL', 'Р2: родитель читает список в порядке');
select is((select count(*)::int from eq_kit_sizes()), 21, 'Р2: родитель видит списки своего клуба');
select throws_ok($$select * from equipment_sizes$$, '42501', null, 'Р1: прямой select закрыт');
select throws_ok($$insert into equipment_sizes (club_id, kit, size, sort) values ('00000000-0000-0000-0000-0000006531c1', 'Носки', 'M', 1)$$, '42501', null, 'Р1: прямой insert закрыт');
select as_user('00000000-0000-0000-0000-0000006531b3');
select is((select count(*)::int from eq_kit_sizes()), 0, 'Р2: админ чужого клуба чужих списков не видит');

-- Р3: сохранение: права
select as_user('00000000-0000-0000-0000-0000006531b2');
select throws_ok($$select eq_sizes_save('Носки', array['M'])$$, '42501', 'forbidden', 'Р3: родитель не сохраняет');
select as_user('00000000-0000-0000-0000-0000006531b1');
select throws_ok($$select eq_sizes_save('Носки', array['M'])$$, '42501', 'forbidden', 'Р3: тренер не сохраняет');
select as_user('00000000-0000-0000-0000-0000006531b3');
select throws_ok($$select eq_sizes_save('Носки', array['M'])$$, '22023', 'kit not in catalog', 'Р3: админ чужого клуба: позиции нет в его каталоге');

-- Р3: сохранение: проверки списка
select as_user('00000000-0000-0000-0000-0000006531a1');
select throws_ok($$select eq_sizes_save('Нет такой', array['M'])$$, '22023', 'kit not in catalog', 'Р3: позиции нет в каталоге');
select throws_ok($$select eq_sizes_save('Носки', array['M', ' '])$$, '22023', 'bad size list', 'Р3: пустой размер');
select throws_ok($$select eq_sizes_save('Носки', array['M', 'm'])$$, '22023', 'bad size list', 'Р3: дубль без учёта регистра');
select throws_ok($$select eq_sizes_save('Носки', array['1234567890123'])$$, '22023', 'bad size list', 'Р3: длиннее 12');
select throws_ok($$select eq_sizes_save('Носки', array['M', null])$$, '22023', 'bad size list', 'Р3: null в списке');
select throws_ok($$select eq_sizes_save('Носки', null)$$, '22023', 'bad size list', 'Р3: null вместо списка');
select throws_ok($$select eq_sizes_save('Носки', (select array_agg(g::text) from generate_series(1, 21) g))$$, '22023', 'bad size list', 'Р3: больше 20 размеров');
reset role;
select is((select count(*)::int from equipment_sizes where kit = 'Носки'), 0, 'Р3: после отказов список не изменился');
select as_user('00000000-0000-0000-0000-0000006531a1');
select eq_sizes_save('Носки', array['  Универсал  ']);
reset role;
select is((select string_agg(size, ',') from equipment_sizes where kit = 'Носки'), 'Универсал', 'Р3: пробелы по краям убираются');
select as_user('00000000-0000-0000-0000-0000006531a1');

-- Р4: проверка размера
select lives_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', '140')$$, 'Р4: размер из списка принят');
select lives_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', ' XL ')$$, 'Р4: пробелы по краям убираются');
select throws_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', '999')$$, '22023', 'bad size', 'Р4: размер вне списка');
select throws_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', 'xl')$$, '22023', 'bad size', 'Р4: регистр не прощается');
select throws_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', 'любой текст')$$, '22023', 'bad size', 'Р4: свободный текст не принимается');
select throws_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', null)$$, '22023', 'bad size', 'Р4: пустой размер не принимается');
select throws_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Гетры', 'M')$$, '22023', 'size list missing', 'Р4: у позиции нет списка');
select throws_ok($$select t_assert('00000000-0000-0000-0000-0000006531c2', 'Тренировочная форма', '140')$$, '22023', 'size list missing', 'Р4: чужой клуб: списка нет');

-- Р5: заказы не зависят от каталога (заказ вставлен владельцем, как при импорте)
reset role;
insert into equipment_orders (id, club_id, player_id, ordered_on, total, paid, location) values
  ('00000000-0000-0000-0000-000000653101', '00000000-0000-0000-0000-0000006531c1', '00000000-0000-0000-0000-0000006531d1', '2026-12-01', 100, 0, 'Isani');
insert into equipment_order_lines (order_id, kit, size, quantity, unit_price) values ('00000000-0000-0000-0000-000000653101', 'Тренировочная форма', '140', 1, 100);
select as_user('00000000-0000-0000-0000-0000006531a1');
select eq_sizes_save('Тренировочная форма', array['110', '116', '128']);
select is(t_sizes(), '110,116,128', 'Р3/Р5: список заменён целиком в порядке массива');
select is((select size || '/' || unit_price::text || '/' || o.total::text from equipment_order_lines l join equipment_orders o on o.id = l.order_id where o.id = '00000000-0000-0000-0000-000000653101'),
  '140/100.00/100.00', 'Р5: размер 140 убран из каталога, в заказе остался (цена и итог те же)');
select throws_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', '140')$$, '22023', 'bad size', 'Р5: новый заказ с убранным размером уже не пройдёт проверку');
select eq_sizes_save('Тренировочная форма', array[]::text[]);
select is((select count(*)::int from eq_kit_sizes() where kit = 'Тренировочная форма'), 0, 'Р3: пустой массив снимает список');
select throws_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', '116')$$, '22023', 'size list missing', 'Р3/Р4: после снятия списка размер не принимается');

-- Р6: локация
select is(t_loc('00000000-0000-0000-0000-0000006531d1'), 'Isani', 'Р6: локация группы');
select is(t_loc('00000000-0000-0000-0000-0000006531d2'), null, 'Р6: у группы нет локации: NULL');
select is(t_loc('00000000-0000-0000-0000-0000006531d3'), null, 'Р6: локация из пробелов: NULL');
select is(t_loc('00000000-0000-0000-0000-0000006531d4'), null, 'Р6: игрок без группы: NULL');
select is(t_loc('00000000-0000-0000-0000-0000006531d6'), null, 'Р6: игрок своего клуба с группой другого клуба: NULL, чужая локация не возвращается');
select throws_ok($$select t_loc('00000000-0000-0000-0000-0000006531d5')$$, '42501', 'forbidden', 'Р6: игрок другого клуба');
select throws_ok($$select t_loc('00000000-0000-0000-0000-0000006531ff')$$, 'P0002', 'player not found', 'Р6: игрока нет');
select as_user('00000000-0000-0000-0000-0000006531b2');
select is(t_loc('00000000-0000-0000-0000-0000006531d1'), 'Isani', 'Р6: родитель того же клуба получает ту же локацию');

-- Р7: перевод в другую группу
reset role;
update players set group_id = '00000000-0000-0000-0000-0000006531e2' where id = '00000000-0000-0000-0000-0000006531d1';
select is((select location from equipment_orders where id = '00000000-0000-0000-0000-000000653101'), 'Isani', 'Р7: старый заказ сохранил локацию');
select as_user('00000000-0000-0000-0000-0000006531a1');
select is(t_loc('00000000-0000-0000-0000-0000006531d1'), 'Ortachala', 'Р7: функция возвращает локацию новой группы');

-- Р13: SECURITY DEFINER с пустым search_path, права PUBLIC/anon, тени в pg_temp (ревью Павла по #926)
reset role;
select is((select count(*)::int from pg_proc p where p.oid in ('eq_kit_sizes()'::regprocedure, 'eq_sizes_save(text,text[])'::regprocedure, 'eq_size_assert(uuid,text,text)'::regprocedure, 'eq_player_location(uuid)'::regprocedure)
  and p.prosecdef and p.proconfig = array['search_path=""']), 4, 'Р13: все четыре функции SECURITY DEFINER с search_path = пусто');
select ok(not has_function_privilege('public', 'eq_kit_sizes()', 'execute') and not has_function_privilege('public', 'eq_sizes_save(text,text[])', 'execute')
  and not has_function_privilege('public', 'eq_size_assert(uuid,text,text)', 'execute') and not has_function_privilege('public', 'eq_player_location(uuid)', 'execute'), 'Р13: у PUBLIC нет EXECUTE ни на одной функции');
select ok(not has_table_privilege('public', 'equipment_sizes', 'select'), 'Р13: у PUBLIC нет доступа к таблице');

-- Объекты-тени в pg_temp, найденные раньше public, не должны влиять на функции. Миграция выполняется повторно, чтобы функции
-- перекомпилировались и не использовали планы, закэшированные в этом сеансе до появления теней (повтор безопасен: Р9).
\i db/migrations/0237_eq_sizes_location.sql
set local search_path = pg_temp, public;
create temp table equipment_sizes (club_id uuid, kit text, size text, sort int);
insert into pg_temp.equipment_sizes values ('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', 'SHADOW', 1);
create temp table equipment_catalog (club_id uuid, kit text, price numeric, valid_from date);
insert into pg_temp.equipment_catalog values ('00000000-0000-0000-0000-0000006531c1', 'Только в тени', 1, '2026-01-01');
create temp table players (id uuid, club_id uuid, group_id uuid);
insert into pg_temp.players values ('00000000-0000-0000-0000-0000006531d1', '00000000-0000-0000-0000-0000006531c2', '00000000-0000-0000-0000-0000006531e1');
create temp table groups (id uuid, club_id uuid, name text, location text);
insert into pg_temp.groups values ('00000000-0000-0000-0000-0000006531e2', '00000000-0000-0000-0000-0000006531c1', 'Тень', 'ТЕНЬ');
select as_user('00000000-0000-0000-0000-0000006531a1');
select eq_sizes_save('Спортивный костюм', array['X1', 'X2']);
select is((select string_agg(size, ',' order by sort) from eq_kit_sizes() where kit = 'Спортивный костюм'), 'X1,X2', 'Р13: сохранение и чтение идут в public.equipment_sizes при тени в pg_temp');
select is((select count(*)::int from eq_kit_sizes() where size = 'SHADOW'), 0, 'Р13: строки из теневой таблицы размеров не читаются');
select throws_ok($$select eq_sizes_save('Только в тени', array['M'])$$, '22023', 'kit not in catalog', 'Р13: теневой каталог не принимается');
select throws_ok($$select t_assert('00000000-0000-0000-0000-0000006531c1', 'Тренировочная форма', 'SHADOW')$$, '22023', 'bad size', 'Р13: размер из тени не проходит проверку');
select is(t_loc('00000000-0000-0000-0000-0000006531d1'), 'Ortachala', 'Р13: локация берётся из public.players/groups, а не из теней');
reset role;
select is((select count(*)::int from pg_temp.equipment_sizes), 1, 'Р13: теневая таблица размеров не изменена функциями');

select * from finish();
rollback;
