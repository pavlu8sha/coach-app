-- pgTAP: свое число мест на индивидуальном или вратарском занятии (0289). Условия: docs/acceptance/ind-session-capacity-2026-12-14.md
-- Занятия для экрана записи через 7 дней (экран показывает 60 дней), остальные в 2099 году. Пример Павла: в воскресенье в одно время индивидуальное 3 места, вратарское 4.
begin;
create extension if not exists pgtap;
select plan(33);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 9871, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 9872, 'Тренер', false),
  ('00000000-0000-0000-0000-0000000000b1', 9873, 'Родитель 1', false),
  ('00000000-0000-0000-0000-0000000000b2', 9874, 'Родитель 2', false);
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', 'Боря', 'active'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', 'Вера', 'active'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', 'Гриша', 'active'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c001', 'Даша', 'active'),
  ('00000000-0000-0000-0000-00000000d006', '00000000-0000-0000-0000-00000000c001', 'Егор', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-0000000000b1', 'test', now()),
  ('00000000-0000-0000-0000-00000000d006', '00000000-0000-0000-0000-0000000000b2', 'test', now());
insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-00000000c001', 'booking.notify', 'on', '');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;

select has_column('public', 'individual_sessions', 'capacity', 'у занятия есть свое число мест');

select as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'i', ind_create_session(current_date + 7, '11:00', false, 'Дриблинг');
insert into ids select 'g', ind_create_session(current_date + 7, '11:00', true, null);
select is((select capacity from individual_sessions where id = (select id from ids where k = 'i')), null, 'М1: новое занятие без своего числа мест');

-- М8: не администратор число мест не задает
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select ind_set_capacity((select id from ids where k = 'i'), 3)$$, '42501', 'forbidden', 'М8: тренер число мест не задает');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select ind_set_capacity((select id from ids where k = 'i'), 3)$$, '42501', 'forbidden', 'М8: родитель число мест не задает');
update individual_sessions set capacity = 50 where id = (select id from ids where k = 'i');
reset role;
select is((select capacity from individual_sessions where id = (select id from ids where k = 'i')), null, 'М8: прямое изменение таблицы родителем запрещено (строка не изменилась)');

-- М1, М7: администратор задает 3 и 4, неверные значения отклоняются
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(ind_set_capacity((select id from ids where k = 'i'), 3), 0, 'М1: индивидуальному 3 места, лишних записей нет');
select is(ind_set_capacity((select id from ids where k = 'g'), 4), 0, 'М1: вратарскому 4 места');
select is((select string_agg(capacity::text, ',' order by goalkeepers) from individual_sessions where id in (select id from ids where k in ('i', 'g'))), '3,4', 'М1: числа мест сохранены');
select throws_ok($$select ind_set_capacity((select id from ids where k = 'i'), 0)$$, '22023', 'bad capacity', 'М7: 0 мест отклоняется');
select throws_ok($$select ind_set_capacity((select id from ids where k = 'i'), 101)$$, '22023', 'bad capacity', 'М7: 101 место отклоняется');
select throws_ok($$select ind_set_capacity('00000000-0000-0000-0000-0000000000ff', 3)$$, 'P0002', 'session not found', 'несуществующее занятие');

-- М2: больше своего лимита не записать (клубный лимит 6 и 7 больше)
select ind_add_player((select id from ids where k = 'i'), '00000000-0000-0000-0000-00000000d001');
select ind_add_player((select id from ids where k = 'i'), '00000000-0000-0000-0000-00000000d002');
select ind_add_player((select id from ids where k = 'i'), '00000000-0000-0000-0000-00000000d003');
select throws_ok($$select ind_add_player((select id from ids where k = 'i'), '00000000-0000-0000-0000-00000000d004')$$, '22023', 'session full', 'М2: четвертого на индивидуальное с 3 местами не записать');
select ind_add_player((select id from ids where k = 'g'), '00000000-0000-0000-0000-00000000d001');
select ind_add_player((select id from ids where k = 'g'), '00000000-0000-0000-0000-00000000d002');
select ind_add_player((select id from ids where k = 'g'), '00000000-0000-0000-0000-00000000d003');
select ind_add_player((select id from ids where k = 'g'), '00000000-0000-0000-0000-00000000d004');
select throws_ok($$select ind_add_player((select id from ids where k = 'g'), '00000000-0000-0000-0000-00000000d006')$$, '22023', 'session full', 'М2: пятого на вратарское с 4 местами не записать');

-- М6: родитель видит лимит занятия; М2: родитель тоже не записывает сверх лимита
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select capacity from booking_board() where session_id = (select id from ids where k = 'i')), 3, 'М6: родитель видит 3 места на индивидуальном');
select is((select capacity from booking_board() where session_id = (select id from ids where k = 'g')), 4, 'М6: родитель видит 4 места на вратарском');
select throws_ok($$select booking_signup('individual', (select id from ids where k = 'i'), '00000000-0000-0000-0000-00000000d005')$$, '22023', 'session full', 'М2: родитель сверх лимита занятия не записывает');

-- М4: число меньше записанных сохраняется, записи остаются, новые закрыты
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(ind_set_capacity((select id from ids where k = 'i'), 2), 1, 'М4: записано на 1 больше нового лимита');
select is((select count(*)::int from individual_bookings where session_id = (select id from ids where k = 'i')), 3, 'М4: записи не удалены');
select ind_remove_player((select id from ids where k = 'i'), '00000000-0000-0000-0000-00000000d003');
select throws_ok($$select ind_add_player((select id from ids where k = 'i'), '00000000-0000-0000-0000-00000000d003')$$, '22023', 'session full', 'М4: при 2 записанных и 2 местах новых записей нет');

-- М5: очередь получает сообщение, когда мест стало больше; уменьшение очередь не трогает
select as_user('00000000-0000-0000-0000-0000000000b2');
select waitlist_join('individual', (select id from ids where k = 'i'), '00000000-0000-0000-0000-00000000d006');
select as_user('00000000-0000-0000-0000-0000000000a1');
select ind_set_capacity((select id from ids where k = 'i'), 1);
reset role;
select is((select count(*)::int from notifications where kind = 'waitlist_offer'), 0, 'М5: уменьшение мест очередь не уведомляет');
select as_user('00000000-0000-0000-0000-0000000000a1');
select ind_set_capacity((select id from ids where k = 'i'), 3);
reset role;
select is((select count(*)::int from notifications where kind = 'waitlist_offer' and user_id = '00000000-0000-0000-0000-0000000000b2'), 1, 'М5: мест стало больше, родитель из очереди получил сообщение');
select as_user('00000000-0000-0000-0000-0000000000b2');
select lives_ok($$select waitlist_claim('individual', (select id from ids where k = 'i'), '00000000-0000-0000-0000-00000000d006')$$, 'М5: место из очереди подтверждается');

-- М9: смена типа занятия проверяет свое число мест, а не клубное (у вратарей 7)
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'x', ind_create_session('2099-12-14', '18:00', false, null);
select ind_add_player((select id from ids where k = 'x'), '00000000-0000-0000-0000-00000000d001');
select ind_add_player((select id from ids where k = 'x'), '00000000-0000-0000-0000-00000000d002');
select is(ind_set_capacity((select id from ids where k = 'x'), 1), 1, 'М9: занятию 1 место при 2 записанных');
select throws_ok($$select ind_edit_session((select id from ids where k = 'x'), '2099-12-14', '18:00', null, true)$$, '22023', 'session full', 'М9: смена на вратарское проверяет свое число мест');
select ind_set_capacity((select id from ids where k = 'x'), null);
select lives_ok($$select ind_edit_session((select id from ids where k = 'x'), '2099-12-14', '18:00', null, true)$$, 'М1: без своего числа мест действует клубный лимит вратарей (7)');

-- М3: свое число мест работает при недопустимом значении в настройках клуба
reset role;
insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-00000000c001', 'ind.capIndividual', 'abc', '');
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'y', ind_create_session('2099-12-15', '18:00', false, null);
select ind_set_capacity((select id from ids where k = 'y'), 1);
select lives_ok($$select ind_add_player((select id from ids where k = 'y'), '00000000-0000-0000-0000-00000000d001')$$, 'М3: запись по своему числу мест при недопустимой настройке');
select throws_ok($$select ind_add_player((select id from ids where k = 'y'), '00000000-0000-0000-0000-00000000d002')$$, '22023', 'session full', 'М3: и лимит своего числа соблюдается');

-- М12 (ревью #1101, P1): администратор меняет число мест только у занятий своего клуба; клуб не определен — отказ. Два клуба.
reset role;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c002', 'Второй клуб');
update users set club_id = '00000000-0000-0000-0000-00000000c001' where id = '00000000-0000-0000-0000-0000000000a1';
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a2', 9875, 'Админ второго клуба', true, '00000000-0000-0000-0000-00000000c002'),
  ('00000000-0000-0000-0000-0000000000a3', 9876, 'Админ без клуба', true, null);
select as_user('00000000-0000-0000-0000-0000000000a2');
select throws_ok($$select ind_set_capacity((select id from ids where k = 'y'), 50)$$, '42501', 'forbidden', 'М12: администратор другого клуба число мест не меняет');
select as_user('00000000-0000-0000-0000-0000000000a3');
select throws_ok($$select ind_set_capacity((select id from ids where k = 'y'), 50)$$, '42501', 'forbidden', 'М12: администратор без клуба получает отказ');
reset role;
select is((select capacity from individual_sessions where id = (select id from ids where k = 'y')), 1, 'М12: число мест чужого занятия не изменилось');
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(ind_set_capacity((select id from ids where k = 'y'), 2), 0, 'М12: администратор своего клуба меняет свое занятие');

-- права
reset role;
select ok(not has_function_privilege('authenticated', 'public.ind_session_cap(uuid)', 'execute'), 'служебная ind_session_cap из приложения не вызывается');
select ok(not has_function_privilege('anon', 'public.ind_set_capacity(uuid,integer)', 'execute'), 'гость ind_set_capacity не вызывает');

select * from finish();
rollback;
