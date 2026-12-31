-- pgTAP: все уведомления включаются переключателем в приложении (0402). Условия: docs/acceptance/notify-switches-2026-12-22.md (Н1-Н7).
begin;
create extension if not exists pgtap;
select plan(23);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
\i db/migrations/0402_notify_switches_in_app.sql

create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('n397:' || k)::uuid $$;
set local session_replication_role = replica;
insert into clubs (id, name) values (pg_temp.id('clubA'), 'Клуб А'), (pg_temp.id('clubB'), 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.id('a1'), 976001, 'Админ А', true, pg_temp.id('clubA')),
  (pg_temp.id('coach'), 976002, 'Тренер', false, pg_temp.id('clubA')),
  (pg_temp.id('parent'), 976003, 'Родитель', false, pg_temp.id('clubA'));
-- «Прод»: часть выключателей уже включена SQL-скриптами; миграция и переключатели их не трогают.
insert into club_settings (club_id, key, value, scope) values
  (pg_temp.id('clubA'), 'equipment.digest', 'on', ''),
  (pg_temp.id('clubA'), 'equipment.notify_parent', 'on', ''),
  (pg_temp.id('clubA'), 'schedule.notify', 'on', '');
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- Н1: список ключей
select is((select count(*)::int from unnest(array['camps.notify','booking.notify','schedule.notify','equipment.digest','equipment.notify_each','equipment.notify_parent']) k
            where public.club_setting_history_key(k)), 6, 'Н1: шесть ключей уведомлений разрешены club_setting_write');
select ok(public.club_setting_history_key('cash.notify') and public.club_setting_history_key('camps.notifySignup') and public.club_setting_history_key('brand.color'),
          'Н1: прежние ключи (cash.notify, camps.notifySignup, brand.color) остались');
select ok(not public.club_setting_history_key('consent.mode') and not public.club_setting_history_key('owner.require_request_id') and not public.club_setting_history_key('equipment.parent_order'),
          'Н1: служебные ключи (consent.mode, owner.require_request_id, equipment.parent_order) по-прежнему закрыты');
select is((select count(*)::int from club_settings where club_id = pg_temp.id('clubA')), 3, 'Н2: миграция не создала и не удалила значения');
select is((select string_agg(key || '=' || value, ',' order by key) from club_settings where club_id = pg_temp.id('clubA')),
          'equipment.digest=on,equipment.notify_parent=on,schedule.notify=on', 'Н2: включённое в проде осталось включённым');

-- Н3: права
select ok(not has_function_privilege('authenticated', 'public.club_setting_history_key(text)', 'execute')
      and not has_function_privilege('anon', 'public.club_setting_history_key(text)', 'execute')
      and not has_function_privilege('service_role', 'public.club_setting_history_key(text)', 'execute'), 'Н3: функция списка закрыта для клиентских ролей (привилегии Supabase по умолчанию)');

-- Н4: администратор своего клуба включает и выключает каждый ключ
select as_user(pg_temp.id('a1'));
select lives_ok(format($$select public.club_setting_write(%L, %L, '', 'on')$$, pg_temp.id('clubA'), k), 'Н4: админ включает ' || k)
  from unnest(array['camps.notify','booking.notify','equipment.notify_each']) k;
reset role;
select is((select count(*)::int from club_settings where club_id = pg_temp.id('clubA') and key in ('camps.notify','booking.notify','equipment.notify_each') and value = 'on' and scope = ''), 3, 'Н4: три значения on сохранены');
select as_user(pg_temp.id('a1'));
select lives_ok(format($$select public.club_setting_write(%L, %L, '', 'off')$$, pg_temp.id('clubA'), k), 'Н4: админ выключает ' || k)
  from unnest(array['equipment.digest','equipment.notify_parent','schedule.notify']) k;
reset role;
select is((select count(*)::int from club_settings where club_id = pg_temp.id('clubA') and key in ('equipment.digest','equipment.notify_parent','schedule.notify') and value = 'off'), 3, 'Н4: выключение сохраняется как off');

-- Н5: тренер, родитель и чужой клуб отклонены; закрытые ключи по-прежнему отклоняются
select as_user(pg_temp.id('coach'));
select throws_ok(format($$select public.club_setting_write(%L, 'booking.notify', '', 'on')$$, pg_temp.id('clubA')), '42501', null, 'Н5: тренер не меняет уведомления');
select as_user(pg_temp.id('parent'));
select throws_ok(format($$select public.club_setting_write(%L, 'equipment.digest', '', 'off')$$, pg_temp.id('clubA')), '42501', null, 'Н5: родитель не меняет уведомления');
select as_user(pg_temp.id('a1'));
select throws_ok(format($$select public.club_setting_write(%L, 'schedule.notify', '', 'on')$$, pg_temp.id('clubB')), '42501', null, 'Н5: админ не меняет чужой клуб');
select throws_ok(format($$select public.club_setting_write(%L, 'equipment.parent_order', '', 'off')$$, pg_temp.id('clubA')), '42501', null, 'Н5: equipment.parent_order остаётся под контролем владельца');
select throws_ok(format($$select public.club_setting_write(%L, 'consent.mode', '', 'all')$$, pg_temp.id('clubA')), '42501', null, 'Н5: consent.mode остаётся закрытым');
select throws_ok(format($$select public.club_setting_write(%L, 'booking.notify', 'U8', 'on')$$, pg_temp.id('clubA')), '42501', null, 'Н5: выключатель уведомлений только общий (область пустая)');
reset role;

-- Н6: клиент не пишет таблицу напрямую
select as_user(pg_temp.id('a1'));
select throws_ok($$insert into public.club_settings (club_id, key, value, scope) values (gen_random_uuid(), 'booking.notify', 'on', '')$$, null, null, 'Н6: прямая вставка клиентом не проходит');
reset role;

-- Н7: журнал изменений видит новые ключи
select ok(exists (select 1 from audit_log where entity = 'club_settings' and entity_id = pg_temp.id('clubA') and after->>'key' = 'booking.notify' and after->>'value' = 'on'), 'Н7: включение попало в журнал настроек с названием ключа');
select ok(exists (select 1 from audit_log where entity = 'club_settings' and entity_id = pg_temp.id('clubA') and before->>'key' = 'equipment.digest' and after->>'value' = 'off'), 'Н7: выключение сводки попало в журнал');

select * from finish();
rollback;
