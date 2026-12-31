-- pgTAP: каникулы и ручные изменения дня (#1436, миграция 0435). Условия: docs/SCHEDULE_HOLIDAY_ACCEPTANCE.md, К-07а и К-03а.
-- Даты 2099: 07.11 суббота (isodow 6), 09.11 понедельник (1).
\set migration `cat db/migrations/0435_schedule_holiday_manual_resume.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`
\set rollback `cat db/ops/rollback-0435-schedule-holiday-manual-resume.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`
begin;
create extension if not exists pgtap;
select plan(27);

create function u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into clubs (id, name) values (u(1), 'Клуб Р'), (u(2), 'Другой клуб Р');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (u(21), 943301, 'Админ Р', true, u(1)), (u(22), 943302, 'Админ другого клуба Р', true, u(2)), (u(23), 943303, 'Родитель Р', false, u(1));
insert into groups (id, club_id, name, location) values (u(11), u(1), 'U9Р', 'Исани'), (u(12), u(1), 'U11Р', 'Исани');
-- U9Р: суббота 17:00; U11Р: суббота 16:00 и 19:00 (две групповые), понедельник 18:00
insert into weekly_schedule (id, group_id, weekday, starts_at, ends_at, location, kind) values
  (u(41), u(11), 6, '17:00', '18:30', 'Исани', 'Групповая'),
  (u(42), u(12), 6, '16:00', '17:30', 'Исани', 'Групповая'),
  (u(43), u(12), 6, '19:00', '20:00', 'Исани', 'Групповая'),
  (u(44), u(12), 1, '18:00', '19:30', 'Исани', 'Групповая');

create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid), u(int) to authenticated;
create function resume_of(g uuid, d_from date, d_to date) returns text language sql as $$
  select x ->> 'resume' from jsonb_array_elements(schedule_holiday_preview(array[g], d_from, d_to, null) -> 'groups') x $$;
grant execute on function resume_of(uuid, date, date) to authenticated;

-- К-07а: каникулы 07.11 и 14.11; 07.11 администратор ставит новое время, затем отменяет вручную («Ремонт поля»)
select as_user(u(21));
select schedule_holiday_set(array[u(11)], '2099-11-07', '2099-11-14', null, false);
select is((schedule_day_change_set(u(11), '2099-11-07', u(41), '18:00', '19:30', null, false, null, false) ->> 'changed')::boolean, true, 'К-07а: у дня каникул поставлено новое время');
reset role;
select is((select holiday from schedule_day_changes where group_id = u(11) and day = '2099-11-07'), false, 'К-07а: измененный день больше не каникулы');
select is((select holiday from schedule_day_changes where group_id = u(11) and day = '2099-11-14'), true, 'К-07а: соседний день остается каникулами');
select as_user(u(21));
select schedule_day_change_set(u(11), '2099-11-07', u(41), null, null, null, true, 'Ремонт поля', false);
select is((schedule_holiday_clear(array[u(11)], '2099-11-07', '2099-11-14', false) ->> 'cleared')::int, 1, 'К-07а: «Снять каникулы» вернуло только 14.11');
reset role;
select is((select cancelled and note = 'Ремонт поля' from schedule_day_changes where group_id = u(11) and day = '2099-11-07'), true, 'К-07а: ручная отмена 07.11 на месте, с пометкой');
select is((select count(*)::int from schedule_day_changes where group_id = u(11)), 1, 'К-07а: отмена 14.11 снята');
-- отмена вручную сразу поверх каникул (другая пометка)
select as_user(u(21));
select schedule_holiday_set(array[u(11)], '2099-11-14', '2099-11-14', null, false);
select schedule_day_change_set(u(11), '2099-11-14', u(41), null, null, null, true, 'Турнир', false);
select is((schedule_holiday_clear(array[u(11)], '2099-11-07', '2099-11-14', false) ->> 'cleared')::int, 0, 'К-07а: отмена с другой пометкой поверх каникул тоже ручная');
-- каникулы поверх нового времени по-прежнему ставятся и снимаются
select schedule_day_change_set(u(11), '2099-11-21', u(41), '18:00', '19:30', null, false, null, false);
select is((schedule_holiday_set(array[u(11)], '2099-11-21', '2099-11-21', null, false) ->> 'cancelled')::int, 1, 'К-04: день с новым временем заменяется каникулами');
select is((schedule_holiday_clear(array[u(11)], '2099-11-21', '2099-11-21', false) ->> 'cleared')::int, 1, 'К-07: и снимается как каникулы');
reset role;

-- К-03а: дата возобновления. Отмены U9Р: 07.11 и 14.11 вручную
select as_user(u(21));
select is(resume_of(u(11), '2099-10-31', '2099-10-31'), '2099-11-21', 'К-03а: отмененные 07.11 и 14.11 пропущены');
select schedule_day_change_set(u(11), '2099-11-21', u(41), null, null, null, true, 'Турнир', false);
select is(resume_of(u(11), '2099-10-31', '2099-10-31'), null, 'К-03а: в ближайшие 3 недели тренировок нет: даты нет');
select ok((schedule_holiday_preview(array[u(11)], '2099-10-31', '2099-10-31', null) ->> 'text') not like '%возобновятся%', 'К-03а: и в тексте для родителей ее нет');
select schedule_day_change_clear(u(11), '2099-11-14', u(41), false);
select schedule_day_change_set(u(11), '2099-11-14', u(41), '18:00', '19:30', null, false, null, false);
select is(resume_of(u(11), '2099-10-31', '2099-10-31'), '2099-11-14', 'К-03а: день с новым временем не отмена');
-- перенос 14.11 → 11.11: тренировка 11.11, исходный день пропускается
select session_move_plan(u(11), '2099-11-11', '17:00', '2099-11-14', false);
select is(resume_of(u(11), '2099-10-31', '2099-10-31'), '2099-11-11', 'К-03а: запланированный перенос на 11.11 и есть возобновление');
select is(resume_of(u(11), '2099-11-11', '2099-11-13'), '2099-11-28', 'К-03а: перенесенный 14.11 и отмененный 21.11 пропущены');
-- две групповые в день: отмена первой не отменяет день
select schedule_day_change_set(u(12), '2099-11-07', u(42), null, null, null, true, 'Турнир', false);
select is(resume_of(u(12), '2099-11-02', '2099-11-02'), '2099-11-07', 'К-03а: отменена первая из двух, вторая 07.11 состоится');
select schedule_day_change_set(u(12), '2099-11-09', u(44), null, null, null, true, 'Турнир', false);
select is(resume_of(u(12), '2099-11-07', '2099-11-08'), '2099-11-14', 'К-03а: понедельник 09.11 отменен, дальше суббота');
reset role;

-- Контракты БД (docs/DB_CONTRACTS.md)
select as_user(u(23));
select throws_ok($$select schedule_day_change_set(u(11), '2099-11-28', u(41), null, null, null, true, 'Чужой', false)$$, '42501', null, '[public.schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)] direct');
select throws_ok($$select sdc_holiday_resume(u(11), '2099-11-08')$$, '42501', null, 'служебная sdc_holiday_resume закрыта');
select as_user(u(22));
select throws_ok($$select schedule_day_change_set(u(11), '2099-11-28', u(41), null, null, null, true, 'Чужой', false)$$, '42501', null, 'администратор другого клуба: отказ');
reset role;
select is((select count(*)::int from schedule_day_changes where day = '2099-11-28'), 0, '[public.schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)] cross-club');
select as_user(u(21));
select is((schedule_day_change_set(u(11), '2099-11-28', u(41), null, null, null, true, 'Прежний экран', false) - 'id'), '{"changed": true, "queued": 0, "families": 0, "notify_enabled": false}'::jsonb, '[public.schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)] legacy');
reset role;

-- Повторное применение и откат
create function body() returns text language sql as $$ select md5(pg_get_functiondef('schedule_day_change_set(uuid,date,uuid,time,time,text,boolean,text,boolean)'::regprocedure)) $$;
create temp table b as select body() v;
select lives_ok(:'migration', 'повторное применение проходит');
select is(body(), (select v from b), 'повторное применение не меняет функцию');
select lives_ok(:'rollback', 'откат проходит');
select ok(position('holiday' in (select prosrc from pg_proc where oid = 'schedule_day_change_set(uuid,date,uuid,time,time,text,boolean,text,boolean)'::regprocedure)) = 0, 'откат вернул прежнее тело');
select is(public.sdc_holiday_resume(u(11), '2099-11-20'), '2099-11-21'::date, 'после отката дата только по расписанию');

select * from finish();
rollback;
