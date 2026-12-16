-- pgTAP: счетчик недошедших уведомлений для «Требует внимания» (0318, #1004).
begin;
create extension if not exists pgtap;
select plan(11);

insert into clubs (id, name) values
  ('00000000-0000-0000-0000-00000000c001', 'Клуб'),
  ('00000000-0000-0000-0000-00000000c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 9501, 'Админ', true, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000a2', 9502, 'Админ 2', true, '00000000-0000-0000-0000-00000000c002'),
  ('00000000-0000-0000-0000-0000000000a3', 9503, 'Админ без клуба', true, null),
  ('00000000-0000-0000-0000-0000000000e1', 9504, 'Тренер', false, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000b1', 9511, 'Мама Ани', false, null),
  ('00000000-0000-0000-0000-0000000000b2', 9512, 'Папа Бори', false, null),
  ('00000000-0000-0000-0000-0000000000b3', 9513, 'Гость', false, null);
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c002', 'U9', 'Vake');
insert into players (id, club_id, group_id, full_name, status, external_id) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'Аня', 'active', 'N1'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000f2', 'Боря', 'active', 'N2');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'v', now()),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'v', now());
insert into notifications (user_id, kind, text, state, created_at) values
  ('00000000-0000-0000-0000-0000000000b1', 't', 'не дошло маме Ани', 'failed', now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000000b1', 't', 'не дошло давно', 'failed', now() - interval '8 days'),
  ('00000000-0000-0000-0000-0000000000b1', 't', 'дошло', 'sent', now()),
  ('00000000-0000-0000-0000-0000000000b1', 't', 'в очереди', 'pending', now()),
  ('00000000-0000-0000-0000-0000000000e1', 't', 'не дошло тренеру', 'failed', now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000000b2', 't', 'не дошло папе Бори', 'failed', now()),
  ('00000000-0000-0000-0000-0000000000b3', 't', 'не дошло гостю', 'failed', now());

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create temp table r (who text, n int);
grant insert on r to authenticated;

select as_user('00000000-0000-0000-0000-0000000000a1');
insert into r select 'a1', notifications_failed_recent();
reset role;
select as_user('00000000-0000-0000-0000-0000000000a2');
insert into r select 'a2', notifications_failed_recent();
reset role;

select is((select n from r where who = 'a1'), 2,
  'клуб 1: мама Ани (через ребенка) и тренер клуба; старше 7 дней, дошедшие и в очереди не в счет');
select is((select n from r where who = 'a2'), 1, 'клуб 2: только папа Бори, чужой клуб не виден');

select as_user('00000000-0000-0000-0000-0000000000e1');
select throws_ok('select notifications_failed_recent()', '42501', 'forbidden', 'не администратор: отказ');
reset role;
select as_user('00000000-0000-0000-0000-0000000000a3');
select throws_ok('select notifications_failed_recent()', '42501', 'forbidden', 'администратор без клуба при двух клубах: отказ, а не общая выборка');
reset role;

-- единственный клуб в базе: получатели без клуба (гость) тоже его
delete from player_guardians where user_id = '00000000-0000-0000-0000-0000000000b2';
delete from players where club_id = '00000000-0000-0000-0000-00000000c002';
delete from groups where club_id = '00000000-0000-0000-0000-00000000c002';
delete from users where id = '00000000-0000-0000-0000-0000000000a2';
delete from clubs where id = '00000000-0000-0000-0000-00000000c002';
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into r select 'single', notifications_failed_recent();
reset role;
select is((select n from r where who = 'single'), 4, 'единственный клуб: в счет идут и получатели без клуба (папа Бори, гость)');

select ok(not has_table_privilege('authenticated', 'public.notifications', 'select'), 'таблица уведомлений по-прежнему закрыта для клиента');
select ok(has_function_privilege('authenticated', 'public.notifications_failed_recent()', 'execute'), 'authenticated может вызвать функцию');
select ok(not has_function_privilege('anon', 'public.notifications_failed_recent()', 'execute'), 'anon не может вызвать функцию');
select ok((select prosecdef from pg_proc where oid = 'public.notifications_failed_recent()'::regprocedure), 'security definer');
select ok((select proconfig @> array['search_path=public, pg_temp'] from pg_proc where oid = 'public.notifications_failed_recent()'::regprocedure), 'search_path = public, pg_temp');
select is((select provolatile from pg_proc where oid = 'public.notifications_failed_recent()'::regprocedure), 's'::"char", 'функция только читает (stable)');

select * from finish();
rollback;
