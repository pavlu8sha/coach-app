-- pgTAP: дата вступления игрока выбирается в форме (миграция 0251, Issue #895). Условия: docs/PLAYER_JOINED_ON_ACCEPTANCE.md. Фикстуры вымышленные.
-- Все даты фиксированы (сентябрь–декабрь 2026), кроме проверки верхней границы (она считается от сегодняшнего дня).
begin;
create extension if not exists pgtap;
select plan(26);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 9961, 'Админ', true, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000c1', 9963, 'Тренер', false, null);
insert into groups (id, club_id, name, location) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9-B', 'Чиовани');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
-- d001 новый без joined_on (created_at 2026-11-15); d002 новый с joined_on 2026-11-01 (задним числом); d003 новый с joined_on 2026-12-10 (позже created_at); d004 из импорта с joined_on (игнорируется)
insert into players (id, club_id, group_id, full_name, status, external_id, created_at, joined_on) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Без даты', 'active', null, '2026-11-15 10:00+04', null),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Задним числом', 'active', null, '2026-11-15 10:00+04', '2026-11-01'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Позже', 'active', null, '2026-11-15 10:00+04', '2026-12-10'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Импорт', 'active', 'KS-0001', '2026-11-15 10:00+04', '2026-12-10');
insert into rules (club_id, code, points, explanation, active_from) values ('00000000-0000-0000-0000-00000000c001', 'attendance_present', 1, 'Тренировка', date '2026-01-01');
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated;

-- У1/У2: единый источник даты
select is(player_added_day('00000000-0000-0000-0000-00000000d001'), date '2026-11-15', 'У2: без joined_on дата добавления = день created_at (как в 0248)');
select is(player_added_day('00000000-0000-0000-0000-00000000d002'), date '2026-11-01', 'У1: joined_on задана, дата добавления = joined_on (раньше created_at)');
select is(player_added_day('00000000-0000-0000-0000-00000000d003'), date '2026-12-10', 'У1: joined_on позже created_at');
-- 0254: у игрока с external_id ограничение действует только при заданной joined_on (здесь задана 2026-12-10)
select is(player_added_day('00000000-0000-0000-0000-00000000d004'), date '2026-12-10', 'У1 (0254): игрок из импорта с joined_on ограничен ею');
select is(player_added_month('00000000-0000-0000-0000-00000000d002'), date '2026-11-01', 'У1: месяц добавления от joined_on');

-- У5/У6: «Отметки»: состав на дату занятия
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d002', date '2026-10-31'), false, 'У5: до joined_on не в составе');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d002', date '2026-11-01'), true, 'У5: в составе с joined_on, раньше created_at');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d003', date '2026-12-09'), false, 'У6: до joined_on (позже created_at) не в составе');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d003', date '2026-12-10'), true, 'У6: в день joined_on в составе');
select is(points_player_on_roster('00000000-0000-0000-0000-00000000d004', date '2026-10-01'), false, 'У1 (0254): игрок из импорта с joined_on не в составе до неё');

-- У3/У8: player_save
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select player_save(null, '00000000-0000-0000-0000-00000000c001', '{"full_name":"Новичок Один","group_id":"00000000-0000-0000-0000-0000000000e1","status":"active","joined_on":"2026-12-05"}'::jsonb, '{}'::jsonb)$$, 'У3: создание игрока с датой вступления');
select is((select joined_on from players where full_name = 'Новичок Один'), date '2026-12-05', 'У3: joined_on записана при создании');
select lives_ok($$select player_save(null, '00000000-0000-0000-0000-00000000c001', '{"full_name":"Новичок Два","group_id":"00000000-0000-0000-0000-0000000000e1","status":"active"}'::jsonb, '{}'::jsonb)$$, 'У3: создание без даты');
select is((select joined_on from players where full_name = 'Новичок Два'), null, 'У3: без даты joined_on пуста (умолчание = created_at)');
select lives_ok($$select player_save('00000000-0000-0000-0000-00000000d001', null, '{"full_name":"Без даты","group_id":"00000000-0000-0000-0000-0000000000e1","status":"active"}'::jsonb, '{}'::jsonb)$$, 'У3: правка без ключа joined_on');
select is((select joined_on from players where id = '00000000-0000-0000-0000-00000000d002'), date '2026-11-01', 'У3: чужая дата не тронута');
select lives_ok($$select player_save('00000000-0000-0000-0000-00000000d002', null, '{"full_name":"Задним числом","group_id":"00000000-0000-0000-0000-0000000000e1","status":"active"}'::jsonb, '{}'::jsonb)$$, 'У3: правка игрока без ключа joined_on выполняется');
select is((select joined_on from players where id = '00000000-0000-0000-0000-00000000d002'), date '2026-11-01', 'У3: ключа нет, дата не меняется');
select lives_ok($$select player_save('00000000-0000-0000-0000-00000000d002', null, '{"full_name":"Задним числом","group_id":"00000000-0000-0000-0000-0000000000e1","status":"active","joined_on":""}'::jsonb, '{}'::jsonb)$$, 'У3: пустое значение сбрасывает дату');
select is((select joined_on from players where id = '00000000-0000-0000-0000-00000000d002'), null, 'У3: пустая строка сбросила joined_on к умолчанию');
-- У4: границы
select throws_ok($$select player_save(null, '00000000-0000-0000-0000-00000000c001', '{"full_name":"Слишком рано","status":"active","joined_on":"2019-12-31"}'::jsonb, '{}'::jsonb)$$, '22023', 'invalid joined_on', 'У4: раньше 2020-01-01 отклонена');
select throws_ok($$select player_save(null, '00000000-0000-0000-0000-00000000c001', ('{"full_name":"Слишком поздно","status":"active","joined_on":"' || (current_date + 400)::text || '"}')::jsonb, '{}'::jsonb)$$, '22023', 'invalid joined_on', 'У4: позже сегодня + 366 дней отклонена');
reset role;
select is((select count(*)::int from players where full_name in ('Слишком рано', 'Слишком поздно')), 0, 'У4: отклонённые игроки не созданы');

-- У8: права; тренеру player_save отказывает, прямой UPDATE joined_on тренером не проходит
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select player_save('00000000-0000-0000-0000-00000000d001', null, '{"full_name":"Без даты","status":"active","joined_on":"2026-09-01"}'::jsonb, '{}'::jsonb)$$, '42501', 'forbidden', 'У8: тренеру player_save отказывает');
update players set joined_on = '2026-09-01' where id = '00000000-0000-0000-0000-00000000d001';
reset role;
select is((select joined_on from players where id = '00000000-0000-0000-0000-00000000d001'), null, 'У8: прямой UPDATE joined_on тренером ничего не меняет (RLS)');

-- Страж регрессии (урок 2026-12-04): player_added_day обязана читать joined_on; новая миграция со старым телом даёт красное.
select is((select position('joined_on' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.player_added_day(uuid)')), true, 'Страж: player_added_day читает joined_on');

select * from finish();
rollback;
