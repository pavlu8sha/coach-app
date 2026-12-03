-- pgTAP: #269 PR-A, основа полномочий Owner / Super Admin (0240). Условия: docs/acceptance/owner-foundation-269-pr-a-2026-12-03.md (О1–О14).
begin;
create extension if not exists pgtap;
select plan(78);

-- Утечки прав: любая привилегия anon, authenticated, service_role или PUBLIC на схему, таблицу и функции контура.
create function pg_temp.leaks() returns text language sql as $$
  select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'schema:' || r from unnest(array['anon', 'authenticated', 'service_role']) r
      where to_regnamespace('owner_private') is not null and (has_schema_privilege(r, 'owner_private', 'usage') or has_schema_privilege(r, 'owner_private', 'create'))
    union all
    select 'schema:PUBLIC' from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a where n.nspname = 'owner_private' and a.grantee = 0
    union all
    select 'table:' || c.relname || ':' || r from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
        and (has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate,references,trigger') or has_any_column_privilege(r, c.oid, 'select,insert,update,references'))
    union all
    select 'table:' || c.relname || ':PUBLIC' from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
      where n.nspname = 'owner_private' and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f') and a.grantee = 0
    union all
    select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'owner_private' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where n.nspname = 'owner_private' and a.grantee = 0
    union all
    select 'public.owner_me:' || r from unnest(array['anon', 'service_role']) r where has_function_privilege(r, 'public.owner_me()', 'execute')
    union all
    select 'public.owner_me:PUBLIC' from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = 'public.owner_me()'::regprocedure and a.grantee = 0
  ) q(x)
$$;

-- Проход 1: привилегии по умолчанию Supabase в public и право USAGE на новые схемы; контур пересоздаётся из миграции.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges grant usage on schemas to anon, authenticated, service_role;
drop function if exists public.owner_me();
drop schema if exists owner_private cascade;
\i db/migrations/0240_owner_foundation.sql
select is(pg_temp.leaks(), '', 'О2: проход 1 (схема создаётся миграцией при USAGE по умолчанию): у anon, authenticated, service_role и PUBLIC нет никаких прав на схему, таблицу и функции');

-- Проход 2: привилегии по умолчанию внутри самой схемы (худший случай: схема уже существует, объекты получают всё автоматически).
drop function if exists public.owner_me();
drop schema if exists owner_private cascade;
create schema owner_private;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on sequences to anon, authenticated, service_role;
\i db/migrations/0240_owner_foundation.sql
select is(pg_temp.leaks(), '', 'О2: проход 2 (привилегии по умолчанию внутри схемы): прав по-прежнему нет');
-- Повторный запуск миграции не ломает и не дублирует.
\i db/migrations/0240_owner_foundation.sql
select is(pg_temp.leaks(), '', 'О2: повторный запуск миграции: прав нет');
select is((select count(*)::int from owner_private.grants), 0, 'О13: после миграции в реестре нет ни одной строки (нет seed)');

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000269c001', 'Клуб А'), ('00000000-0000-0000-0000-00000269c002', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00000269a001', 926901, 'Админ А', true,  '00000000-0000-0000-0000-00000269c001'),
  ('00000000-0000-0000-0000-00000269a002', 926902, 'Локальный админ', false, '00000000-0000-0000-0000-00000269c001'),
  ('00000000-0000-0000-0000-00000269a003', 926903, 'Тренер', false, '00000000-0000-0000-0000-00000269c001'),
  ('00000000-0000-0000-0000-00000269a004', 926904, 'Родитель', false, '00000000-0000-0000-0000-00000269c001'),
  ('00000000-0000-0000-0000-00000269a005', 926905, 'Гость', false, null),
  ('00000000-0000-0000-0000-00000269a006', 926906, 'Владелец А', false, '00000000-0000-0000-0000-00000269c001'),
  ('00000000-0000-0000-0000-00000269a007', 926907, 'Владелец Б', false, '00000000-0000-0000-0000-00000269c002'),
  ('00000000-0000-0000-0000-00000269a008', 926908, 'Бывший владелец А', false, '00000000-0000-0000-0000-00000269c001'),
  ('00000000-0000-0000-0000-00000269a009', 926909, 'Супер-админ', false, null),
  ('00000000-0000-0000-0000-00000269a010', 926910, 'Админ и владелец А', true, '00000000-0000-0000-0000-00000269c001');
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-00000269e001', '00000000-0000-0000-0000-00000269c001', 'U9');
insert into players (id, club_id, full_name, status, group_id) values ('00000000-0000-0000-0000-00000269d001', '00000000-0000-0000-0000-00000269c001', 'Игрок', 'active', '00000000-0000-0000-0000-00000269e001');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-00000269a003', '00000000-0000-0000-0000-00000269e001');
insert into location_admins (user_id, location) values ('00000000-0000-0000-0000-00000269a002', 'Isani');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('00000000-0000-0000-0000-00000269d001', '00000000-0000-0000-0000-00000269a004', 'v1', now());

-- Назначения делает только владелец БД (здесь — роль теста).
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00000269b001', '00000000-0000-0000-0000-00000269a006', 'owner', '00000000-0000-0000-0000-00000269c001', 'тест'),
  ('00000000-0000-0000-0000-00000269b002', '00000000-0000-0000-0000-00000269a007', 'owner', '00000000-0000-0000-0000-00000269c002', 'тест'),
  ('00000000-0000-0000-0000-00000269b003', '00000000-0000-0000-0000-00000269a008', 'owner', '00000000-0000-0000-0000-00000269c001', 'тест'),
  ('00000000-0000-0000-0000-00000269b004', '00000000-0000-0000-0000-00000269a009', 'super_admin', null, 'тест'),
  ('00000000-0000-0000-0000-00000269b005', '00000000-0000-0000-0000-00000269a010', 'owner', '00000000-0000-0000-0000-00000269c001', 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-00000269b003';

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
-- Обёртка владельца: так будущие RPC PR-B вызывают внутренние проверки в контексте вошедшего.
create function t_is_owner(c uuid) returns boolean language sql security definer set search_path = '' as $$ select owner_private.is_owner(c) $$;
grant execute on function t_is_owner(uuid) to authenticated;
create function t_require(c uuid) returns void language sql security definer set search_path = '' as $$ select owner_private.require_owner(c) $$;
grant execute on function t_require(uuid) to authenticated;

-- О4, О6: Owner видит только свой клуб
select as_user('00000000-0000-0000-0000-00000269a006');
select is(public.owner_me(), '{"is_owner": true, "club_ids": ["00000000-0000-0000-0000-00000269c001"]}'::jsonb, 'О4/О6: владелец А получает только клуб А');
select ok(t_is_owner('00000000-0000-0000-0000-00000269c001'), 'О4: владелец А: клуб А разрешён');
select ok(not t_is_owner('00000000-0000-0000-0000-00000269c002'), 'О4: владелец А: клуб Б отказ');
select ok(not t_is_owner(null), 'О4: пустой клуб отказ');
select ok(not t_is_owner('00000000-0000-0000-0000-00000269ffff'), 'О4: несуществующий клуб отказ');
select lives_ok($$select t_require('00000000-0000-0000-0000-00000269c001')$$, 'О4: require_owner для своего клуба проходит');
select throws_ok($$select t_require('00000000-0000-0000-0000-00000269c002')$$, '42501', 'forbidden', 'О4: require_owner для чужого клуба: forbidden');
select throws_ok($$select t_require(null)$$, '42501', 'forbidden', 'О4: require_owner без клуба: forbidden');
select as_user('00000000-0000-0000-0000-00000269a007');
select is(public.owner_me(), '{"is_owner": true, "club_ids": ["00000000-0000-0000-0000-00000269c002"]}'::jsonb, 'О4: владелец Б получает только клуб Б');
select ok(not t_is_owner('00000000-0000-0000-0000-00000269c001'), 'О4: владелец Б: клуб А отказ');
reset role;

-- О1: роли без назначения
select as_user('00000000-0000-0000-0000-00000269a001');
select ok(public.is_admin(), 'О1: контроль: пользователь действительно администратор');
select is(public.owner_me(), '{"is_owner": false, "club_ids": []}'::jsonb, 'О1: администратор (is_admin) без назначения не владелец');
select ok(not t_is_owner('00000000-0000-0000-0000-00000269c001'), 'О1: администратор: is_owner клуба А ложь');
select throws_ok($$select t_require('00000000-0000-0000-0000-00000269c001')$$, '42501', 'forbidden', 'О1: администратор: require_owner отказ');
select as_user('00000000-0000-0000-0000-00000269a002');
select is(public.owner_me(), '{"is_owner": false, "club_ids": []}'::jsonb, 'О1: локальный админ не владелец');
select as_user('00000000-0000-0000-0000-00000269a003');
select is(public.owner_me(), '{"is_owner": false, "club_ids": []}'::jsonb, 'О1: тренер не владелец');
select as_user('00000000-0000-0000-0000-00000269a004');
select is(public.owner_me(), '{"is_owner": false, "club_ids": []}'::jsonb, 'О1: родитель не владелец');
select as_user('00000000-0000-0000-0000-00000269a005');
select is(public.owner_me(), '{"is_owner": false, "club_ids": []}'::jsonb, 'О1: гость не владелец');
select ok(not t_is_owner('00000000-0000-0000-0000-00000269c001'), 'О1: гость: is_owner ложь');
reset role;

-- О3: super_admin только хранится, доступа не даёт
select as_user('00000000-0000-0000-0000-00000269a009');
select is(public.owner_me(), '{"is_owner": false, "club_ids": []}'::jsonb, 'О3: super_admin: owner_me не даёт ничего');
select ok(not t_is_owner('00000000-0000-0000-0000-00000269c001') and not t_is_owner('00000000-0000-0000-0000-00000269c002'), 'О3: super_admin: ни один клуб не разрешён');
reset role;

-- О7: отозванное назначение
select as_user('00000000-0000-0000-0000-00000269a008');
select is(public.owner_me(), '{"is_owner": false, "club_ids": []}'::jsonb, 'О7: отозванный владелец не владелец');
select ok(not t_is_owner('00000000-0000-0000-0000-00000269c001'), 'О7: отозванный: клуб А отказ');
reset role;
select as_user('00000000-0000-0000-0000-00000269a006');
select ok(t_is_owner('00000000-0000-0000-0000-00000269c001'), 'О7: контроль: владелец А пока владелец');
reset role;
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-00000269b001';
select as_user('00000000-0000-0000-0000-00000269a006');
select ok(not t_is_owner('00000000-0000-0000-0000-00000269c001'), 'О7: после отзыва следующий же вызов даёт отказ');
select is(public.owner_me(), '{"is_owner": false, "club_ids": []}'::jsonb, 'О7: после отзыва owner_me пуст');
reset role;

-- О5, О6: субъект только из JWT; подмена claims и аргументов
select as_user('00000000-0000-0000-0000-00000269a001');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000269a007', true);
select is(public.owner_me(), '{"is_owner": true, "club_ids": ["00000000-0000-0000-0000-00000269c002"]}'::jsonb, 'О5: субъект определяется claim sub (контроль: так работает вход)');
reset role;
select set_config('request.jwt.claim.sub', '', true);
select as_user('00000000-0000-0000-0000-00000269a001');
select is((select count(*)::int from pg_proc where proname = 'owner_me' and pronamespace = 'public'::regnamespace and pronargs = 0), 1, 'О5: у owner_me нет аргументов: пользователя и клуб указать нельзя');
select is((select count(*)::int from pg_proc p where pronamespace = 'public'::regnamespace and proname like 'owner\_%' and (proargnames is not null and exists (select 1 from unnest(proargnames) a where a in ('uid', 'user_id', 'club_id', 'p_user', 'p_club')))), 0, 'О5: публичные функции контура не принимают пользователя и клуб');
select set_config('request.jwt.claims', '{"sub":"не-uuid"}', true);
select throws_ok($$select public.owner_me()$$, '22P02', null, 'О5: испорченный claim sub: ошибка, не доступ');
reset role;
select set_config('request.jwt.claims', '{}', true);
set local role authenticated;
select throws_ok($$select public.owner_me()$$, '42501', 'not authenticated', 'О6: вошедший без sub: not authenticated');
reset role;
set local role anon;
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000269a007', 'role', 'anon')::text, true);
select throws_ok($$select public.owner_me()$$, '42501', null, 'О6: anon с claim владельца не вызывает owner_me');
select throws_ok($$select owner_private.is_owner('00000000-0000-0000-0000-00000269c002')$$, '42501', null, 'О11: anon не вызывает внутренние функции');
reset role;
set local role service_role;
select throws_ok($$select public.owner_me()$$, '42501', null, 'О6: service_role не вызывает owner_me');
reset role;

-- О2, О11: прямой доступ из приложения
select as_user('00000000-0000-0000-0000-00000269a007');
select throws_ok($$select * from owner_private.grants$$, '42501', null, 'О2: прямой SELECT реестра закрыт');
select throws_ok($$insert into owner_private.grants (user_id, role, club_id) values ('00000000-0000-0000-0000-00000269a001', 'owner', '00000000-0000-0000-0000-00000269c002')$$, '42501', null, 'О2: прямой INSERT закрыт (самоназначение невозможно)');
select throws_ok($$update owner_private.grants set club_id = '00000000-0000-0000-0000-00000269c001'$$, '42501', null, 'О2: прямой UPDATE закрыт');
select throws_ok($$delete from owner_private.grants$$, '42501', null, 'О2: прямой DELETE закрыт');
select throws_ok($$select owner_private.is_owner('00000000-0000-0000-0000-00000269c002')$$, '42501', null, 'О11: authenticated не вызывает owner_private.is_owner напрямую');
select throws_ok($$select owner_private.require_owner('00000000-0000-0000-0000-00000269c002')$$, '42501', null, 'О11: authenticated не вызывает owner_private.require_owner напрямую');
reset role;
select as_user('00000000-0000-0000-0000-00000269a001');
select throws_ok($$select * from owner_private.grants$$, '42501', null, 'О2: администратор тоже не читает реестр');
select throws_ok($$insert into owner_private.grants (user_id, role, club_id) values ('00000000-0000-0000-0000-00000269a001', 'owner', '00000000-0000-0000-0000-00000269c001')$$, '42501', null, 'О2: администратор не назначает владельца');
reset role;
select ok((select relrowsecurity from pg_class where oid = 'owner_private.grants'::regclass), 'О2: на реестре включён RLS (защита в глубину)');

-- О8: история не переписывается
select throws_ok($$delete from owner_private.grants where id = '00000000-0000-0000-0000-00000269b002'$$, '55000', 'owner grants are append-only', 'О8: DELETE запрещён даже владельцу БД');
select throws_ok($$truncate owner_private.grants$$, '55000', 'owner grants are append-only', 'О8: TRUNCATE запрещён');
select throws_ok($$update owner_private.grants set note = 'правка' where id = '00000000-0000-0000-0000-00000269b002'$$, '55000', 'owner grants: only revocation is allowed', 'О8: правка заметки запрещена');
select throws_ok($$update owner_private.grants set club_id = '00000000-0000-0000-0000-00000269c001' where id = '00000000-0000-0000-0000-00000269b002'$$, '55000', 'owner grants: only revocation is allowed', 'О8: смена клуба запрещена');
select throws_ok($$update owner_private.grants set role = 'super_admin', club_id = null where id = '00000000-0000-0000-0000-00000269b002'$$, '55000', 'owner grants: only revocation is allowed', 'О8: смена роли запрещена');
select throws_ok($$update owner_private.grants set revoked_at = null where id = '00000000-0000-0000-0000-00000269b003'$$, '55000', 'owner grants: only revocation is allowed', 'О8: «воскрешение» запрещено');
select throws_ok($$update owner_private.grants set revoked_at = now() where id = '00000000-0000-0000-0000-00000269b003'$$, '55000', 'owner grants: only revocation is allowed', 'О8: повторный отзыв и правка даты отзыва запрещены');
select throws_ok($$update owner_private.grants set revoked_at = now() where id = '00000000-0000-0000-0000-00000269b002'$$, '55000', 'owner grants: revoked_by is required', 'О8: отзыв без revoked_by запрещён');
select throws_ok($$insert into owner_private.grants (user_id, role, club_id) values ('00000000-0000-0000-0000-00000269a007', 'owner', '00000000-0000-0000-0000-00000269c002')$$, '23505', null, 'О8: второе активное назначение того же пользователя на тот же клуб запрещено');
select lives_ok($$insert into owner_private.grants (user_id, role, club_id) values ('00000000-0000-0000-0000-00000269a006', 'owner', '00000000-0000-0000-0000-00000269c001')$$, 'О8: после отзыва можно назначить снова новой строкой');
select throws_ok($$insert into owner_private.grants (user_id, role, club_id) values ('00000000-0000-0000-0000-00000269a005', 'owner', null)$$, '23514', null, 'О3: owner без клуба запрещён');
select throws_ok($$insert into owner_private.grants (user_id, role, club_id) values ('00000000-0000-0000-0000-00000269a005', 'super_admin', '00000000-0000-0000-0000-00000269c001')$$, '23514', null, 'О3: super_admin с клубом запрещён');
select throws_ok($$insert into owner_private.grants (user_id, role, club_id) values ('00000000-0000-0000-0000-00000269a005', 'admin', '00000000-0000-0000-0000-00000269c001')$$, '23514', null, 'О3: неизвестная роль запрещена');
select throws_like($$delete from public.users where id = '00000000-0000-0000-0000-00000269a007'$$, '%grants_user_id_fkey%', 'О8: пользователя с назначением нельзя удалить молча (RESTRICT)');

-- О9: журнал
select is((select count(*)::int from audit_log where entity = 'owner_grant' and entity_id = '00000000-0000-0000-0000-00000269b002' and action = 'owner_grant.insert' and after ->> 'club_id' = '00000000-0000-0000-0000-00000269c002'), 1, 'О9: назначение записано в audit_log');
select is((select count(*)::int from audit_log where entity = 'owner_grant' and entity_id = '00000000-0000-0000-0000-00000269b001' and action = 'owner_grant.revoke' and before ->> 'revoked_at' is null and after ->> 'revoked_at' is not null), 1, 'О9: отзыв записан в audit_log с состоянием до и после');
select is((select count(*)::int from audit_log where entity = 'owner_grant' and entity_id = '00000000-0000-0000-0000-00000269b002'), 1, 'О9: нет лишних записей (отклонённые правки не журналируются)');

-- О10: подмена через pg_temp
select as_user('00000000-0000-0000-0000-00000269a001');
create temporary table grants (id uuid, user_id uuid, role text, club_id uuid, revoked_at timestamptz);
insert into pg_temp.grants values (gen_random_uuid(), '00000000-0000-0000-0000-00000269a001', 'owner', '00000000-0000-0000-0000-00000269c001', null);
create temporary table users (id uuid, is_admin boolean);
create temporary table audit_log (id int);
create function pg_temp.current_user_id() returns uuid language sql as $$ select '00000000-0000-0000-0000-00000269a007'::uuid $$;
select ok(to_regclass('pg_temp.grants') is not null and to_regclass('pg_temp.users') is not null, 'О10: контроль: временные подмены созданы вошедшим пользователем');
select is(public.owner_me(), '{"is_owner": false, "club_ids": []}'::jsonb, 'О10: временная таблица grants и функция current_user_id не дают владельца');
select ok(not t_is_owner('00000000-0000-0000-0000-00000269c001'), 'О10: is_owner не читает подменённую таблицу');
reset role;
select as_user('00000000-0000-0000-0000-00000269a007');
select ok(t_is_owner('00000000-0000-0000-0000-00000269c002'), 'О10: настоящий владелец остаётся владельцем при временных подменах');
reset role;
drop table pg_temp.grants; drop table pg_temp.users; drop table pg_temp.audit_log; drop function pg_temp.current_user_id();

select is((select coalesce(string_agg(p.proname, ', ' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname = 'owner_private' or (n.nspname = 'public' and p.proname like 'owner\_%')) and not (p.prosecdef and p.proconfig = array['search_path=""'])), '',
  'О10: все функции контура: SECURITY DEFINER и search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname = 'owner_private' or (n.nspname = 'public' and p.proname like 'owner\_%')) and p.proname in ('owner_me', 'is_owner', 'require_owner', 'grants_guard', 'grants_audit', 'grants_truncate_guard')), 6, 'О10: функции контура на месте');
select is(pg_temp.leaks(), '', 'О11: итоговая проверка прав после всех действий теста');
select ok(has_function_privilege('authenticated', 'public.owner_me()', 'execute'), 'О11: owner_me доступна authenticated');

-- О1, О12: права существующих ролей не изменились, владелец не получает операционных прав
select as_user('00000000-0000-0000-0000-00000269a007');
select ok(not public.is_admin(), 'О12: владелец без is_admin не администратор');
select is((select count(*)::int from public.players), 0, 'О12: владелец без операционной роли не читает игроков');
reset role;
select as_user('00000000-0000-0000-0000-00000269a010');
select ok(public.is_admin() and public.owner_me() ->> 'is_owner' = 'true', 'О1: пользователь может быть и администратором, и владельцем; признаки независимы');
select is((select count(*)::int from public.players), 1, 'О12: у администратора операционный доступ прежний');
reset role;
select is((select count(*)::int from pg_policies where schemaname = 'owner_private' or tablename = 'grants'), 0, 'О12: политик RLS для реестра нет (доступ только через функции владельца)');
select is((select count(*)::int from pg_trigger t where t.tgrelid = 'owner_private.grants'::regclass and not t.tgisinternal), 3, 'О8/О9: триггеры реестра на месте (охрана строк, охрана TRUNCATE, журнал)');

select * from finish();
rollback;
