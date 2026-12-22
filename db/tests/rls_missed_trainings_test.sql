-- pgTAP: «Давно не были» (0391). Условия: docs/MISSED_TRAININGS_ACCEPTANCE.md. Фикстуры вымышленные.
begin;
create extension if not exists pgtap;
select no_plan();

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб'), ('00000000-0000-0000-0000-00000000c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id, telegram_username) values
  ('00000000-0000-0000-0000-0000000000a1', 7901, 'Админ', true, '00000000-0000-0000-0000-00000000c001', null),
  ('00000000-0000-0000-0000-0000000000a2', 7902, 'Админ другого клуба', true, '00000000-0000-0000-0000-00000000c002', null),
  ('00000000-0000-0000-0000-0000000000a3', 7903, 'Админ без клуба', true, null, null),
  ('00000000-0000-0000-0000-0000000000c1', 7904, 'Тренер', false, null, null),
  ('00000000-0000-0000-0000-0000000000b1', 7905, 'Мама', false, null, 'mama_ani'),
  ('00000000-0000-0000-0000-0000000000b2', 7906, 'Папа', false, null, null),
  ('00000000-0000-0000-0000-0000000000b3', 7907, 'Отозванный', false, null, 'revoked_user');
insert into groups (id, club_id, name) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'G1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000c001', 'G2'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c002', 'X1');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');

create or replace function pid(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000000d0' || lpad(n::text, 2, '0'))::uuid $$;
insert into players (id, club_id, group_id, full_name, status)
  select pid(n), '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', name, st
  from (values (1, 'Аня три пропуска', 'active'), (2, 'Боря два пропуска', 'active'), (3, 'Вера пришла', 'active'), (4, 'Гоша на паузе', 'paused'),
               (5, 'Даня никогда', 'active'), (6, 'Ева в чужой группе', 'active'), (7, 'Жора ходит', 'active'), (8, 'Зоя предупредили', 'active'), (9, 'Игорь неактивен', 'inactive')) v(n, name, st);
insert into players (id, club_id, group_id, full_name, status) values
  (pid(20), '00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000e3', 'Чужой клуб', 'active'),
  (pid(21), '00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000e3', 'Чужой ходит', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (pid(1), '00000000-0000-0000-0000-0000000000b2', 'v1', now(), null),
  (pid(1), '00000000-0000-0000-0000-0000000000b1', 'v1', now(), null),
  (pid(1), '00000000-0000-0000-0000-0000000000b3', 'v1', now(), now());

create temp table t as select tbilisi_day(now()) as today;
grant select on t to authenticated;
-- занятия G1: 1..4 дня назад есть кто-то; 5 дней назад не было никого; 6 дней назад снова обычное. S(n) = n дней назад
create or replace function sid(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000007' || lpad(n::text, 2, '0'))::uuid $$;
insert into sessions (id, group_id, starts_at, kind)
  select sid(n), '00000000-0000-0000-0000-0000000000e1', (((select today from t) - n)::timestamp + time '12:00') at time zone 'Asia/Tbilisi', 'training' from generate_series(1, 6) n;
insert into sessions (id, group_id, starts_at, kind) values
  (sid(10), '00000000-0000-0000-0000-0000000000e2', (((select today from t) - 1)::timestamp + time '15:00') at time zone 'Asia/Tbilisi', 'training');
insert into sessions (id, group_id, starts_at, kind)
  select sid(20 + n), '00000000-0000-0000-0000-0000000000e3', (((select today from t) - n)::timestamp + time '12:00') at time zone 'Asia/Tbilisi', 'training' from generate_series(1, 3) n;
insert into attendance (session_id, player_id, status) select sid(n), pid(7), 'present' from unnest(array[1, 2, 3, 4, 6]) n;
insert into attendance (session_id, player_id, status) values
  -- Аня: был 6 дней назад, 5 дней назад не было никого (не считается), затем 3 пропуска; 4 дня назад отметки нет
  (sid(6), pid(1), 'present'), (sid(5), pid(1), 'absent'), (sid(3), pid(1), 'absent'), (sid(2), pid(1), 'absent'), (sid(1), pid(1), 'absent'),
  -- Боря: два зачетных пропуска и один на занятии без единого «Был»
  (sid(5), pid(2), 'absent'), (sid(2), pid(2), 'absent'), (sid(1), pid(2), 'absent'),
  -- Вера: четыре пропуска, вчера пришла
  (sid(6), pid(3), 'absent'), (sid(4), pid(3), 'absent'), (sid(3), pid(3), 'absent'), (sid(2), pid(3), 'absent'), (sid(1), pid(3), 'present'),
  (sid(3), pid(4), 'absent'), (sid(2), pid(4), 'absent'), (sid(1), pid(4), 'absent'),
  (sid(6), pid(5), 'absent'), (sid(4), pid(5), 'absent'), (sid(3), pid(5), 'absent'), (sid(2), pid(5), 'absent'), (sid(1), pid(5), 'absent'),
  -- Ева: три пропуска в своей группе, но вчера позже была в G2
  (sid(3), pid(6), 'absent'), (sid(2), pid(6), 'absent'), (sid(1), pid(6), 'absent'), (sid(10), pid(6), 'present'),
  (sid(3), pid(8), 'absent'), (sid(2), pid(8), 'absent'), (sid(1), pid(8), 'absent'),
  (sid(3), pid(9), 'absent'), (sid(2), pid(9), 'absent'), (sid(1), pid(9), 'absent'),
  (sid(21), pid(20), 'absent'), (sid(22), pid(20), 'absent'), (sid(23), pid(20), 'absent'), (sid(21), pid(21), 'present'), (sid(22), pid(21), 'present'), (sid(23), pid(21), 'present');
-- ближайшая тренировка G1 через два дня
insert into weekly_schedule (group_id, weekday, starts_at, ends_at, kind)
  values ('00000000-0000-0000-0000-0000000000e1', extract(isodow from (select today + 2 from t))::int, '18:00', null, 'Групповая');
insert into training_absences (player_id, day) select pid(8), (select today from t) + n from generate_series(2, 4) n;
insert into training_absences (player_id, day) values (pid(1), (select today + 3 from t)); -- после ближайшей тренировки: не считается предупреждением о ней

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid), pid(int) to authenticated;

select as_user('00000000-0000-0000-0000-0000000000a1');
select results_eq($$select full_name, group_name, missed, (select today from t) - last_present, away_until - (select today from t) from missed_trainings_list()$$,
  $$values ('Даня никогда', 'G1', 5, null::int, null::int), ('Аня три пропуска', 'G1', 3, 6, null), ('Зоя предупредили', 'G1', 3, null, 4)$$,
  'ДН-01..05: только активные с тремя зачетными пропусками подряд, длинная серия выше, предупреждение отдельно');
select is((select parents from missed_trainings_list() where player_id = pid(1)),
  '[{"name": "Мама", "username": "mama_ani"}, {"name": "Папа", "username": null}]'::jsonb, 'ДН-06: родители с доступом, с ником первым, отозванного нет');
select is((select parents from missed_trainings_list() where player_id = pid(5)), '[]'::jsonb, 'ДН-06: родителя нет');

select as_user('00000000-0000-0000-0000-0000000000a2');
select results_eq($$select full_name from missed_trainings_list()$$, $$values ('Чужой клуб')$$, 'ДН-07: другой клуб видит только своих');
select as_user('00000000-0000-0000-0000-0000000000a3');
select throws_ok($$select * from missed_trainings_list()$$, '42501', 'forbidden', 'ДН-07: клуб не определен');
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select * from missed_trainings_list()$$, '42501', 'forbidden', 'ДН-07: тренер');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select * from missed_trainings_list()$$, '42501', 'forbidden', 'ДН-07: родитель');
reset role;
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select * from missed_trainings_list()$$, '42501', 'not authenticated', 'ДН-07: без входа');
select ok(not has_function_privilege('anon', 'public.missed_trainings_list()', 'execute'), 'anon не выполняет');
select ok(has_function_privilege('authenticated', 'public.missed_trainings_list()', 'execute'), 'authenticated выполняет, право проверяет функция');
select is((select provolatile::text from pg_proc where oid = 'public.missed_trainings_list()'::regprocedure), 's', 'ДН-10: функция только читает');

select * from finish();
rollback;
