-- pgTAP: #269 шаг 1, журнал расходов клуба для Owner (0250). Условия: docs/acceptance/owner-finance-269-expenses-2026-12-04.md (Р1–Р9, Р17).
begin;
create extension if not exists pgtap;
select plan(67);

create function pg_temp.leaks() returns text language sql as $$
  select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'owner_private' and a.grantee = 0
    union all
    select 'table:' || c.relname || ':' || r || ':' || pr from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr
      where n.nspname = 'owner_private' and c.relname in ('expenses', 'expense_categories') and has_table_privilege(r, c.oid, pr)
    union all
    select 'public.' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'service_role']) r
      where n.nspname = 'public' and p.proname like 'owner\_expense%' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'public.' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'public' and p.proname like 'owner\_expense%' and a.grantee = 0
    union all
    select 'public.' || p.proname || ':noauth' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'owner\_expense%' and not has_function_privilege('authenticated', p.oid, 'execute')
  ) q(x)
$$;

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0250_owner_expenses.sql
select is(pg_temp.leaks(), '', 'Р2: при привилегиях по умолчанию Supabase прав нет, кроме authenticated на RPC');
\i db/migrations/0250_owner_expenses.sql
-- 0278 (#1023) пересоздаёт функции с p_request и удаляет прежние сигнатуры, которые вернул повтор старой миграции
\i db/migrations/0278_owner_request_id.sql
select is(pg_temp.leaks(), '', 'Р2: повторный запуск миграции: прав по-прежнему нет');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname like '%expense%' and not (p.prosecdef and p.proconfig = array['search_path=""'])), 0, 'Р2: все функции расходов SECURITY DEFINER с search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname like '%expense%' and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'Р2: нет динамического SQL и обработчиков exception when');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269e0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269e0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269e0a01', 926931, 'Админ',   true,  '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a03', 926933, 'Тренер',  false, '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a04', 926934, 'Родитель', false, '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a05', 926935, 'Гость',   false, null),
  ('00000000-0000-0000-0000-0000269e0a06', 926936, 'Владелец А', false, '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a07', 926937, 'Владелец Б', false, '00000000-0000-0000-0000-0000269e0c02'),
  ('00000000-0000-0000-0000-0000269e0a08', 926938, 'Бывший владелец', false, '00000000-0000-0000-0000-0000269e0c01'),
  ('00000000-0000-0000-0000-0000269e0a09', 926939, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000269e0b01', '00000000-0000-0000-0000-0000269e0a06', 'owner', '00000000-0000-0000-0000-0000269e0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269e0b02', '00000000-0000-0000-0000-0000269e0a07', 'owner', '00000000-0000-0000-0000-0000269e0c02', 'тест'),
  ('00000000-0000-0000-0000-0000269e0b03', '00000000-0000-0000-0000-0000269e0a08', 'owner', '00000000-0000-0000-0000-0000269e0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269e0b04', '00000000-0000-0000-0000-0000269e0a09', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000269e0b03';
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- Владелец Б: своя категория и расход (для проверки изоляции)
select as_user('00000000-0000-0000-0000-0000269e0a07');
create temp table bcat on commit drop as select public.owner_expense_category_save(null, 'Аренда Б') j;
create temp table bexp on commit drop as
  select public.owner_expense_add((select (j ->> 'id')::uuid from bcat), current_date - 3, 777, 'Isani', 'Наличные', 'расход клуба Б') j;
grant select on bcat, bexp to authenticated;
reset role;

select as_user('00000000-0000-0000-0000-0000269e0a06');
-- Р6: категории
create temp table c1 on commit drop as select public.owner_expense_category_save(null, '  Аренда  ') j;
create temp table c2 on commit drop as select public.owner_expense_category_save(null, 'Инвентарь') j;
create temp table c3 on commit drop as select public.owner_expense_category_save(null, 'Прочее') j;
grant select on c1, c2, c3 to authenticated;
select is((select j ->> 'name' from c1), 'Аренда', 'Р6: название обрезается по краям');
select throws_ok($$select public.owner_expense_category_save(null, 'аренда')$$, '23505', 'duplicate', 'Р6: дубль без учёта регистра');
select throws_ok($$select public.owner_expense_category_save(null, '   ')$$, '22023', 'bad name', 'Р6: пустое название');
select throws_ok($$select public.owner_expense_category_save(null, repeat('я', 61))$$, '22023', 'bad name', 'Р6: название длиннее 60');
select is((select j ->> 'name' from (select public.owner_expense_category_save((select (j ->> 'id')::uuid from c3), 'Прочие расходы') j) q), 'Прочие расходы', 'Р6: переименование');
select throws_ok(format($$select public.owner_expense_category_save(%L, 'Что-то')$$, (select j ->> 'id' from bcat)), '22023', 'not found', 'Р1: переименовать чужую категорию нельзя');

-- Р3: добавление
create temp table e1 on commit drop as select public.owner_expense_add((select (j ->> 'id')::uuid from c1), current_date - 10, 1500.50, 'Isani', 'Перевод', 'аренда поля') j;
create temp table e2 on commit drop as select public.owner_expense_add((select (j ->> 'id')::uuid from c1), current_date - 5, 500, 'Red Garden', 'Наличные', null) j;
create temp table e3 on commit drop as select public.owner_expense_add((select (j ->> 'id')::uuid from c2), current_date - 5, 99.99, null, null, 'мячи') j;
create temp table e4 on commit drop as select public.owner_expense_add((select (j ->> 'id')::uuid from c2), current_date - 2, 1000, 'Isani', 'Перевод', 'будет отменён') j;
grant select on e1, e2, e3, e4 to authenticated;
select is((select (j ->> 'amount')::numeric from e1), 1500.50, 'Р3/Р9: сумма с копейками сохранена');
select is((select j ->> 'location' from e3), null, 'Р3: филиал и способ необязательны');
select throws_ok($$select public.owner_expense_add(null, current_date, 10, null, null, null)$$, '22023', 'bad category', 'Р3: категория обязательна');
select throws_ok(format($$select public.owner_expense_add(%L, current_date, 10, null, null, null)$$, (select j ->> 'id' from bcat)), '22023', 'bad category', 'Р3: чужая категория');
select throws_ok(format($$select public.owner_expense_add(%L, current_date, 0, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad amount', 'Р3: сумма 0');
select throws_ok(format($$select public.owner_expense_add(%L, current_date, -5, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad amount', 'Р3: отрицательная сумма');
select throws_ok(format($$select public.owner_expense_add(%L, current_date, 10000001, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad amount', 'Р3: сумма больше предела');
select throws_ok(format($$select public.owner_expense_add(%L, current_date + 5, 10, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad date', 'Р3: дата в будущем');
select throws_ok(format($$select public.owner_expense_add(%L, current_date - 2000, 10, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad date', 'Р3: дата старше 5 лет');
select throws_ok(format($$select public.owner_expense_add(%L, current_date, 10, null, 'Карта', null)$$, (select j ->> 'id' from c1)), '22023', 'bad method', 'Р3: способ вне списка');
select throws_ok(format($$select public.owner_expense_add(%L, current_date, 10, null, null, repeat('я', 501))$$, (select j ->> 'id' from c1)), '22023', 'bad comment', 'Р3: комментарий длиннее 500');

-- Архив категории
select is((select j ->> 'archived_at' is not null from (select public.owner_expense_category_archive((select (j ->> 'id')::uuid from c3), true) j) q), true, 'Р6: категория отправлена в архив');
select throws_ok(format($$select public.owner_expense_add(%L, current_date, 10, null, null, null)$$, (select j ->> 'id' from c3)), '22023', 'bad category', 'Р6: в архивную категорию добавить нельзя');
select is(public.owner_expense_category_save(null, 'Прочие расходы') ->> 'name', 'Прочие расходы', 'Р6: имя архивной категории свободно для новой');

-- Р4: правка
select is((select (j ->> 'amount')::numeric from (select public.owner_expense_update((select (j ->> 'id')::uuid from e2), (select (j ->> 'category_id')::uuid from e2), current_date - 5, 650, 'Red Garden', 'Наличные', 'уточнили') j) q), 650::numeric, 'Р4: правка суммы');
select throws_ok(format($$select public.owner_expense_update(%L, %L, current_date, 0, null, null, null)$$, (select j ->> 'id' from e2), (select j ->> 'category_id' from e2)), '22023', 'bad amount', 'Р4: правка с некорректной суммой');
select throws_ok(format($$select public.owner_expense_update(%L, %L, current_date, 5, null, null, null)$$, (select j ->> 'id' from bexp), (select j ->> 'category_id' from e2)), '22023', 'not found', 'Р1: правка чужого расхода');

-- Р5: отмена
select throws_ok(format($$select public.owner_expense_void(%L, '  ')$$, (select j ->> 'id' from e4)), '22023', 'reason required', 'Р5: причина обязательна');
select throws_ok(format($$select public.owner_expense_void(%L, repeat('я', 301))$$, (select j ->> 'id' from e4)), '22023', 'reason required', 'Р5: причина длиннее 300');
select is((select j ->> 'voided_at' is not null and j ->> 'void_reason' = 'ошибка ввода' from (select public.owner_expense_void((select (j ->> 'id')::uuid from e4), 'ошибка ввода') j) q), true, 'Р5: отмена с причиной');
select throws_ok(format($$select public.owner_expense_void(%L, 'ещё раз')$$, (select j ->> 'id' from e4)), '22023', 'voided', 'Р5: повторная отмена');
select throws_ok(format($$select public.owner_expense_update(%L, %L, current_date, 5, null, null, null)$$, (select j ->> 'id' from e4), (select j ->> 'category_id' from e4)), '22023', 'voided', 'Р4: отменённую править нельзя');
select throws_ok(format($$select public.owner_expense_void(%L, 'чужой')$$, (select j ->> 'id' from bexp)), '22023', 'not found', 'Р1: отмена чужого расхода');

-- Р7: список
create temp table l1 on commit drop as select public.owner_expense_list(current_date - 30, current_date, null, null, false, null, null) j;
create temp table l2 on commit drop as select public.owner_expense_list(current_date - 30, current_date, null, null, true, null, null) j;
grant select on l1, l2 to authenticated;
select is((select (j ->> 'total')::int from l1), 3, 'Р7: три записи, отменённая и чужая не входят');
select is((select array_agg(x ->> 'id' order by ord) from l1, jsonb_array_elements(j -> 'items') with ordinality t(x, ord)), array[(select j ->> 'id' from e3), (select j ->> 'id' from e2), (select j ->> 'id' from e1)]::text[], 'Р7: порядок: дата убывающе (e2 и e3 одного дня), затем созданные позже выше');
select is((select (j ->> 'total')::int from l2), 4, 'Р7: с отменёнными четыре');
select is((select (x ->> 'voided')::boolean from l2, jsonb_array_elements(j -> 'items') x where x ->> 'id' = (select j ->> 'id' from e4)), true, 'Р7: отменённая помечена');
select is((select (public.owner_expense_list(current_date - 30, current_date, (select (j ->> 'id')::uuid from c2), null, false, null, null) ->> 'total')::int), 1, 'Р7: фильтр по категории');
select is((select (public.owner_expense_list(current_date - 30, current_date, null, 'Isani', false, null, null) ->> 'total')::int), 1, 'Р7: фильтр по филиалу');
select is((select jsonb_array_length(public.owner_expense_list(current_date - 30, current_date, null, null, false, 2, 0) -> 'items')), 2, 'Р7: limit 2');
select is((select (public.owner_expense_list(current_date - 30, current_date, null, null, false, 2, 2) ->> 'total')::int), 3, 'Р7: total не зависит от limit');
select throws_ok($$select public.owner_expense_list(current_date, current_date - 1, null, null, false, null, null)$$, '22023', 'bad period', 'Р7: from > to');
select throws_ok($$select public.owner_expense_list(current_date - 500, current_date, null, null, false, null, null)$$, '22023', 'bad period', 'Р7: период больше 400 дней');

-- Р8/Р9: сводка
create temp table s1 on commit drop as select public.owner_expense_summary(current_date - 30, current_date) j;
grant select on s1 to authenticated;
select is((select (j ->> 'total_sum')::numeric from s1), 2250.49, 'Р8/Р9: итог 1500.50 + 650 + 99.99 без отменённой и без чужого');
select is((select (j ->> 'count')::int from s1), 3, 'Р8: количество');
select is((select (e ->> 'total_sum')::numeric from s1, jsonb_array_elements(j -> 'by_category') e where e ->> 'name' = 'Аренда'), 2150.50, 'Р8: по категории «Аренда»');
select is((select (e ->> 'total_sum')::numeric from s1, jsonb_array_elements(j -> 'by_location') e where e -> 'location' = 'null'::jsonb), 99.99, 'Р8: «филиал не указан» отдельной строкой');
select is((select (e ->> 'total_sum')::numeric from s1, jsonb_array_elements(j -> 'by_method') e where e ->> 'method' = 'не указан'), 99.99, 'Р8: способ «не указан»');
select is((select array_agg((e ->> 'total_sum')::numeric order by ord) from s1, jsonb_array_elements(j -> 'by_category') with ordinality t(e, ord)), array[2150.50, 99.99]::numeric[], 'Р8: сортировка по сумме убывающе');
select is((select sum((e ->> 'total_sum')::numeric) from s1, jsonb_array_elements(j -> 'by_location') e), 2250.49, 'Р8: сумма по филиалам = итогу');
select is((select sum((e ->> 'total_sum')::numeric) from s1, jsonb_array_elements(j -> 'by_method') e), 2250.49, 'Р8: сумма по способам = итогу');

-- Р4: правка расхода, чья категория позже ушла в архив (ревью #971, P2)
create temp table c4 on commit drop as select public.owner_expense_category_save(null, 'Временная') j;
create temp table e5 on commit drop as select public.owner_expense_add((select (j ->> 'id')::uuid from c4), current_date - 1, 40, 'Isani', null, 'до архива') j;
grant select on c4, e5 to authenticated;
select public.owner_expense_category_archive((select (j ->> 'id')::uuid from c4), true);
select is((select j ->> 'comment' from (select public.owner_expense_update((select (j ->> 'id')::uuid from e5), (select (j ->> 'category_id')::uuid from e5), current_date - 1, 40, 'Red Garden', null, 'после архива') j) q), 'после архива', 'Р4: расход в архивной категории можно править, не меняя категорию');
select throws_ok(format($$select public.owner_expense_update(%L, %L, current_date - 1, 40, null, null, null)$$, (select j ->> 'id' from e5), (select j ->> 'id' from c3)), '22023', 'bad category', 'Р4: сменить категорию на другую архивную нельзя');
select is((select j ->> 'category_name' from (select public.owner_expense_update((select (j ->> 'id')::uuid from e5), (select (j ->> 'id')::uuid from c1), current_date - 1, 40, null, null, null) j) q), 'Аренда', 'Р4: из архивной категории можно перейти в активную');
reset role;

-- Р1: владелец Б видит только своё
select as_user('00000000-0000-0000-0000-0000269e0a07');
select is((public.owner_expense_summary(current_date - 30, current_date) ->> 'total_sum')::numeric, 777::numeric, 'Р1: владелец Б видит только свои 777');
select is((select count(*)::int from jsonb_array_elements(public.owner_expense_categories())), 1, 'Р1: владелец Б видит одну свою категорию');
reset role;

-- Р1: отказы и прямой доступ
select as_user('00000000-0000-0000-0000-0000269e0a01');
select throws_ok($$select public.owner_expense_summary(current_date - 30, current_date)$$, '42501', 'forbidden', 'Р1: администратор — отказ');
select throws_ok($$select * from owner_private.expenses$$, '42501', null, 'Р2: прямой select от authenticated отклонён');
select as_user('00000000-0000-0000-0000-0000269e0a03');
select throws_ok($$select public.owner_expense_list(current_date - 30, current_date, null, null, false, null, null)$$, '42501', 'forbidden', 'Р1: тренер — отказ');
select as_user('00000000-0000-0000-0000-0000269e0a04');
select throws_ok($$select public.owner_expense_category_save(null, 'х')$$, '42501', 'forbidden', 'Р1: родитель — отказ');
select as_user('00000000-0000-0000-0000-0000269e0a05');
select throws_ok($$select public.owner_expense_categories()$$, '42501', 'forbidden', 'Р1: гость — отказ');
select as_user('00000000-0000-0000-0000-0000269e0a08');
select throws_ok($$select public.owner_expense_summary(current_date - 30, current_date)$$, '42501', 'forbidden', 'Р1: отозванный владелец — отказ');
select as_user('00000000-0000-0000-0000-0000269e0a09');
select throws_ok($$select public.owner_expense_summary(current_date - 30, current_date)$$, '42501', 'forbidden', 'Р1: super_admin без клуба — отказ');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_expense_summary(current_date - 30, current_date)$$, '42501', null, 'Р1: anon — отказ');
reset role;
select is((select count(*)::int from owner_private.expenses where voided_at is not null and void_reason is not null), 1, 'Р5: отменённая запись осталась в таблице');

-- audit_log читается владельцем БД (у authenticated доступа нет)
select is((select count(*)::int from public.audit_log where entity = 'owner_expense' and action = 'owner_expense.update' and entity_id = (select (j ->> 'id')::uuid from e2) and (before ->> 'amount')::numeric = 500 and (after ->> 'amount')::numeric = 650), 1, 'Р4: в audit_log старое и новое значение');
select is((select count(*)::int from public.audit_log where entity = 'owner_expense' and action = 'owner_expense.void' and entity_id = (select (j ->> 'id')::uuid from e4)), 1, 'Р5: отмена в audit_log');

select * from finish();
rollback;
