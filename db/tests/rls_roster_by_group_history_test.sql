-- pgTAP: состав «Отметок» по истории групп (0253). Условия: docs/ROSTER_BY_GROUP_HISTORY_ACCEPTANCE.md. Фикстуры вымышленные.
begin;
create extension if not exists pgtap;
select plan(28);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 7701, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 7702, 'Тренер', false),
  ('00000000-0000-0000-0000-0000000000b1', 7703, 'Родитель', false);
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a2', 7704, 'Админ другого клуба', true, '00000000-0000-0000-0000-00000000c002'),
  ('00000000-0000-0000-0000-0000000000c2', 7705, 'Тренер другого клуба', false, null);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c002', 'X1');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e3');
insert into groups (id, club_id, name) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'G1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000c001', 'G2');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e2');
-- d001: всегда в G1; d002: был в G1, с 2026-12-01 в G2 (перевод); d003: создан в приложении 2026-12-02 в G1; d004: импортный, всегда в G2
insert into players (id, club_id, group_id, full_name, status, external_id, created_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Аня', 'active', null, '2026-01-01 12:00+04'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e2', 'Боря (переведён)', 'active', null, '2026-01-01 12:00+04'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Гоша (новый)', 'active', null, '2026-12-02 12:00+04'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e2', 'Дима (импорт)', 'active', 'KS-0004', '2026-12-02 12:00+04');
-- перевод Бори 2026-12-01: история вручную (триггер ставит «сегодня»)
update player_group_history set group_id = '00000000-0000-0000-0000-0000000000e1', valid_to = date '2026-12-01' where player_id = '00000000-0000-0000-0000-00000000d002' and valid_to is null;
insert into player_group_history (player_id, group_id, valid_from) values ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000e2', date '2026-12-01');
select is((select count(*)::int from player_group_history where player_id = '00000000-0000-0000-0000-00000000d002'), 2, 'фикстура: у Бори два интервала');
insert into rules (club_id, code, points, explanation, active_from) values ('00000000-0000-0000-0000-00000000c001', 'attendance_present', 1, 'Тренировка', date '2026-01-01');
insert into points_rule_versions (id, club_id, effective_from, params) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c001', '2026-11-01', jsonb_build_object(
  'training', jsonb_build_object('group', 1, 'individual', 2, 'goalkeeper', 2, 'extra', 2, 'moved_group', 1),
  'match', jsonb_build_object('played', 1, 'draw', 1, 'win', 2, 'goal', 1, 'best', 2, 'cap', 5, 'technical', 0),
  'manual', jsonb_build_object('values', jsonb_build_array(1, 2, 3), 'limits', jsonb_build_object('1', 3, '2', 2, '3', 1), 'month_cap', 10),
  'series', jsonb_build_object('thresholds', jsonb_build_array()),
  'group_benchmark', jsonb_build_object('min_size', 5),
  'enabled', jsonb_build_object('training', true, 'match', true, 'series', true, 'manual', true, 'benchmark', true)));
insert into sessions (id, group_id, starts_at, kind, source_key, class) values
  ('00000000-0000-0000-0000-0000000005b1', '00000000-0000-0000-0000-0000000000e1', '2026-11-28 15:00+04', 'training', 'ATT|2026-11-28', 'regular'),
  ('00000000-0000-0000-0000-0000000005b2', '00000000-0000-0000-0000-0000000000e2', '2026-11-28 17:00+04', 'training', 'ATT|2026-11-28', 'regular'),
  ('00000000-0000-0000-0000-0000000005b3', '00000000-0000-0000-0000-0000000000e1', '2026-12-03 15:00+04', 'training', 'ATT|2026-12-03', 'regular'),
  ('00000000-0000-0000-0000-0000000005b4', '00000000-0000-0000-0000-0000000000e2', '2026-12-03 17:00+04', 'training', 'ATT|2026-12-03', 'regular');
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;
select as_user('00000000-0000-0000-0000-0000000000c1');

-- 1-2. до перевода (11-28): Боря в G1, не в G2; Гоша ещё не добавлен; Дима (импорт) в G2
select is((select string_agg(full_name, ',' order by full_name) from group_roster_on_date('00000000-0000-0000-0000-0000000000e1', date '2026-11-28')), 'Аня,Боря (переведён)', 'до перевода G1: Аня и Боря, нового Гоши нет');
select is((select string_agg(full_name, ',' order by full_name) from group_roster_on_date('00000000-0000-0000-0000-0000000000e2', date '2026-11-28')), 'Дима (импорт)', 'до перевода G2: Бори нет, импортный Дима есть');
-- после перевода и добавления (12-03)
select is((select string_agg(full_name, ',' order by full_name) from group_roster_on_date('00000000-0000-0000-0000-0000000000e1', date '2026-12-03')), 'Аня,Гоша (новый)', 'после перевода G1: Боря ушёл, Гоша добавлен');
select is((select string_agg(full_name, ',' order by full_name) from group_roster_on_date('00000000-0000-0000-0000-0000000000e2', date '2026-12-03')), 'Боря (переведён),Дима (импорт)', 'после перевода G2: Боря и Дима');
select is((select count(*)::int from group_roster_on_date('00000000-0000-0000-0000-0000000000e1', date '2026-12-01') where full_name = 'Гоша (новый)'), 0, 'Гоша не в списке за день до добавления (12-01 < 12-02)');
select is((select count(*)::int from group_roster_on_date('00000000-0000-0000-0000-0000000000e1', date '2026-12-02') where full_name = 'Гоша (новый)'), 1, 'Гоша в списке в день добавления');

-- 5. mark_attendance: Боря на прошлом занятии G1 (до перевода) — можно; на прошлом занятии G2 до перевода — нельзя
select lives_ok($$select mark_attendance('00000000-0000-0000-0000-0000000005b1', '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"},{"player_id":"00000000-0000-0000-0000-00000000d002","status":"absent"}]')$$, 'G1, 11-28: Аня и Боря (он тогда в G1), Гоши нет в обязательном составе');
select throws_ok($$select mark_attendance('00000000-0000-0000-0000-0000000005b2', '[{"player_id":"00000000-0000-0000-0000-00000000d004","status":"present"},{"player_id":"00000000-0000-0000-0000-00000000d002","status":"present"}]')$$, null, 'player not in group', 'G2, 11-28: Боря тогда не был в G2');
select lives_ok($$select mark_attendance('00000000-0000-0000-0000-0000000005b2', '[{"player_id":"00000000-0000-0000-0000-00000000d004","status":"present"}]')$$, 'G2, 11-28: достаточно Димы, Боря не обязателен (он тогда в G1)');
-- 6. неполный состав по-прежнему отклоняется
select throws_ok($$select mark_attendance('00000000-0000-0000-0000-0000000005b3', '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"}]')$$, '22023', 'roster incomplete', 'G1, 12-03: без Гоши состав неполный');
select lives_ok($$select mark_attendance('00000000-0000-0000-0000-0000000005b3', '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"},{"player_id":"00000000-0000-0000-0000-00000000d003","status":"present"}]')$$, 'G1, 12-03: Аня и Гоша — полный состав, Бори (в G2) не требуется');
reset role;
select is((select count(*)::int from attendance where session_id = '00000000-0000-0000-0000-0000000005b3' and player_id = '00000000-0000-0000-0000-00000000d002'), 0, 'Боря на 12-03 в G1 не отмечен');

-- 3. сохранённая отметка остаётся видимой и редактируемой независимо от группы: Боря отмечен в G1 за 11-28, потом его «переводят» ещё раз, отметка в списке
select is((select count(*)::int from attendance where session_id = '00000000-0000-0000-0000-0000000005b1' and player_id = '00000000-0000-0000-0000-00000000d002'), 1, 'отметка Бори за 11-28 сохранена');
insert into attendance (session_id, player_id, status, marked_by) values ('00000000-0000-0000-0000-0000000005b4', '00000000-0000-0000-0000-00000000d003', 'present', '00000000-0000-0000-0000-0000000000c1');
select is((select count(*)::int from group_roster_on_date('00000000-0000-0000-0000-0000000000e2', date '2026-12-03') where full_name = 'Гоша (новый)'), 1, 'чужая по группе, но уже сохранённая отметка (Гоша в G2) видна в списке G2');
select lives_ok($$select mark_attendance('00000000-0000-0000-0000-0000000005b4', '[{"player_id":"00000000-0000-0000-0000-00000000d003","status":"absent"},{"player_id":"00000000-0000-0000-0000-00000000d002","status":"present"},{"player_id":"00000000-0000-0000-0000-00000000d004","status":"present"}]')$$, 'правка уже сохранённой отметки не блокируется');
reset role;

-- 7. права
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select * from group_roster_on_date('00000000-0000-0000-0000-0000000000e1', date '2026-12-03')$$, '42501', 'forbidden', 'родителю отказ');
reset role;
select is((select count(*)::int from pg_proc p where p.oid = to_regprocedure('public.group_roster_on_date(uuid,date)') and has_function_privilege('anon', p.oid, 'execute')), 0, 'anon не выполняет group_roster_on_date');
select is((select count(*)::int from pg_proc p where p.oid = to_regprocedure('public.group_roster_on_date(uuid,date)') and has_function_privilege('authenticated', p.oid, 'execute')), 1, 'authenticated выполняет');
-- страж: mark_attendance использует историю групп, а не текущую группу
select is((select count(*)::int from pg_proc p where p.oid = to_regprocedure('public.mark_attendance(uuid,jsonb)') and position('points_group_at' in p.prosrc) > 0 and position('points_player_on_roster' in p.prosrc) > 0), 1, 'страж: mark_attendance считает состав по points_group_at и points_player_on_roster');
select is((select count(*)::int from pg_proc p where p.oid = to_regprocedure('public.points_player_on_roster(uuid,date)') and position('player_added' in p.prosrc) > 0), 1, 'страж: points_player_on_roster учитывает дату добавления (0248)');

-- клубная изоляция (ревью #975): чужой клуб — отказ и на чтение состава, и на запись отметок
select as_user('00000000-0000-0000-0000-0000000000c2');
select throws_ok($$select * from group_roster_on_date('00000000-0000-0000-0000-0000000000e1', date '2026-12-03')$$, '42501', 'forbidden', 'тренер другого клуба не читает состав группы клуба 1');
select throws_ok($$select mark_attendance('00000000-0000-0000-0000-0000000005b3', '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"}]')$$, '42501', 'forbidden', 'тренер другого клуба не отмечает в группе клуба 1 (прямой RPC)');
reset role;
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select * from group_roster_on_date('00000000-0000-0000-0000-0000000000e3', date '2026-12-03')$$, '42501', 'forbidden', 'тренер клуба 1 не читает состав группы клуба 2');
reset role;
select as_user('00000000-0000-0000-0000-0000000000a2');
select throws_ok($$select * from group_roster_on_date('00000000-0000-0000-0000-0000000000e1', date '2026-12-03')$$, '42501', 'forbidden', 'администратор клуба 2 не читает состав группы клуба 1');
reset role;
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select * from group_roster_on_date('00000000-0000-0000-0000-0000000000e1', date '2026-12-03')$$, 'администратор без клуба в профиле при двух клубах работает как раньше (клуб не определён)');
reset role;
-- прямой RPC до даты вступления (ревью #975): Гоша вступил 12-02, на занятии 11-28 новой отметки быть не может
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select mark_attendance('00000000-0000-0000-0000-0000000005b1', '[{"player_id":"00000000-0000-0000-0000-00000000d001","status":"present"},{"player_id":"00000000-0000-0000-0000-00000000d002","status":"absent"},{"player_id":"00000000-0000-0000-0000-00000000d003","status":"present"}]')$$, '22023', 'player not joined yet', 'новая отметка до даты вступления отклоняется');
reset role;
select is((select count(*)::int from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid = to_regprocedure('public.roster_access_ok(uuid)') and has_function_privilege(r, p.oid, 'execute')), 0, 'roster_access_ok закрыта для клиентских ролей');

select * from finish();
rollback;
