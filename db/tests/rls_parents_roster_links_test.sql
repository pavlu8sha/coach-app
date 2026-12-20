-- pgTAP: parents_roster_links (0355, #1331) отдает экрану «Родители» только связи с действующим доступом родителя
-- (parent_access_ok): прежние правила (отзыв по связи) и новая модель согласий; вызывает только администратор.
begin;
create extension if not exists pgtap;
select plan(12);

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

-- Клуб 1: прежние правила (режим согласий не включен). Клуб 2: новая модель (consent.mode = all).
insert into clubs (id, name) values (tx(1), 'Клуб старый #1331'), (tx(2), 'Клуб новый #1331');
insert into groups (id, club_id, name) values (tx(3), tx(1), 'Группа старая #1331'), (tx(4), tx(2), 'Группа новая #1331');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (tx(10), 133110, 'Админ #1331', true, tx(1)),
  (tx(21), 133121, 'Родитель смешанный', false, tx(1)),
  (tx(22), 133122, 'Родитель отозвал', false, tx(1)),
  (tx(23), 133123, 'Родитель новый принял', false, tx(2)),
  (tx(24), 133124, 'Родитель новый без согласия', false, tx(2));
insert into players (id, club_id, group_id, full_name) values
  (tx(31), tx(1), tx(3), 'Ребенок действующий'),
  (tx(32), tx(1), tx(3), 'Ребенок отозванный'),
  (tx(33), tx(2), tx(4), 'Ребенок новой модели'),
  (tx(34), tx(2), tx(4), 'Ребенок без согласия');
insert into club_settings (club_id, key, scope, value) values (tx(2), 'consent.mode', '', 'all');
insert into consent_doc_versions (id, consent_type, version, effective_from, coach_contacts)
  values (tx(51), 'data_processing', 'roster-1331-dp', now(), false);
insert into consent_versions (version, active) values ('roster-1331-v1', true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (tx(31), tx(21), 'roster-1331-v1', now(), null),
  (tx(32), tx(21), 'roster-1331-v1', now(), now()),
  (tx(32), tx(22), 'roster-1331-v1', now(), now()),
  (tx(33), tx(23), 'roster-1331-v1', now(), null),
  (tx(34), tx(24), 'roster-1331-v1', now(), null);
select as_user(tx(23));
select accept_consent(tx(33), 'data_processing', tx(51));
reset role;

-- ACL и настройки функции
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                      where p.oid = 'public.parents_roster_links()'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'R1: PUBLIC не имеет EXECUTE');
select ok(has_function_privilege('authenticated', 'public.parents_roster_links()', 'execute')
          and not has_function_privilege('anon', 'public.parents_roster_links()', 'execute'),
  'R2: EXECUTE только у authenticated, не у anon');
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.parents_roster_links()'::regprocedure),
  'R3: security definer с пустым search_path');

-- Администратор
select as_user(tx(10));
select ok(exists (select 1 from parents_roster_links() where user_id = tx(21) and player_id = tx(31)), 'R4: действующая связь прежних правил видна');
select ok(not exists (select 1 from parents_roster_links() where user_id = tx(21) and player_id = tx(32)), 'R5: отозванная связь того же родителя не видна');
select ok(not exists (select 1 from parents_roster_links() where user_id = tx(22)), 'R6: родитель только с отозванной связью без связей');
select ok(exists (select 1 from parents_roster_links() where user_id = tx(23) and player_id = tx(33)), 'R7: новая модель с принятым согласием видна');
select ok(not exists (select 1 from parents_roster_links() where user_id = tx(24)), 'R8: новая модель без согласия не видна, хотя строка связи есть');
select is((select count(*)::int from parents_roster_links() where user_id in (tx(21), tx(22), tx(23), tx(24))), 2, 'R9: ровно две доступные связи');
reset role;

-- Не администратор и без входа
select as_user(tx(21));
select throws_ok($$select * from parents_roster_links()$$, '42501', null, 'R10: родитель получает отказ');
reset role;
select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select * from parents_roster_links()$$, '42501', null, 'R11: без пользователя отказ');
reset role;

-- Функция только читает: строки связей не изменились
select is((select count(*)::int from player_guardians where user_id in (tx(21), tx(22), tx(23), tx(24))), 5, 'R12: связи в таблице не изменены');

select * from finish();
rollback;
