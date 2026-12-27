-- pgTAP: #915 (0476). Перенос тренировки в журнале не склеивает занятия и отказывает на неоднозначном наборе строк.
-- Условия: docs/acceptance/training-log-edit-ambiguity-915.md
begin;
create extension if not exists pgtap;
select plan(27);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
insert into clubs (id, name) values ('91500000-0000-0000-0000-00000000c001', 'Клуб А'), ('91500000-0000-0000-0000-00000000c002', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('91500000-0000-0000-0000-0000000000a1', 915001, 'Админ А', true, '91500000-0000-0000-0000-00000000c001'),
  ('91500000-0000-0000-0000-0000000000a2', 915002, 'Админ Б', true, '91500000-0000-0000-0000-00000000c002'),
  ('91500000-0000-0000-0000-0000000000b1', 915003, 'Родитель', false, '91500000-0000-0000-0000-00000000c001');
insert into training_log (club_id, external_id, held_on, coach, location, group_label, kind, starts_at, ends_at, hours, held)
select ('91500000-0000-0000-0000-00000000c00' || c)::uuid, x, d, coach, loc, g, kind, st, en, 1, held
from (values
  (1, 'two-17',   date '2026-10-01', 'Дима',  'Поле', 'U9',  'Групповая',  time '17:00', time '18:00', true),
  (1, 'two-20',   date '2026-10-01', 'Дима',  'Поле', 'U9',  'Групповая',  time '20:00', time '21:00', true),
  (1, 'off-17',   date '2026-10-02', 'Дима',  'Поле', 'U9',  'Групповая',  time '17:00', time '18:00', true),
  (1, 'off-20',   date '2026-10-02', 'Павел', 'Поле', 'U9',  'Групповая',  time '20:00', time '21:00', false),
  (1, 'kind-g',   date '2026-10-03', 'Дима',  'Поле', 'U9',  'Групповая',  time '17:00', time '18:00', true),
  (1, 'kind-v',   date '2026-10-03', 'Павел', 'Поле', 'U9',  'Вратарская', time '17:00', time '18:00', true),
  (1, 'null-1',   date '2026-10-04', 'Дима',  'Поле', 'U9',  'Групповая',  null, null, true),
  (1, 'null-2',   date '2026-10-04', 'Дима',  'Поле', 'U9',  'Групповая',  null, null, true),
  (1, 'nloc-1',   date '2026-10-05', 'Дима',  'Поле', 'U9',  'Групповая',  null, null, true),
  (1, 'nloc-2',   date '2026-10-05', 'Павел', 'Зал',  'U9',  'Групповая',  null, null, true),
  (1, 'null-ok1', date '2026-10-06', 'Дима',  'Поле', 'U9',  'Групповая',  null, null, true),
  (1, 'null-ok2', date '2026-10-06', 'Павел', 'Поле', 'U9',  'Групповая',  null, null, true),
  (2, 'b-20',     date '2026-10-07', 'Дима',  'Поле', 'U9',  'Групповая',  time '20:00', time '21:00', true),
  (2, 'b-17',     date '2026-10-07', 'Дима',  'Поле', 'U9',  'Групповая',  time '17:00', time '18:00', true),
  (1, 'a-17',     date '2026-10-07', 'Дима',  'Поле', 'U9',  'Групповая',  time '17:00', time '18:00', true)
) v(c, x, d, coach, loc, g, kind, st, en, held);
-- старый дубль одного занятия, записанный до защиты 0386
alter table training_log disable trigger training_log_guard_duplicate;
insert into training_log (club_id, external_id, held_on, coach, group_label, kind, starts_at, ends_at, hours, held) values
  ('91500000-0000-0000-0000-00000000c001', 'dup-1', '2026-10-08', 'Дима', 'U9', 'Групповая', '17:00', '18:00', 1, true),
  ('91500000-0000-0000-0000-00000000c001', 'dup-2', '2026-10-08', 'Дима', 'U9', 'Групповая', '17:00', '18:00', 1, true);
alter table training_log enable trigger training_log_guard_duplicate;
create temp table was as select * from training_log;
grant select on was to authenticated;

create function pg_temp.act(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.changed() returns bigint language sql as $$ select count(*) from (table training_log except table was) x $$;

select pg_temp.act('91500000-0000-0000-0000-0000000000a1');
-- 1. другое проведённое занятие на новом времени
select throws_ok($$select tl_edit_session('2026-10-01', 'U9', '17:00', '20:00', '21:00', 'Поле')$$, '23505', 'session exists at new time', 'перенос на время другого проведённого занятия отклонён');
reset role;
select is(pg_temp.changed(), 0::bigint, 'после отказа строки не изменились, занятий по-прежнему два');
select pg_temp.act('91500000-0000-0000-0000-0000000000a1');
select is(tl_edit_session('2026-10-01', 'U9', '17:00', '18:30', '19:30', 'Поле'), 1, 'перенос на свободное время меняет только своё занятие');
reset role;
select is((select starts_at from training_log where external_id = 'two-20'), '20:00'::time, 'второе занятие дня не тронуто');
select pg_temp.act('91500000-0000-0000-0000-0000000000a1');
-- 3. место и конец без смены начала; снятая строка не мешает
select is(tl_edit_session('2026-10-01', 'U9', '20:00', '20:00', '21:30', 'Зал'), 1, 'правка конца и места без смены начала проходит');
select is(tl_edit_session('2026-10-02', 'U9', '17:00', '20:00', '21:00', 'Поле'), 1, 'снятая строка на новом времени переносу не мешает');
-- 2а. разные виды
select throws_ok($$select tl_edit_session('2026-10-03', 'U9', '17:00', '18:00', '19:00', 'Поле')$$, 'P0003', 'ambiguous session', 'групповая и вратарская в одно время: отказ');
reset role;
select is((select count(*)::int from training_log where held_on = '2026-10-03' and starts_at = '17:00'), 2, 'после отказа обе строки на месте');
select pg_temp.act('91500000-0000-0000-0000-0000000000a1');
-- 2б. время неизвестно
select throws_ok($$select tl_edit_session('2026-10-04', 'U9', null, '18:00', '19:00', 'Поле')$$, 'P0003', 'ambiguous session', 'без времени тренер записан дважды: это два занятия, отказ');
select throws_ok($$select tl_edit_session('2026-10-05', 'U9', null, '18:00', '19:00', 'Поле')$$, 'P0003', 'ambiguous session', 'без времени разные места: отказ');
select is(tl_edit_session('2026-10-06', 'U9', null, '18:00', '19:00', 'Поле'), 2, 'без времени, но одно занятие двух тренеров: время ставится обоим');
select is(tl_edit_session('2026-10-08', 'U9', '17:00', '18:00', '19:00', 'Поле'), 2, 'старый дубль одного занятия с известным временем правится вместе');
-- 4. другой клуб
select is(tl_edit_session('2026-10-07', 'U9', '17:00', '20:00', '21:00', 'Поле'), 1, 'занятие другого клуба на новом времени не мешает');
reset role;
select is((select string_agg(external_id || '=' || starts_at, ',' order by external_id) from training_log where club_id = '91500000-0000-0000-0000-00000000c002'), 'b-17=17:00:00,b-20=20:00:00', 'строки другого клуба не изменились');
create temp table was2 as select * from training_log;
select pg_temp.act('91500000-0000-0000-0000-0000000000a2');
select throws_ok($$select tl_edit_session('2026-10-01', 'U9', '18:30', '19:00', '20:00', 'Поле')$$, 'P0002', 'not found', 'администратор другого клуба занятие не находит');
select throws_ok($$select tl_edit_session('2026-10-03', 'U9', '17:00', '18:00', '19:00', 'Поле')$$, 'P0002', 'not found', 'о неоднозначном занятии чужого клуба отказ ничего не сообщает');
select is(tl_edit_session('2026-10-07', 'U9', '17:00', '17:30', '18:30', 'Поле'), 1, '[public.tl_edit_session(date,text,time without time zone,time without time zone,time without time zone,text)] direct');
reset role;
-- у обоих клубов 07.10 есть группа U9: изменилась только строка своего клуба, отказы выше ничего не записали
select is((select string_agg(external_id, ',') from (table training_log except table was2) x), 'b-17', '[public.tl_edit_session(date,text,time without time zone,time without time zone,time without time zone,text)] cross-club');
-- 6. прежние отказы
select pg_temp.act('91500000-0000-0000-0000-0000000000a1');
select throws_ok($$select tl_edit_session('2026-10-01', 'U9', '15:00', '20:00', '21:00', 'Поле')$$, 'P0002', 'not found', 'нет занятия на старом времени: not found, а не конфликт');
select throws_ok($$select tl_edit_session('2026-10-01', 'U9', '20:00', '21:00', '20:30', 'Поле')$$, '22023', 'bad time', 'конец раньше начала');
select throws_ok($$select tl_edit_session('2026-10-01', ' ', '20:00', '21:00', null, null)$$, '22023', 'fields required', 'пустое название');
select pg_temp.act('91500000-0000-0000-0000-0000000000b1');
select throws_ok($$select tl_edit_session('2026-10-01', 'U9', '20:00', '21:00', null, null)$$, '42501', 'forbidden', 'не администратор');
reset role;
select is((select count(*)::int from training_log t join was w using (id) where (t.external_id, t.club_id, t.coach, t.held, t.kind) is distinct from (w.external_id, w.club_id, w.coach, w.held, w.kind)), 0, 'ключи, клуб, тренер, вид и отметка не меняются');
select is((select count(*)::int from training_log where club_id in ('91500000-0000-0000-0000-00000000c001', '91500000-0000-0000-0000-00000000c002')), 17, 'строк столько же');
-- прежний клиент передает дату, группу и время: строки, которых нет в его запросах, остаются с прежними значениями
select is((select string_agg(external_id, ',' order by external_id) from (table training_log except table was) x), 'a-17,b-17,dup-1,dup-2,null-ok1,null-ok2,off-17,two-17,two-20',
  '[public.tl_edit_session(date,text,time without time zone,time without time zone,time without time zone,text)] legacy');
select ok(has_function_privilege('authenticated', 'tl_edit_session(date,text,time,time,time,text)', 'execute') and not has_function_privilege('anon', 'tl_edit_session(date,text,time,time,time,text)', 'execute'), 'права: authenticated да, anon нет');
select ok((select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = 'tl_edit_session(date,text,time,time,time,text)'::regprocedure), 'SECURITY DEFINER с пустым search_path');
select * from finish();
rollback;
