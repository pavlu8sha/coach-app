-- pgTAP: срок отмены записи и цены разовых посещений в настройках клуба (0445, #1106). Условия: docs/BOOKING_SETTINGS_ACCEPTANCE.md. Данные вымышленные.
begin;
create extension if not exists pgtap;
select no_plan();

create function pg_temp.uid(n int) returns uuid language sql as $$ select ('04450000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(n), 'role', 'authenticated')::text, true);
end $$;
insert into clubs (id, name) values (pg_temp.uid(1), 'A'), (pg_temp.uid(2), 'B');
insert into users (id, telegram_id, club_id, is_admin, display_name) values
  (pg_temp.uid(11), 44501, pg_temp.uid(1), true, 'Админ А'), (pg_temp.uid(12), 44502, pg_temp.uid(2), true, 'Админ Б'),
  (pg_temp.uid(13), 44503, pg_temp.uid(1), false, 'Тренер'), (pg_temp.uid(14), 44504, pg_temp.uid(1), false, 'Родитель');
insert into groups (id, club_id, name, location) values (pg_temp.uid(20), pg_temp.uid(1), 'U7', 'Зал'), (pg_temp.uid(21), pg_temp.uid(1), 'U9', 'Зал');
insert into coach_groups (user_id, group_id) values (pg_temp.uid(13), pg_temp.uid(20));
insert into players (id, club_id, group_id, full_name, status, pay_mode, pay_mode_from) values
  (pg_temp.uid(31), pg_temp.uid(1), pg_temp.uid(21), 'Аня Первая', 'active', 'subscription', null),
  (pg_temp.uid(32), pg_temp.uid(1), pg_temp.uid(21), 'Боря Второй', 'active', 'subscription', null),
  (pg_temp.uid(33), pg_temp.uid(1), pg_temp.uid(21), 'Вера Третья', 'active', 'per_visit', '2026-11-01'),
  (pg_temp.uid(34), pg_temp.uid(1), pg_temp.uid(21), 'Глеб Четвертый', 'active', 'per_visit', '2026-11-01');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.uid(31), pg_temp.uid(14), 'test', now());
insert into sessions (id, group_id, starts_at, kind, source_key, class) values
  (pg_temp.uid(40), pg_temp.uid(20), '2026-11-15 12:00+04', 'training', 'ATT|2026-11-15', 'regular');

-- Н3: кто может менять
select ok(not has_function_privilege('anon', 'public.club_setting_history_key(text)', 'execute')
      and not has_function_privilege('authenticated', 'public.club_setting_history_key(text)', 'execute'),
  '[public.club_setting_history_key(text)] direct: снаружи не вызывается');
select ok(club_setting_history_key('booking.cancelHours') and club_setting_history_key('visit.fee') and club_setting_history_key('own_visit.fee'),
  '[public.club_setting_history_key(text)] legacy: новый ключ разрешен, прежние остались');
select ok(not club_setting_history_key('booking.other') and not club_setting_history_key(null), '[public.club_setting_history_key(text)] direct: чужой ключ не разрешен');
select pg_temp.login(11);
select lives_ok($$select club_setting_write(pg_temp.uid(1), 'booking.cancelHours', '', '24')$$, 'Н1: администратор сохраняет срок отмены');
select is((select value from club_settings where key = 'booking.cancelHours'), '24', 'Н1: срок сохранен');
select pg_temp.login(13);
select throws_ok($$select club_setting_write(pg_temp.uid(1), 'booking.cancelHours', '', '1')$$, '42501', null, 'Н3: тренер не может');
select pg_temp.login(14);
select throws_ok($$select club_setting_write(pg_temp.uid(1), 'visit.fee', '', '1')$$, '42501', null, 'Н3: родитель не может');
select throws_ok($$insert into club_settings (club_id, key, value) values (pg_temp.uid(1), 'own_visit.fee', '1')$$, '42501', null, '[public.club_settings] rls: родитель не пишет напрямую');
select pg_temp.login(12);
select throws_ok($$select club_setting_write(pg_temp.uid(1), 'booking.cancelHours', '', '1')$$, '42501', null, '[public.club_setting_history_key(text)] cross-club: администратор другого клуба не может');
select is((select count(*)::int from club_settings), 0, '[public.club_settings] rls');
reset role;
select is((select count(*)::int from audit_log where entity = 'club_settings' and entity_id = pg_temp.uid(1)), 1, 'Н3: изменение есть в истории');

-- Н4: неверные значения
select pg_temp.login(11);
select throws_ok(format('select club_setting_write(pg_temp.uid(1), %L, %L, %L)', k, '', v), '23514', null, '[public.club_settings] constraint: ' || k || ' = ' || v)
  from (values ('booking.cancelHours', '-1'), ('booking.cancelHours', '1.5'), ('booking.cancelHours', 'сутки'), ('booking.cancelHours', '169'), ('booking.cancelHours', '9999'),
               ('visit.fee', '-5'), ('visit.fee', 'NaN'), ('visit.fee', '10000001'), ('own_visit.fee', '-0.01'), ('own_visit.fee', 'много'), ('own_visit.fee', '1e3')) t(k, v);
select throws_ok($$select club_setting_write(pg_temp.uid(1), 'visit.fee', '', '-1')$$, '23514', null, '[public.club_settings] constraint');
select lives_ok(format('select club_setting_write(pg_temp.uid(1), %L, %L, %L)', k, '', v), 'Н4: подходит ' || k || ' = «' || v || '»')
  from (values ('booking.cancelHours', '0'), ('booking.cancelHours', '168'), ('booking.cancelHours', ''), ('visit.fee', '0'), ('visit.fee', '12,50'), ('visit.fee', '10000000'), ('visit.fee', ''), ('own_visit.fee', '22.5')) t(k, v);
select club_setting_write(pg_temp.uid(1), 'own_visit.fee', '', null);

-- Н5: отмена записи родителем
create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;
insert into ids select 'ind', ind_create_session((now() at time zone 'Asia/Tbilisi')::date + 3, '19:00', false, 'Тест');
select pg_temp.login(14);
select booking_signup('individual', (select id from ids), pg_temp.uid(31));
select pg_temp.login(11);
select club_setting_write(pg_temp.uid(1), 'booking.cancelHours', '', '168');
select pg_temp.login(14);
select throws_ok($$select booking_cancel('individual', (select id from ids), pg_temp.uid(31))$$, '22023', 'too late', 'Н5: осталось меньше срока, отменить нельзя');
reset role;
select is((select count(*)::int from individual_bookings where player_id = pg_temp.uid(31)), 1, 'Н5: запись осталась');
select pg_temp.login(11);
select club_setting_write(pg_temp.uid(1), 'booking.cancelHours', '', '24');
select pg_temp.login(14);
select lives_ok($$select booking_cancel('individual', (select id from ids), pg_temp.uid(31))$$, 'Н5: осталось больше срока, отмена проходит');

-- Н2, Н6: цены действуют только для новых визитов
select pg_temp.login(13);
select session_guest_add(pg_temp.uid(40), pg_temp.uid(31));
select session_guest_add(pg_temp.uid(40), pg_temp.uid(33));
select pg_temp.login(11);
select club_setting_write(pg_temp.uid(1), 'visit.fee', '', '18');
select club_setting_write(pg_temp.uid(1), 'own_visit.fee', '', '27,5');
select pg_temp.login(13);
select session_guest_add(pg_temp.uid(40), pg_temp.uid(32));
select session_guest_add(pg_temp.uid(40), pg_temp.uid(34));
reset role;
select is((select string_agg(amount::text, '/' order by player_id) from session_guests where session_id = pg_temp.uid(40)), '15.00/18.00/20.00/27.50',
  'Н2, Н6: прежние визиты 15 и 20, новые 18 и 27.50');

select * from finish();
rollback;
