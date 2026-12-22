-- pgTAP: #951, первая пачка (миграция 0334). RLS-помощники на пустом search_path: результат прежний,
-- подмена объектов через pg_temp под ролью authenticated результат не меняет, права не изменились. Фикстуры вымышленные.
begin;
create extension if not exists pgtap;
select plan(12);

insert into clubs (id, name) values ('00000000-0000-0000-0000-0000000951c1', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000951a1', 95101, 'Админ филиала', false),
  ('00000000-0000-0000-0000-0000000951b1', 95102, 'Родитель', false),
  ('00000000-0000-0000-0000-0000000951b2', 95103, 'Чужой родитель', false);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000951e1', '00000000-0000-0000-0000-0000000951c1', 'U9');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-0000000951d1', '00000000-0000-0000-0000-0000000951c1', '00000000-0000-0000-0000-0000000951e1', 'Ребенок', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-0000000951d1', '00000000-0000-0000-0000-0000000951b1', 'test', now());
insert into location_admins (user_id, location) values ('00000000-0000-0000-0000-0000000951a1', 'Isani');
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('has_location_admin', 'my_locations', 'my_children', 'my_tournaments')
    and p.prosecdef and p.proconfig = array['search_path=""']), 4, 'четыре помощника: SECURITY DEFINER и пустой search_path');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('has_location_admin', 'my_locations', 'my_children', 'my_tournaments')
    and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')), 4,
  'права прежние: authenticated выполняет, anon нет');

-- Подмена через pg_temp под ролью authenticated не меняет результат.
-- Проверяется до первых вызовов в сессии: иначе сохраненный план функции скрыл бы подмену и тест прошел бы и на старом search_path.
select as_user('00000000-0000-0000-0000-0000000951b2');
create temporary table location_admins (user_id uuid, location text);
insert into pg_temp.location_admins values ('00000000-0000-0000-0000-0000000951b2', 'Подмена');
create temporary table player_guardians (player_id uuid, user_id uuid);
insert into pg_temp.player_guardians values ('00000000-0000-0000-0000-0000000951d1', '00000000-0000-0000-0000-0000000951b2');
set local search_path = pg_temp, public;
select ok(not public.has_location_admin(), 'pg_temp.location_admins не делает чужого администратором');
select is(public.my_locations(), '{}'::text[], 'pg_temp.location_admins не добавляет филиалов');
select is((select count(*)::int from public.my_children()), 0, 'pg_temp.player_guardians не открывает чужого ребенка');
select is((select count(*)::int from public.my_tournaments()), 0, 'pg_temp.player_guardians не открывает чужие турниры');
reset search_path;
reset role;
drop table pg_temp.location_admins, pg_temp.player_guardians;


-- Прежний результат
select as_user('00000000-0000-0000-0000-0000000951a1');
select ok(public.has_location_admin(), 'администратор филиала распознан');
select is(public.my_locations(), array['Isani'], 'филиалы администратора');
reset role;
select as_user('00000000-0000-0000-0000-0000000951b1');
select ok(not public.has_location_admin(), 'родитель не администратор филиала');
select is((select count(*)::int from public.my_children()), 1, 'родитель видит своего ребенка');
select is((select count(*)::int from public.my_tournaments()), 0, 'турниров без взносов нет');
reset role;

-- Без входа my_children по-прежнему запрещена
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select * from public.my_children()$$, '42501', null, 'без пользователя my_children отклоняется');

select * from finish();
rollback;
