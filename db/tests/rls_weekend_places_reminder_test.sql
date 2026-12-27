-- pgTAP 0464 (#556): пятничное напоминание о местах. Условия: docs/acceptance/friday-places-reminder.md, М1–М9. Два вымышленных клуба.
begin;
create extension if not exists pgtap;
select no_plan();
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0464-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
end $$;
-- пятница через k недель; момент в этот день по Тбилиси
create or replace function pg_temp.fri(k int default 0) returns date language sql stable as $$ select date_trunc('week', now() at time zone 'Asia/Tbilisi')::date + 11 + 7 * k $$;
create or replace function pg_temp.at(t time, k int default 0, d int default 0) returns timestamptz language sql stable as $$ select ((pg_temp.fri(k) + d) + t) at time zone 'Asia/Tbilisi' $$;
create or replace function pg_temp.dm(k int, d int) returns text language sql stable as $$ select to_char(pg_temp.fri(k) + d, 'DD.MM') $$;
create or replace function pg_temp.sent() returns text language plpgsql as $$
declare t text;
begin
  perform set_config('role', 'none', true);
  select string_agg(right(user_id::text, 2) || ': ' || text, ' | ' order by user_id) into t from public.notifications where kind = 'booking_weekend' and user_id::text like '%-0464-%';
  delete from public.notifications where user_id::text like '%-0464-%';
  return coalesce(t, '');
end $$;
create or replace function pg_temp.ses(n int, k int, d int, t time, gk boolean, cap int default null, club int default 1) returns void language sql as $$
  insert into public.individual_sessions (id, club_id, external_id, starts_at, goalkeepers, capacity)
    values (pg_temp.u(n), pg_temp.u(club), 'IND-T464-' || n, (pg_temp.fri(k) + d) + t, gk, cap)
$$;

insert into clubs (id, name) values (pg_temp.u(1), 'Клуб А464'), (pg_temp.u(2), 'Клуб Б464');
insert into club_settings (club_id, key, value, scope) values (pg_temp.u(1), 'ind.capIndividual', '6', ''), (pg_temp.u(1), 'ind.capGoalkeepers', '7', ''),
  (pg_temp.u(2), 'ind.capIndividual', '6', ''), (pg_temp.u(2), 'ind.capGoalkeepers', '7', '');
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values
  (pg_temp.u(10), 946400, 'Админ', true, pg_temp.u(1), true), (pg_temp.u(11), 946401, 'Все направления', false, pg_temp.u(1), true),
  (pg_temp.u(12), 946402, 'Только вратарские', false, pg_temp.u(1), true), (pg_temp.u(13), 946403, 'Не включал', false, pg_temp.u(1), true),
  (pg_temp.u(14), 946404, 'Общий выключатель', false, pg_temp.u(1), false), (pg_temp.u(15), 946405, 'Ребенок записан', false, pg_temp.u(1), true),
  (pg_temp.u(16), 946406, 'Доступ отозван', false, pg_temp.u(1), true), (pg_temp.u(17), 946407, 'Бывший игрок', false, pg_temp.u(1), true),
  (pg_temp.u(18), 946408, 'Другой клуб', false, pg_temp.u(2), true);
insert into notification_prefs (user_id, direction, enabled, source)
  select pg_temp.u(x), d, true, 'self' from unnest(array[11, 14, 15, 16, 17, 18]) x cross join unnest(array['ind_sat', 'ind_sun', 'goalkeeper']) d;
insert into notification_prefs (user_id, direction, enabled, source) values (pg_temp.u(12), 'goalkeeper', true, 'self');
insert into players (id, club_id, full_name, status) values
  (pg_temp.u(21), pg_temp.u(1), 'Аня', 'active'), (pg_temp.u(22), pg_temp.u(1), 'Боря', 'active'), (pg_temp.u(23), pg_temp.u(1), 'Вера', 'active'),
  (pg_temp.u(24), pg_temp.u(1), 'Гоша', 'active'), (pg_temp.u(25), pg_temp.u(1), 'Дима', 'active'), (pg_temp.u(26), pg_temp.u(1), 'Ева', 'active'),
  (pg_temp.u(27), pg_temp.u(1), 'Жора', 'inactive'), (pg_temp.u(28), pg_temp.u(2), 'Зоя', 'active'), (pg_temp.u(29), pg_temp.u(1), 'Ира', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (pg_temp.u(21), pg_temp.u(11), 'test', now(), null), (pg_temp.u(22), pg_temp.u(11), 'test', now(), null), (pg_temp.u(29), pg_temp.u(11), 'test', now(), null),
  (pg_temp.u(23), pg_temp.u(12), 'test', now(), null), (pg_temp.u(24), pg_temp.u(13), 'test', now(), null), (pg_temp.u(24), pg_temp.u(14), 'test', now(), null),
  (pg_temp.u(25), pg_temp.u(15), 'test', now(), null), (pg_temp.u(26), pg_temp.u(16), 'test', now(), now()), (pg_temp.u(27), pg_temp.u(17), 'test', now(), null),
  (pg_temp.u(28), pg_temp.u(18), 'test', now(), null);
-- выходные 0: сб 2 места (лимит занятия 4), вс 18:00 полное, вс 19:00 индивидуальная и вратарская; пятница и понедельник рядом не входят
select pg_temp.ses(41, 0, 1, '19:00', false, 4), pg_temp.ses(42, 0, 2, '18:00', false, 1), pg_temp.ses(43, 0, 2, '19:00', false), pg_temp.ses(44, 0, 2, '19:00', true),
  pg_temp.ses(45, 0, 0, '20:00', false), pg_temp.ses(46, 0, 3, '00:00', false), pg_temp.ses(47, 0, 1, '12:00', false, null, 2);
insert into individual_bookings (session_id, player_id) values (pg_temp.u(41), pg_temp.u(25)), (pg_temp.u(41), pg_temp.u(29)), (pg_temp.u(42), pg_temp.u(27));
delete from notifications where user_id::text like '%-0464-%';

-- М1
select is(public.booking_weekend_remind(pg_temp.at('18:00')), 0, 'М1: по умолчанию выключено');
select pg_temp.login(11);
select throws_ok(format('select club_setting_write(%L, ''booking.weekend_reminder'', '''', ''on'')', pg_temp.u(1)), '42501', null, 'М1: родитель не включает');
select pg_temp.login(10);
select throws_ok(format('select club_setting_write(%L, ''booking.weekend_reminder'', '''', ''on'')', pg_temp.u(2)), '42501', null, 'М1: чужой клуб не включить');
select lives_ok(format('select club_setting_write(%L, ''booking.weekend_reminder'', '''', ''on'')', pg_temp.u(1)), 'М1: администратор включает');
select throws_ok('select public.booking_weekend_remind()', '42501', null, 'М9: администратор не вызывает функцию напрямую');
select set_config('role', 'none', true);

-- М2: время
select is(public.booking_weekend_remind(pg_temp.at('17:59')), 0, 'М2: до 18:00 рано');
select is(public.booking_weekend_remind(pg_temp.at('19:00')), 0, 'М2: в 19:00 поздно');
select is(public.booking_weekend_remind(pg_temp.at('18:00', 0, -1)) + public.booking_weekend_remind(pg_temp.at('18:00', 0, 1)), 0, 'М2: в четверг и субботу не отправляем');
select is(public.booking_weekend_remind(pg_temp.at('18:00')), 2, 'М2, М5: два получателя');
select is((select buttons from notifications where user_id = pg_temp.u(11) and kind = 'booking_weekend'), jsonb_build_array(
  jsonb_build_array(jsonb_build_object('text', 'Записаться: сб 19:00, индивидуальная', 'data', 'bs:' || pg_temp.u(41))),
  jsonb_build_array(jsonb_build_object('text', 'Записаться: вс 19:00, индивидуальная', 'data', 'bs:' || pg_temp.u(43))),
  jsonb_build_array(jsonb_build_object('text', 'Записаться: вс 19:00, вратарская', 'data', 'bs:' || pg_temp.u(44)))), 'М7: кнопка на каждое занятие');
select is((select player_ids from notifications where user_id = pg_temp.u(11) and kind = 'booking_weekend'), array[pg_temp.u(21), pg_temp.u(22)], 'М8: дети в player_ids, записанной Иры нет');
select is(pg_temp.sent(),
  '11: На выходных есть свободные места:' || E'\n• сб ' || pg_temp.dm(0, 1) || E' 19:00, индивидуальная: 2 места\n• вс ' || pg_temp.dm(0, 2) || E' 19:00, индивидуальная: 6 мест\n• вс ' || pg_temp.dm(0, 2)
  || E' 19:00, вратарская: 7 мест\nМожно записать: Аня, Боря. | 12: На выходных есть свободные места:\n• вс ' || pg_temp.dm(0, 2) || E' 19:00, вратарская: 7 мест\nМожно записать: Вера.',
  'М3, М5, М6, М7, М8: текст; полного занятия, пятницы, понедельника и другого клуба нет');
select is(public.booking_weekend_remind(pg_temp.at('18:30')), 0, 'М2: повтор в ту же пятницу не отправляет');

-- М4: пустые выходные и все занято; следующая пятница отправляется снова
select is(public.booking_weekend_remind(pg_temp.at('18:00', 1)), 0, 'М4: занятий нет, сообщения нет');
select pg_temp.ses(51, 1, 1, '19:00', false, 1);
insert into individual_bookings (session_id, player_id) values (pg_temp.u(51), pg_temp.u(27));
select is(public.booking_weekend_remind(pg_temp.at('18:00', 1)), 0, 'М4: мест нет, сообщения нет');
update individual_sessions set capacity = 2 where id = pg_temp.u(51);
select is(public.booking_weekend_remind(pg_temp.at('18:00', 1)), 2, 'М2: новая пятница, новое сообщение');
select ok(pg_temp.sent() like '11: %индивидуальная: 1 место' || E'\nМожно записать: Аня, Боря, Ира. | 15: %Дима.', 'М3, М6: «1 место»; записанные на прошлые выходные снова в списке');

-- М2: свой пояс клуба, М8: только свои дети
insert into club_settings (club_id, key, value, scope) values (pg_temp.u(2), 'booking.weekend_reminder', 'on', '');
insert into club_profile (club_id, title, time_zone) values (pg_temp.u(2), 'Клуб Б', 'Europe/Berlin') on conflict (club_id) do update set time_zone = excluded.time_zone;
select is(public.booking_weekend_remind(((pg_temp.fri() + time '18:00') at time zone 'Europe/Berlin')), 1, 'М2: 18:00 по времени второго клуба');
select ok(pg_temp.sent() ~ '^18: [^|]*12:00, индивидуальная: 6 мест\nМожно записать: Зоя\.$', 'М8: второй клуб видит только свое');

-- М9
select ok(not has_function_privilege('anon', 'public.booking_weekend_remind(timestamptz)', 'execute') and not has_function_privilege('authenticated', 'public.booking_weekend_remind(timestamptz)', 'execute')
  and not has_function_privilege('service_role', 'public.booking_weekend_remind(timestamptz)', 'execute'), 'М9: функция закрыта от всех ролей');
select * from finish();
rollback;
