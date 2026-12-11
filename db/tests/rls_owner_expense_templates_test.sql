-- pgTAP: #269 шаг 1б, шаблоны постоянных расходов Owner (0256). Условия: docs/acceptance/owner-finance-269-expense-templates-2026-12-05.md (Ш1–Ш10).
begin;
create extension if not exists pgtap;
select plan(59);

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
      where n.nspname = 'owner_private' and c.relname in ('expenses', 'expense_categories', 'expense_templates') and has_table_privilege(r, c.oid, pr)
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
\i db/migrations/0256_owner_expense_templates.sql
select is(pg_temp.leaks(), '', 'Ш10: при привилегиях по умолчанию Supabase прав нет, кроме authenticated на RPC');
\i db/migrations/0256_owner_expense_templates.sql
-- 0278 (#1023) пересоздаёт функции с p_request и удаляет прежние сигнатуры, которые вернул повтор старой миграции
\i db/migrations/0278_owner_request_id.sql
select is(pg_temp.leaks(), '', 'Ш10: повторный запуск миграции: прав по-прежнему нет');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname like '%expense%' and not (p.prosecdef and p.proconfig = array['search_path=""'])), 0, 'Ш10: все функции расходов SECURITY DEFINER с search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'owner_private') and p.proname like '%expense%' and (pg_get_functiondef(p.oid) ~* '\mexecute\M' or pg_get_functiondef(p.oid) ~* 'exception\s+when')), 0, 'Ш10: нет динамического SQL и обработчиков exception when');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'owner_expense_add'), 1, 'Ш4: owner_expense_add из 0250 одна (без перегрузок)');

set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000269f0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000269f0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000269f0a01', 926941, 'Админ',   true,  '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a03', 926943, 'Тренер',  false, '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a04', 926944, 'Родитель', false, '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a05', 926945, 'Гость',   false, null),
  ('00000000-0000-0000-0000-0000269f0a06', 926946, 'Владелец А', false, '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a07', 926947, 'Владелец Б', false, '00000000-0000-0000-0000-0000269f0c02'),
  ('00000000-0000-0000-0000-0000269f0a08', 926948, 'Бывший владелец', false, '00000000-0000-0000-0000-0000269f0c01'),
  ('00000000-0000-0000-0000-0000269f0a09', 926949, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000269f0b01', '00000000-0000-0000-0000-0000269f0a06', 'owner', '00000000-0000-0000-0000-0000269f0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269f0b02', '00000000-0000-0000-0000-0000269f0a07', 'owner', '00000000-0000-0000-0000-0000269f0c02', 'тест'),
  ('00000000-0000-0000-0000-0000269f0b03', '00000000-0000-0000-0000-0000269f0a08', 'owner', '00000000-0000-0000-0000-0000269f0c01', 'тест'),
  ('00000000-0000-0000-0000-0000269f0b04', '00000000-0000-0000-0000-0000269f0a09', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000269f0b03';
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- владелец Б: своя категория и шаблон (изоляция)
select as_user('00000000-0000-0000-0000-0000269f0a07');
create temp table bcat on commit drop as select public.owner_expense_category_save(null, 'Аренда Б') j;
create temp table btpl on commit drop as select public.owner_expense_template_save(null, 'Шаблон Б', (select (j ->> 'id')::uuid from bcat), 777, 'Isani', 'Перевод', 'для Б') j;
grant select on bcat, btpl to authenticated;
reset role;

select as_user('00000000-0000-0000-0000-0000269f0a06');
create temp table c1 on commit drop as select public.owner_expense_category_save(null, 'Аренда') j;
create temp table c2 on commit drop as select public.owner_expense_category_save(null, 'Инвентарь') j;
grant select on c1, c2 to authenticated;

-- Ш2: создание и проверки
create temp table t1 on commit drop as select public.owner_expense_template_save(null, '  Аренда Isani  ', (select (j ->> 'id')::uuid from c1), 1500, 'Isani', 'Перевод', 'поле') j;
create temp table t2 on commit drop as select public.owner_expense_template_save(null, 'Мячи', (select (j ->> 'id')::uuid from c2), null, null, null, null) j;
create temp table t3 on commit drop as select public.owner_expense_template_save(null, 'Лишний', (select (j ->> 'id')::uuid from c2), 10, null, null, null) j;
grant select on t1, t2, t3 to authenticated;
select is((select j ->> 'name' from t1), 'Аренда Isani', 'Ш2: название обрезается по краям');
select is((select (j ->> 'amount')::numeric from t1), 1500::numeric, 'Ш2: сумма сохранена');
select is((select j -> 'amount' from t2), 'null'::jsonb, 'Ш2: сумма необязательна');
select throws_ok($$select public.owner_expense_template_save(null, 'аренда isani', (select (j ->> 'id')::uuid from c1), 1, null, null, null)$$, '23505', 'duplicate', 'Ш2: дубль имени без учёта регистра');
select throws_ok($$select public.owner_expense_template_save(null, '   ', null, null, null, null, null)$$, '22023', 'bad name', 'Ш2: пустое имя');
select throws_ok(format($$select public.owner_expense_template_save(null, repeat('я', 61), %L, null, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad name', 'Ш2: имя длиннее 60');
select throws_ok($$select public.owner_expense_template_save(null, 'Без категории', null, null, null, null, null)$$, '22023', 'bad category', 'Ш2: категория обязательна');
select throws_ok(format($$select public.owner_expense_template_save(null, 'Чужая', %L, null, null, null, null)$$, (select j ->> 'id' from bcat)), '22023', 'bad category', 'Ш2: чужая категория');
select throws_ok(format($$select public.owner_expense_template_save(null, 'Сумма', %L, 0, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad amount', 'Ш2: сумма 0');
select throws_ok(format($$select public.owner_expense_template_save(null, 'Сумма', %L, 10000001, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad amount', 'Ш2: сумма больше предела');
select throws_ok(format($$select public.owner_expense_template_save(null, 'Способ', %L, 5, null, 'Карта', null)$$, (select j ->> 'id' from c1)), '22023', 'bad method', 'Ш2: способ вне списка');
select throws_ok(format($$select public.owner_expense_template_save(null, 'Коммент', %L, 5, null, null, repeat('я', 501))$$, (select j ->> 'id' from c1)), '22023', 'bad comment', 'Ш2: комментарий длиннее 500');
select throws_ok(format($$select public.owner_expense_template_save(%L, 'Чужой', %L, null, null, null, null)$$, (select j ->> 'id' from btpl), (select j ->> 'id' from c1)), '22023', 'not found', 'Ш1: править чужой шаблон нельзя');

-- Ш4/Ш3: расходы по шаблону и правка шаблона
create temp table e1 on commit drop as select public.owner_expense_add_from_template((select (j ->> 'id')::uuid from t1), (select (j ->> 'category_id')::uuid from t1), current_date - 2, 1500, 'Isani', 'Перевод', 'поле') j;
create temp table e2 on commit drop as select public.owner_expense_add_from_template((select (j ->> 'id')::uuid from t1), (select (j ->> 'category_id')::uuid from t1), current_date - 1, 1400, 'Isani', 'Наличные', 'дешевле') j;
grant select on e1, e2 to authenticated;
select is((select j ->> 'template_id' from e1), (select j ->> 'id' from t1), 'Ш4: расход хранит template_id');
select is((select (j ->> 'amount')::numeric from e2), 1400::numeric, 'Ш4: значения берутся из аргументов, не из шаблона');
select throws_ok(format($$select public.owner_expense_add_from_template(%L, %L, current_date, 10, null, null, null)$$, (select j ->> 'id' from btpl), (select j ->> 'id' from c1)), '22023', 'bad template', 'Ш4: чужой шаблон');
select throws_ok(format($$select public.owner_expense_add_from_template(null, %L, current_date, 10, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad template', 'Ш4: шаблон обязателен');
select throws_ok(format($$select public.owner_expense_add_from_template(%L, %L, current_date, 0, null, null, null)$$, (select j ->> 'id' from t1), (select j ->> 'id' from c1)), '22023', 'bad amount', 'Ш4: проверки значений как у owner_expense_add');
reset role;
create temp table before_edit on commit drop as select jsonb_agg(to_jsonb(x) order by x.id) j from (select id, category_id, spent_on, amount, location, method, comment from owner_private.expenses where template_id is not null) x;
grant select on before_edit to authenticated;
select as_user('00000000-0000-0000-0000-0000269f0a06');
select is((select j ->> 'name' from (select public.owner_expense_template_save((select (j ->> 'id')::uuid from t1), 'Аренда Isani 2027', (select (j ->> 'id')::uuid from c2), 2000, 'Red Garden', 'Наличные', 'новый текст') j) q), 'Аренда Isani 2027', 'Ш2: правка шаблона');
reset role;
select is((select jsonb_agg(to_jsonb(x) order by x.id) from (select id, category_id, spent_on, amount, location, method, comment from owner_private.expenses where template_id is not null) x), (select j from before_edit), 'Ш3: правка шаблона не изменила ни одного созданного расхода');
select as_user('00000000-0000-0000-0000-0000269f0a06');

-- Ш7/Ш6/Ш8: список, архив, категория в архиве
create temp table l_all on commit drop as select public.owner_expense_templates(false) j;
create temp table l_entry on commit drop as select public.owner_expense_templates(true) j;
grant select on l_all, l_entry to authenticated;
select is((select jsonb_array_length(j) from l_all), 3, 'Ш7: полный список: 3 шаблона клуба, чужого нет');
select is((select array_agg(x ->> 'name' order by ord) from l_all, jsonb_array_elements(j) with ordinality t(x, ord)), array['Аренда Isani 2027', 'Лишний', 'Мячи']::text[], 'Ш7: порядок по имени без учёта регистра');
select is((select (x ->> 'used_count')::int from l_all, jsonb_array_elements(j) x where x ->> 'name' = 'Аренда Isani 2027'), 2, 'Ш7: used_count = 2');
select is((select (x ->> 'used_count')::int from l_all, jsonb_array_elements(j) x where x ->> 'name' = 'Мячи'), 0, 'Ш7: у неиспользованного 0');
select is((select jsonb_array_length(j) from l_entry), 3, 'Ш7: для внесения доступны все три активных');
select is((select j ->> 'archived_at' is not null from (select public.owner_expense_template_archive((select (j ->> 'id')::uuid from t3), true) j) q), true, 'Ш6: шаблон в архиве');
select is((select jsonb_array_length(public.owner_expense_templates(true))), 2, 'Ш6: архивный не предлагается при внесении');
select is((select jsonb_array_length(public.owner_expense_templates(false))), 3, 'Ш6: в полном списке архивный остаётся');
select throws_ok(format($$select public.owner_expense_add_from_template(%L, %L, current_date, 10, null, null, null)$$, (select j ->> 'id' from t3), (select j ->> 'id' from c2)), '22023', 'bad template', 'Ш6: по архивному шаблону внести нельзя');
select is((select j ->> 'archived_at' is null from (select public.owner_expense_template_archive((select (j ->> 'id')::uuid from t3), false) j) q), true, 'Ш6: возврат из архива');
select public.owner_expense_template_archive((select (j ->> 'id')::uuid from t3), true);
create temp table t4 on commit drop as select public.owner_expense_template_save(null, 'Лишний', (select (j ->> 'id')::uuid from c1), 5, null, null, null) j;
grant select on t4 to authenticated;
select throws_ok(format($$select public.owner_expense_template_archive(%L, false)$$, (select j ->> 'id' from t3)), '23505', 'duplicate', 'Ш6: возврат из архива при занятом имени');
select public.owner_expense_category_archive((select (j ->> 'id')::uuid from c1), true);
select is((select (x ->> 'category_archived')::boolean from jsonb_array_elements(public.owner_expense_templates(false)) x where x ->> 'name' = 'Лишний' and x ->> 'archived_at' is null), true, 'Ш8: категория в архиве помечена в полном списке');
select is((select count(*)::int from jsonb_array_elements(public.owner_expense_templates(true)) x where x ->> 'name' = 'Лишний'), 0, 'Ш8: шаблон с архивной категорией недоступен для внесения');
select throws_ok(format($$select public.owner_expense_template_save(null, 'Новый', %L, null, null, null, null)$$, (select j ->> 'id' from c1)), '22023', 'bad category', 'Ш2: новый шаблон в архивную категорию нельзя');
select is((select j ->> 'comment' from (select public.owner_expense_template_save((select (j ->> 'id')::uuid from t4), 'Лишний', (select (j ->> 'id')::uuid from c1), 5, null, null, 'правка в архивной категории') j) q), 'правка в архивной категории', 'Ш2/Ш8: правка шаблона без смены архивной категории возможна');

-- Ш5: удаление
select throws_ok(format($$select public.owner_expense_template_delete(%L)$$, (select j ->> 'id' from t1)), '22023', 'template used', 'Ш5: использованный шаблон удалить нельзя');
select throws_ok(format($$select public.owner_expense_template_delete(%L)$$, (select j ->> 'id' from btpl)), '22023', 'not found', 'Ш1: удалить чужой шаблон нельзя');
select is((select (public.owner_expense_template_delete((select (j ->> 'id')::uuid from t2)) ->> 'deleted')::boolean), true, 'Ш5: неиспользованный шаблон удалён');
select is((select count(*)::int from jsonb_array_elements(public.owner_expense_templates(false)) x where x ->> 'name' = 'Мячи'), 0, 'Ш5: удалённого нет в списке');
select is((select count(*)::int from jsonb_array_elements(public.owner_expense_templates(false)) x where x ->> 'name' = 'Аренда Isani 2027'), 1, 'Ш5: использованный остался');
-- шаблон, по которому есть только отменённый расход, тоже считается использованным
select as_user('00000000-0000-0000-0000-0000269f0a06');
create temp table t5 on commit drop as select public.owner_expense_template_save(null, 'Разовый', (select (j ->> 'id')::uuid from c2), 7, null, null, null) j;
grant select on t5 to authenticated;
create temp table e5 on commit drop as select public.owner_expense_add_from_template((select (j ->> 'id')::uuid from t5), (select (j ->> 'id')::uuid from c2), current_date, 7, null, null, null) j;
select public.owner_expense_void((select (j ->> 'id')::uuid from e5), 'ошибка');
select throws_ok(format($$select public.owner_expense_template_delete(%L)$$, (select j ->> 'id' from t5)), '22023', 'template used', 'Ш5: шаблон с отменённым расходом тоже нельзя удалить');
reset role;

-- Ш9: аудит (читает владелец БД)
select is((select count(*)::int from public.audit_log where entity = 'owner_expense_template' and action = 'owner_expense_template.add'), 6, 'Ш9: создания шаблонов в audit_log');
select is((select count(*)::int from public.audit_log where entity = 'owner_expense_template' and action = 'owner_expense_template.update' and (before ->> 'name') = 'Аренда Isani' and (after ->> 'name') = 'Аренда Isani 2027'), 1, 'Ш9: правка с до и после');
select is((select count(*)::int from public.audit_log where entity = 'owner_expense_template' and action = 'owner_expense_template.archive'), 3, 'Ш9: архивирование и возврат в audit_log');
select is((select count(*)::int from public.audit_log where entity = 'owner_expense_template' and action = 'owner_expense_template.delete'), 1, 'Ш9: удаление в audit_log');

-- Ш1: изоляция и отказы
select as_user('00000000-0000-0000-0000-0000269f0a07');
select is((select jsonb_array_length(public.owner_expense_templates(false))), 1, 'Ш1: владелец Б видит только свой шаблон');
reset role;
select as_user('00000000-0000-0000-0000-0000269f0a01');
select throws_ok($$select public.owner_expense_templates(false)$$, '42501', 'forbidden', 'Ш1: администратор — отказ');
select throws_ok($$select * from owner_private.expense_templates$$, '42501', null, 'Ш1: прямой select от authenticated отклонён');
select as_user('00000000-0000-0000-0000-0000269f0a03');
select throws_ok($$select public.owner_expense_template_save(null, 'х', null, null, null, null, null)$$, '42501', 'forbidden', 'Ш1: тренер — отказ');
select as_user('00000000-0000-0000-0000-0000269f0a04');
select throws_ok($$select public.owner_expense_template_delete(null)$$, '42501', 'forbidden', 'Ш1: родитель — отказ');
select as_user('00000000-0000-0000-0000-0000269f0a05');
select throws_ok($$select public.owner_expense_template_archive(null, true)$$, '42501', 'forbidden', 'Ш1: гость — отказ');
select as_user('00000000-0000-0000-0000-0000269f0a08');
select throws_ok($$select public.owner_expense_templates(true)$$, '42501', 'forbidden', 'Ш1: отозванный владелец — отказ');
select as_user('00000000-0000-0000-0000-0000269f0a09');
select throws_ok($$select public.owner_expense_add_from_template(null, null, current_date, 1, null, null, null)$$, '42501', 'forbidden', 'Ш1: super_admin без клуба — отказ');
reset role;
select set_config('role', 'anon', true);
select throws_ok($$select public.owner_expense_templates(false)$$, '42501', null, 'Ш1: anon — отказ');
reset role;

select * from finish();
rollback;
