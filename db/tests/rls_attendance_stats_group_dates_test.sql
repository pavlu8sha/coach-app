-- pgTAP: статистика посещаемости по датам состава группы (0287). Условия: docs/ATTENDANCE_STATS_BY_GROUP_DATES_ACCEPTANCE.md.
begin;
create extension if not exists pgtap;
select plan(19);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c287', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000287a1', 828701, 'Админ', true),
  ('00000000-0000-0000-0000-0000000287c1', 828702, 'Тренер Ortachala', false),
  ('00000000-0000-0000-0000-0000000287b1', 828703, 'Родитель', false);
insert into groups (id, club_id, name) values
  ('00000000-0000-0000-0000-0000000287e1', '00000000-0000-0000-0000-00000000c287', 'Ortachala U12'),
  ('00000000-0000-0000-0000-0000000287e2', '00000000-0000-0000-0000-00000000c287', 'Isani');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000287c1', '00000000-0000-0000-0000-0000000287e1');
-- Аня всегда в Ortachala; Вова переведен в Isani 3 декабря; Галя добавлена в Isani 5 декабря
insert into players (id, club_id, group_id, full_name, status, joined_on) values
  ('00000000-0000-0000-0000-0000000287d1', '00000000-0000-0000-0000-00000000c287', '00000000-0000-0000-0000-0000000287e1', 'Аня', 'active', '2026-01-01'),
  ('00000000-0000-0000-0000-0000000287d2', '00000000-0000-0000-0000-00000000c287', '00000000-0000-0000-0000-0000000287e1', 'Вова', 'active', '2026-01-01'),
  ('00000000-0000-0000-0000-0000000287d3', '00000000-0000-0000-0000-00000000c287', '00000000-0000-0000-0000-0000000287e2', 'Галя', 'active', '2026-12-05'),
  ('00000000-0000-0000-0000-0000000287d4', '00000000-0000-0000-0000-00000000c287', '00000000-0000-0000-0000-0000000287e2', 'Дима', 'active', '2026-01-01'),
  ('00000000-0000-0000-0000-0000000287d5', '00000000-0000-0000-0000-00000000c287', '00000000-0000-0000-0000-0000000287e1', 'Ева', 'active', '2026-01-01');
-- перевод Вовы 3 декабря (история ведется триггером «с сегодня», поэтому даты задаются напрямую)
update players set group_id = '00000000-0000-0000-0000-0000000287e2' where id = '00000000-0000-0000-0000-0000000287d2';
update player_group_history set valid_to = '2026-12-03' where player_id = '00000000-0000-0000-0000-0000000287d2' and valid_to is not null;
update player_group_history set valid_from = '2026-12-03' where player_id = '00000000-0000-0000-0000-0000000287d2' and valid_to is null;

insert into sessions (id, group_id, starts_at) values
  ('00000000-0000-0000-0000-0000000287f1', '00000000-0000-0000-0000-0000000287e1', '2026-12-01 15:00+04'),
  ('00000000-0000-0000-0000-0000000287f2', '00000000-0000-0000-0000-0000000287e1', '2026-12-04 15:00+04'),
  ('00000000-0000-0000-0000-0000000287f3', '00000000-0000-0000-0000-0000000287e1', '2026-12-06 15:00+04'),
  ('00000000-0000-0000-0000-0000000287f4', '00000000-0000-0000-0000-0000000287e2', '2026-12-02 15:00+04'),
  ('00000000-0000-0000-0000-0000000287f5', '00000000-0000-0000-0000-0000000287e2', '2026-12-04 15:00+04'),
  ('00000000-0000-0000-0000-0000000287f6', '00000000-0000-0000-0000-0000000287e2', '2026-12-07 15:00+04');
insert into attendance (session_id, player_id, status) values
  ('00000000-0000-0000-0000-0000000287f1', '00000000-0000-0000-0000-0000000287d1', 'present'),
  ('00000000-0000-0000-0000-0000000287f1', '00000000-0000-0000-0000-0000000287d2', 'absent'),
  ('00000000-0000-0000-0000-0000000287f2', '00000000-0000-0000-0000-0000000287d1', 'present'),
  ('00000000-0000-0000-0000-0000000287f3', '00000000-0000-0000-0000-0000000287d1', 'absent'),
  ('00000000-0000-0000-0000-0000000287f3', '00000000-0000-0000-0000-0000000287d5', 'present'),
  ('00000000-0000-0000-0000-0000000287f3', '00000000-0000-0000-0000-0000000287d2', 'absent'), -- ошибочная отметка уже после перевода: не считается
  ('00000000-0000-0000-0000-0000000287f4', '00000000-0000-0000-0000-0000000287d4', 'present'),
  ('00000000-0000-0000-0000-0000000287f5', '00000000-0000-0000-0000-0000000287d2', 'present'),
  ('00000000-0000-0000-0000-0000000287f5', '00000000-0000-0000-0000-0000000287d4', 'present'),
  ('00000000-0000-0000-0000-0000000287f6', '00000000-0000-0000-0000-0000000287d2', 'present'),
  ('00000000-0000-0000-0000-0000000287f6', '00000000-0000-0000-0000-0000000287d3', 'present');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

select as_user('00000000-0000-0000-0000-0000000287a1');
-- У1, У2: переведенный считается в старой группе только до перевода, в новой только с перевода
select is((select array[attended, total] from attendance_stats('2026-12-01', '2026-12-31') where group_name = 'Ortachala U12' and full_name = 'Вова'), array[0, 1], 'Вова в Ortachala: одно занятие до перевода (1 декабря), отметка 6 декабря после перевода не считается');
select is((select array[attended, total] from attendance_stats('2026-12-01', '2026-12-31') where group_name = 'Isani' and full_name = 'Вова'), array[2, 2], 'Вова в Isani: два занятия с перевода, занятие 2 декабря не считается');
-- У5: игрок без переводов считается за все занятия
select is((select array[attended, total] from attendance_stats('2026-12-01', '2026-12-31') where group_name = 'Ortachala U12' and full_name = 'Аня'), array[2, 3], 'Аня без переводов: 2 из 3, как раньше');
select is((select array[attended, total] from attendance_stats('2026-12-01', '2026-12-31') where group_name = 'Isani' and full_name = 'Дима'), array[2, 3], 'Дима без переводов: 2 из 3');
-- дата добавления
select is((select array[attended, total] from attendance_stats('2026-12-01', '2026-12-31') where group_name = 'Isani' and full_name = 'Галя'), array[1, 1], 'Галя добавлена 5 декабря: считается только занятие 7 декабря');
-- У4: число занятий группы
select is((select distinct sessions from attendance_stats('2026-12-01', '2026-12-31') where group_name = 'Ortachala U12'), 3, 'sessions: у Ortachala три проведенных занятия');
select is((select distinct sessions from attendance_stats('2026-12-01', '2026-12-31') where group_name = 'Isani'), 3, 'sessions: у Isani три проведенных занятия');
-- У1: attended не больше total
select is((select count(*)::int from attendance_stats('2026-12-01', '2026-12-31') where attended > total), 0, 'нигде «был» не больше занятий');
-- У3: без своих занятий игрок в группе не показывается
select is((select count(*)::int from attendance_stats('2026-12-04', '2026-12-31') where group_name = 'Ortachala U12' and full_name = 'Вова'), 0, 'за период после перевода Вовы нет в строках Ortachala');
-- процент группы: Ortachala = (Аня 2 + Ева 1 + Вова 0) / (3 + 3 + 1) = 3 из 7, раньше было 3 из 9
select is((select sum(attended)::int * 100 / sum(total)::int from attendance_stats('2026-12-01', '2026-12-31') where group_name = 'Ortachala U12'), 42, 'Ortachala: 3 «был» из 7 возможных = 42%, а не 3 из 9');

-- У6: права
select as_user('00000000-0000-0000-0000-0000000287c1');
select is((select array_agg(distinct group_name) from attendance_stats('2026-12-01', '2026-12-31')), array['Ortachala U12'], 'тренер видит только свою группу');
select as_user('00000000-0000-0000-0000-0000000287b1');
select throws_ok($$select * from attendance_stats('2026-12-01', '2026-12-31')$$, '42501', 'forbidden', 'родителю недоступно');
reset role;
-- П1 ревью #1097: два клуба; администратор клуба A не видит клуб B, администратор без клуба получает отказ
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c288', 'Второй клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000287a2', 828704, 'Админ клуба A', true, '00000000-0000-0000-0000-00000000c287'),
  ('00000000-0000-0000-0000-0000000287a3', 828705, 'Админ без клуба', true, null),
  ('00000000-0000-0000-0000-0000000287a4', 828706, 'Админ клуба B', true, '00000000-0000-0000-0000-00000000c288');
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000287e9', '00000000-0000-0000-0000-00000000c288', 'Чужая U12');
insert into players (id, club_id, group_id, full_name, status, joined_on) values
  ('00000000-0000-0000-0000-0000000287d9', '00000000-0000-0000-0000-00000000c288', '00000000-0000-0000-0000-0000000287e9', 'Чужой', 'active', '2026-01-01');
insert into sessions (id, group_id, starts_at) values ('00000000-0000-0000-0000-0000000287f9', '00000000-0000-0000-0000-0000000287e9', '2026-12-02 15:00+04');
insert into attendance (session_id, player_id, status) values ('00000000-0000-0000-0000-0000000287f9', '00000000-0000-0000-0000-0000000287d9', 'present');
select as_user('00000000-0000-0000-0000-0000000287a2');
select is((select array_agg(distinct group_name order by group_name) from attendance_stats('2026-12-01', '2026-12-31')), array['Isani', 'Ortachala U12'], 'администратор клуба A видит только группы клуба A');
select as_user('00000000-0000-0000-0000-0000000287a4');
select is((select array_agg(distinct group_name) from attendance_stats('2026-12-01', '2026-12-31')), array['Чужая U12'], 'администратор клуба B видит только клуб B');
select as_user('00000000-0000-0000-0000-0000000287a3');
select throws_ok($$select * from attendance_stats('2026-12-01', '2026-12-31')$$, '42501', 'forbidden', 'администратор без клуба (два клуба): отказ, а не данные всех клубов');
reset role;
select ok(not has_function_privilege('anon', 'public.attendance_stats(date,date)', 'execute'), 'anon не может вызвать');
select ok(has_function_privilege('authenticated', 'public.attendance_stats(date,date)', 'execute'), 'authenticated может вызвать');
select ok((select prosecdef from pg_proc where oid = 'public.attendance_stats(date,date)'::regprocedure), 'security definer');
select ok((select 'search_path=""' = any(proconfig) from pg_proc where oid = 'public.attendance_stats(date,date)'::regprocedure), 'пустой search_path');

select * from finish();
rollback;
