-- pgTAP: серверный контракт привязки родителя (#761, остаток после PR #880).
-- Условия приёмки: docs/acceptance/link-server-contract-761-2026-11-28.md. Только тесты: функции, миграции и клиент не меняются.
-- В конце моделируем типовые ACL Supabase только для проверяемых объектов и повторно применяем 0180.
begin;
create extension if not exists pgtap;
select plan(98);

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
-- режим ставит владелец базы: вызывать после reset role
create function set_mode(m text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{}', true);
  delete from club_settings where club_id = tx(1) and key = 'consent.mode';
  if m is not null then insert into club_settings (club_id, key, scope, value) values (tx(1), 'consent.mode', '', m); end if;
end $$;
-- id запроса пары родитель-ребёнок (читает владелец базы)
create function req_id(u uuid, p uuid) returns uuid language sql as $$ select id from link_requests where user_id = u and player_id = p $$;

-- прямая запись в link_requests от имени вызывающего (security invoker): число затронутых строк
create function try_update_requests(u uuid) returns int language plpgsql as $$
declare n int; begin update link_requests set status = 'approved' where user_id = u; get diagnostics n = row_count; return n; end $$;
create function try_delete_requests(u uuid) returns int language plpgsql as $$
declare n int; begin delete from link_requests where user_id = u; get diagnostics n = row_count; return n; end $$;

grant execute on function tx(int), as_user(uuid), req_id(uuid,uuid), try_update_requests(uuid), try_delete_requests(uuid) to authenticated;

-- Клуб 1, группа 2, админ 10, родители 21-27, дети 31-37, версия согласия 51 (новая модель).
insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'Группа');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (tx(10), 7610, 'Админ', true, tx(1)),
  (tx(21), 7621, 'Р21', false, tx(1)), (tx(22), 7622, 'Р22', false, tx(1)), (tx(23), 7623, 'Р23', false, tx(1)),
  (tx(24), 7624, 'Р24', false, tx(1)), (tx(25), 7625, 'Р25', false, tx(1)), (tx(26), 7626, 'Р26', false, tx(1)),
  (tx(27), 7627, 'Р27', false, tx(1));
insert into players (id, club_id, group_id, full_name) values
  (tx(31), tx(1), tx(2), 'Синтетик Альфа'), (tx(32), tx(1), tx(2), 'Синтетик Бета'), (tx(33), tx(1), tx(2), 'Синтетик Гамма'),
  (tx(34), tx(1), tx(2), 'Синтетик Дельта'), (tx(35), tx(1), tx(2), 'Синтетик Эпсилон'), (tx(36), tx(1), tx(2), 'Синтетик Зета');
insert into players (id, club_id, group_id, full_name, status)
  values (tx(37), tx(1), tx(2), 'Синтетик Эта', 'inactive');
insert into consent_versions (version, active) values ('ok-v1', true), ('old-v0', false);
insert into consent_doc_versions (id, consent_type, version, effective_from, coach_contacts) values
  (tx(51), 'data_processing', 'syn-dp-1', now() - interval '10 days', true);

-- ===== Режим off (consent.mode не задан) =====
select set_mode(null);

-- 1-2. request_link: неактивная, пустая, null и неизвестная версии
select as_user(tx(21));
select throws_ok($$select request_link(tx(31), 'old-v0')$$, null, 'consent required', 'Усл.1: неактивная версия согласия не принимается');
select throws_ok($$select request_link(tx(31), '')$$, null, 'consent required', 'Усл.2: пустая версия не принимается');
select throws_ok($$select request_link(tx(31), null)$$, null, 'consent required', 'Усл.2: null вместо версии не принимается');
select throws_ok($$select request_link(tx(31), 'нет-такой')$$, null, 'consent required', 'Усл.2: неизвестная версия не принимается');
reset role;
select is((select count(*)::int from link_requests where user_id = tx(21)), 0, 'Усл.1-2: после отказов строк в link_requests нет');
select as_user(tx(21));
select lives_ok($$select request_link(tx(31), 'ok-v1')$$, 'Усл.1: активная версия принимается (контроль)');
reset role;
select is((select consent_version from link_requests where user_id = tx(21) and player_id = tx(31)), 'ok-v1', 'Усл.1: в запросе сохранена версия согласия');

-- 15. Те же родитель и согласие проходят при активном ребёнке; отдельный бюджет операций.
select count(*) as before_inactive_notifications from notifications \gset
select as_user(tx(27));
select throws_ok($$select request_link(tx(37), 'ok-v1')$$, 'P0001', 'player not found', 'Усл.15: неактивный ребёнок недоступен');
reset role;
select is(req_id(tx(27), tx(37)), null::uuid, 'Усл.15: запрос не создан');
select is((select count(*) from link_notify_log where user_id = tx(27) and player_id = tx(37)), 0::bigint, 'Усл.15: запись дедупликации не создана');
select is((select count(*) from notifications), :'before_inactive_notifications'::bigint, 'Усл.15: очередь уведомлений не меняется');
update players set status = 'active' where id = tx(37);
select as_user(tx(27));
select lives_ok($$select request_link(tx(37), 'ok-v1')$$, 'Усл.15: после активации запрос проходит (контроль)');
reset role;
select is((select status from link_requests where id = req_id(tx(27), tx(37))), 'pending', 'Усл.15: теперь запрос pending');
-- 3. retry_link: версия согласия деактивирована после отказа администратора
select as_user(tx(10)); select decide_link(req_id(tx(21), tx(31)), false);
select as_user(tx(21));
select throws_ok($$select cancel_link(req_id(tx(21), tx(31)))$$, null, 'request not found or already decided', 'Усл.7: отклонённый запрос не отменяется');
reset role;
select is((select status from link_requests where id = req_id(tx(21), tx(31))), 'rejected', 'Усл.7: отклонённый запрос остаётся в истории');
update consent_versions set active = false where version = 'ok-v1';
create temp table snap (k text primary key, n bigint, ts timestamptz);
insert into snap select 'decided', 0, decided_at from link_requests where id = req_id(tx(21), tx(31));
insert into snap select 'notif', count(*), null from notifications;
insert into snap select 'notify_log', count(*), null from link_notify_log;
select as_user(tx(21));
select throws_ok($$select retry_link(req_id(tx(21), tx(31)))$$, null, 'consent required', 'Усл.3: retry_link при неактивной версии (свежий отказ): consent required, а не retry too soon');
reset role;
select is((select status from link_requests where id = req_id(tx(21), tx(31))), 'rejected', 'Усл.3: статус остаётся rejected');
select is((select decided_at from link_requests where id = req_id(tx(21), tx(31))), (select ts from snap where k = 'decided'), 'Усл.3: decided_at не меняется');
select is((select count(*) from notifications), (select n from snap where k = 'notif'), 'Усл.3: уведомления не добавлены');
select is((select count(*) from link_notify_log), (select n from snap where k = 'notify_log'), 'Усл.3: журнал уведомлений о запросах не изменён');

-- 4. после повторной активации версии и суток после отказа
update link_requests set decided_at = now() - interval '2 days' where id = req_id(tx(21), tx(31));
-- Захватываем ID и снимок владельцем базы: RLS другого родителя не может подменить UUID на NULL.
select coalesce(req_id(tx(21), tx(31))::text, '') as target_request \gset
select ok(nullif(:'target_request', '') is not null, 'Усл.8: реальный ID синтетического запроса');
insert into snap select 'aged_decided', 0, decided_at from link_requests where id = nullif(:'target_request', '')::uuid;
select as_user(tx(21));
select throws_ok(format('select retry_link(%L::uuid)', :'target_request'), 'P0001', 'consent required',
  'Усл.3: retry с неактивной версией отклонён даже после суток');
reset role;
select is((select status from link_requests where id = nullif(:'target_request', '')::uuid), 'rejected', 'Усл.3: после суток статус не меняется');
select is((select decided_at from link_requests where id = nullif(:'target_request', '')::uuid),
  (select ts from snap where k = 'aged_decided'), 'Усл.3: после суток решение не меняется');
select is((select count(*) from notifications), (select n from snap where k = 'notif'), 'Усл.3: после суток уведомления не добавлены');
select is((select count(*) from link_notify_log), (select n from snap where k = 'notify_log'), 'Усл.3: после суток журнал не меняется');

update consent_versions set active = true where version = 'ok-v1';
select as_user(tx(22));
select throws_ok(format('select retry_link(%L::uuid)', :'target_request'), 'P0001', 'request not found or not rejected',
  'Усл.8: чужой отклонённый запрос нельзя повторить при действующем согласии и после суток');
reset role;
select is((select status from link_requests where id = nullif(:'target_request', '')::uuid), 'rejected', 'Усл.8: чужой отказ остался');
select is((select decided_at from link_requests where id = nullif(:'target_request', '')::uuid),
  (select ts from snap where k = 'aged_decided'), 'Усл.8: дата чужого решения осталась');
select is((select decided_by from link_requests where id = nullif(:'target_request', '')::uuid),
  tx(10), 'Усл.8: автор чужого решения не меняется');
select as_user(tx(21));
select lives_ok($$select retry_link(req_id(tx(21), tx(31)))$$, 'Усл.4: retry_link при активной версии и через сутки проходит');
reset role;
select is((select status from link_requests where id = req_id(tx(21), tx(31))), 'pending', 'Усл.4: запрос снова pending');
select is((select decided_at is null and decided_by is null from link_requests where id = req_id(tx(21), tx(31))), true, 'Усл.4: decided_at и decided_by очищены');

-- 8. чужой запрос и анонимный вызов
select as_user(tx(22));
select throws_ok(format('select cancel_link(%L::uuid)', :'target_request'), 'P0001', 'request not found or already decided', 'Усл.8: чужой запрос отменить нельзя');
reset role;
select is((select status from link_requests where id = req_id(tx(21), tx(31))), 'pending', 'Усл.8: чужой запрос остался на месте');
select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{}', true);
select throws_ok($$select cancel_link(tx(99))$$, '42501', 'not authenticated', 'Усл.8: cancel_link без входа: not authenticated');
select throws_ok($$select retry_link(tx(99))$$, '42501', 'not authenticated', 'Усл.8: retry_link без входа: not authenticated');
select throws_ok($$select request_link(tx(31), 'ok-v1')$$, '42501', 'not authenticated', 'Усл.8: request_link без входа: not authenticated');
select throws_ok($$select revoke_consent(tx(31))$$, '42501', 'not authenticated', 'Усл.12: revoke_consent без входа: not authenticated');
reset role;

-- 6 и 9. Старая модель: связь, отзыв, новый запрос, отмена. Родитель 23, ребёнок 33.
select as_user(tx(23)); select request_link(tx(33), 'ok-v1');
select as_user(tx(10)); select decide_link(req_id(tx(23), tx(33)), true);
reset role;
select is((select consent_revoked_at is null from player_guardians where user_id = tx(23) and player_id = tx(33)), true, 'Усл.9: после подтверждения связь без отзыва');
select is(parent_access_ok(tx(23), tx(33)), true, 'Усл.9: доступ родителя открыт');
select as_user(tx(22)); select request_link(tx(33), 'ok-v1');
reset role;
select coalesce(req_id(tx(22), tx(33))::text, '') as other_legacy_request \gset
select as_user(tx(23));
select throws_ok($$select revoke_consent(tx(34))$$, null, 'link not found', 'Усл.12: отзыв без связи (чужой ребёнок): link not found');
select lives_ok($$select revoke_consent(tx(33))$$, 'Усл.9: revoke_consent (старая модель) проходит');
reset role;
select is((select consent_revoked_at is not null from player_guardians where user_id = tx(23) and player_id = tx(33)), true, 'Усл.9: у связи заполнен consent_revoked_at, строка осталась');
select is((select count(*)::int from link_requests where user_id = tx(23) and player_id = tx(33)), 0, 'Усл.9: запросы по паре удалены');
select is((select status from link_requests where id = nullif(:'other_legacy_request', '')::uuid), 'pending', 'Усл.9: чужой запрос на того же ребёнка сохранился');
select is((select count(*)::int from audit_log where actor_id = tx(23) and action = 'revoke_consent'), 1, 'Усл.9: в аудите одна запись revoke_consent');
select is(parent_access_ok(tx(23), tx(33)), false, 'Усл.9: доступ родителя закрыт');
select as_user(tx(23));
select throws_ok($$select revoke_consent(tx(33))$$, null, 'link not found', 'Усл.9: повторный отзыв (старая модель): link not found');
reset role;
select is((select count(*)::int from audit_log where actor_id = tx(23) and action = 'revoke_consent'), 1, 'Усл.9: повторный отзыв аудит не дополняет');

insert into snap select 'revoked_at', 0, consent_revoked_at from player_guardians where user_id = tx(23) and player_id = tx(33);
insert into snap select 'events23', count(*), null from parental_consent_events where parent_user_id = tx(23);
select as_user(tx(23));
select lives_ok($$select request_link(tx(33), 'ok-v1')$$, 'Усл.13: после отзыва (старая модель) можно подать запрос заново');
reset role;
select is((select status from link_requests where user_id = tx(23) and player_id = tx(33)), 'pending', 'Усл.13: новый запрос pending');
select as_user(tx(23));
select lives_ok($$select cancel_link(req_id(tx(23), tx(33)))$$, 'Усл.6: родитель отменяет новый запрос по тому же ребёнку');
reset role;
select is((select count(*)::int from link_requests where user_id = tx(23) and player_id = tx(33)), 0, 'Усл.6: запрос удалён');
select is((select consent_revoked_at from player_guardians where user_id = tx(23) and player_id = tx(33)), (select ts from snap where k = 'revoked_at'), 'Усл.6: связь осталась, consent_revoked_at не изменён (не очищен)');
select is((select count(*) from parental_consent_events where parent_user_id = tx(23)), (select n from snap where k = 'events23'), 'Усл.6: событий согласия не добавлено');
select is((select count(*)::int from audit_log where actor_id = tx(23) and action = 'revoke_consent'), 1, 'Усл.6: аудит не изменён');

-- ===== Режим all (новая модель) =====
select set_mode('all');

-- 5, 7. Родитель 24: связь с ребёнком 34 (принято data_processing), ожидающий запрос на ребёнка 35
select as_user(tx(24)); select request_link(tx(34), 'ok-v1');
select as_user(tx(10)); select decide_link(req_id(tx(24), tx(34)), true);
select as_user(tx(24)); select accept_consent(tx(34), 'data_processing', tx(51));
select request_link(tx(35), 'ok-v1');
select as_user(tx(10)); select decide_link(req_id(tx(24), tx(35)), true);
select as_user(tx(24)); select accept_consent(tx(35), 'data_processing', tx(51));
reset role;
-- Защитная фикстура: существующее действующее согласие и ожидающий запрос по одной паре.
-- Синтетическое состояние, не новый разрешённый пользовательский переход.
update link_requests set status = 'pending', decided_at = null, decided_by = null where id = req_id(tx(24), tx(35));
select is(parent_access_ok(tx(24), tx(35)), true, 'Усл.5: до отмены согласие Б действительно');
select is((select status from parental_consents where parent_user_id = tx(24) and player_id = tx(34) and consent_type = 'data_processing'), 'granted', 'Усл.5: согласие по ребёнку 34 принято');
insert into snap select 'events24', count(*), null from parental_consent_events where parent_user_id = tx(24);
insert into snap select 'audit24', count(*), null from audit_log where actor_id = tx(24);
select as_user(tx(24));
select throws_ok($$select cancel_link(req_id(tx(24), tx(34)))$$, null, 'request not found or already decided', 'Усл.7: подтверждённый запрос не отменяется');
select lives_ok($$select cancel_link(req_id(tx(24), tx(35)))$$, 'Усл.5: родитель отменяет ожидающий запрос на другого ребёнка');
reset role;
select is((select count(*)::int from link_requests where user_id = tx(24) and player_id = tx(35)), 0, 'Усл.5: отменённый запрос удалён');
select is((select count(*)::int from link_requests where user_id = tx(24) and player_id = tx(34) and status = 'approved'), 1, 'Усл.7: подтверждённый запрос остался');
select is((select consent_revoked_at is null from player_guardians where user_id = tx(24) and player_id = tx(34)), true, 'Усл.5: связь с ребёнком 34 на месте, consent_revoked_at пуст');
select is((select status from parental_consents where parent_user_id = tx(24) and player_id = tx(34) and consent_type = 'data_processing'), 'granted', 'Усл.5: data_processing остаётся granted');
select is((select count(*) from parental_consent_events where parent_user_id = tx(24)), (select n from snap where k = 'events24'), 'Усл.5: событий согласия не добавлено');
select is((select count(*) from audit_log where actor_id = tx(24)), (select n from snap where k = 'audit24'), 'Усл.5: записей аудита не добавлено');
select is(parent_access_ok(tx(24), tx(34)), true, 'Усл.5: доступ к ребёнку 34 остаётся открытым');
select is((select status from parental_consents where parent_user_id = tx(24) and player_id = tx(35) and consent_type = 'data_processing'),
  'granted', 'Усл.5: согласие по отменённому запросу Б остаётся granted');
select is(parent_access_ok(tx(24), tx(35)), true, 'Усл.5: доступ по существующей связи Б не затронут');

-- 10-11, 13. Родитель 25: связь с ребёнком 36, принятое согласие, отзыв, повторный отзыв
select as_user(tx(25)); select request_link(tx(36), 'ok-v1');
select as_user(tx(10)); select decide_link(req_id(tx(25), tx(36)), true);
select as_user(tx(25)); select accept_consent(tx(36), 'data_processing', tx(51));
reset role;
select is(parent_access_ok(tx(25), tx(36)), true, 'Усл.10: до отзыва доступ открыт');
select as_user(tx(26)); select request_link(tx(36), 'ok-v1');
reset role;
select coalesce(req_id(tx(26), tx(36))::text, '') as other_modern_request \gset
select as_user(tx(25));
select throws_ok($$select revoke_consent(tx(31))$$, null, 'link not found', 'Усл.12: новая модель, отзыв без связи: link not found');
select lives_ok($$select revoke_consent(tx(36))$$, 'Усл.10: revoke_consent (новая модель) проходит');
reset role;
select is((select consent_revoked_at is null from player_guardians where user_id = tx(25) and player_id = tx(36)), true, 'Усл.10: старое поле consent_revoked_at не пишется');
select is((select pc.status || '/' || e.source from parental_consents pc join parental_consent_events e on e.id = pc.last_event_id
            where pc.parent_user_id = tx(25) and pc.player_id = tx(36) and pc.consent_type = 'data_processing'), 'revoked/app', 'Усл.10: data_processing revoked, источник app');
select is((select count(*)::int from player_guardians where user_id = tx(25) and player_id = tx(36)), 1, 'Усл.10: связь осталась');
select is((select count(*)::int from link_requests where user_id = tx(25) and player_id = tx(36)), 0, 'Усл.10: запросы по паре удалены');
select is((select status from link_requests where id = nullif(:'other_modern_request', '')::uuid), 'pending', 'Усл.10: чужой запрос на того же ребёнка сохранился');
select is((select count(*)::int from audit_log where actor_id = tx(25) and action = 'revoke_consent'), 1, 'Усл.10: в аудите запись revoke_consent');
select is(parent_access_ok(tx(25), tx(36)), false, 'Усл.10: доступ родителя закрыт');
insert into snap select 'events25', count(*), null from parental_consent_events where parent_user_id = tx(25);
select as_user(tx(25));
select lives_ok($$select revoke_consent(tx(36))$$, 'Усл.11: повторный revoke_consent (новая модель) ошибки не даёт');
reset role;
select is((select count(*) from parental_consent_events where parent_user_id = tx(25)), (select n from snap where k = 'events25'), 'Усл.11: новых событий согласия нет');
select is((select status from parental_consents where parent_user_id = tx(25) and player_id = tx(36) and consent_type = 'data_processing'), 'revoked', 'Усл.11: статус остаётся revoked');
select is((select count(*)::int from audit_log where actor_id = tx(25) and action = 'revoke_consent'), 1, 'Усл.11: повтор не добавляет запись в аудит (#889)');
select as_user(tx(25));
select lives_ok($$select request_link(tx(36), 'ok-v1')$$, 'Усл.13: после отзыва (новая модель) можно подать запрос заново');
reset role;
select is((select status from link_requests where user_id = tx(25) and player_id = tx(36)), 'pending', 'Усл.13: новый запрос pending');

select coalesce(req_id(tx(25), tx(36))::text, '') as after_revoke_request \gset
select as_user(tx(25));
select lives_ok($$select revoke_consent(tx(36))$$, 'Усл.11: повтор после нового запроса — no-op');
reset role;
select is((select status from link_requests where id = nullif(:'after_revoke_request', '')::uuid), 'pending', 'Усл.11: новый запрос того же родителя сохранён');
select is((select status from link_requests where id = nullif(:'other_modern_request', '')::uuid), 'pending', 'Усл.11: чужой запрос тоже сохранён');

-- 12. Родитель без связи в режиме all
select as_user(tx(26));
select throws_ok($$select revoke_consent(tx(36))$$, null, 'link not found', 'Усл.12: чужой ребёнок (новая модель): link not found');
reset role;

-- ===== 14. Права на базе с привилегиями Supabase по умолчанию =====
-- Выдаём ролям то, что Supabase даёт при создании объектов, и применяем миграцию 0180 (она снимает лишнее у anon).
grant execute on function request_link(uuid,text), retry_link(uuid), cancel_link(uuid), revoke_consent(uuid)
  to anon, authenticated, service_role;
grant select, insert, update, delete on table link_requests to anon, authenticated, service_role;
select is((select count(*) from unnest(array[
  'request_link(uuid,text)', 'retry_link(uuid)', 'cancel_link(uuid)', 'revoke_consent(uuid)'
]) s where has_function_privilege('anon', s, 'execute')), 4::bigint, 'Усл.14: исходный fixture ACL даёт anon EXECUTE на четыре RPC');
\i db/migrations/0180_function_acl.sql
select is(
  (select coalesce(string_agg(s, ', ' order by s), '') from unnest(array[
    'request_link(uuid,text)', 'retry_link(uuid)', 'cancel_link(uuid)', 'revoke_consent(uuid)'
  ]) s where not has_function_privilege('authenticated', s, 'execute')),
  '', 'Усл.14: вошедшему доступны request_link, retry_link, cancel_link, revoke_consent');
select is(
  (select coalesce(string_agg(s, ', ' order by s), '') from unnest(array[
    'request_link(uuid,text)', 'retry_link(uuid)', 'cancel_link(uuid)', 'revoke_consent(uuid)'
  ]) s where has_function_privilege('anon', s, 'execute')),
  '', 'Усл.14: гостю (anon) эти функции недоступны');
select as_user(tx(21));
select throws_ok($$insert into link_requests (user_id, player_id, status) values (tx(21), tx(32), 'approved')$$, '42501', null, 'Усл.14: прямой INSERT в link_requests отклонён даже при полных правах таблицы');
select is(try_update_requests(tx(21)), 0, 'Усл.14: прямой UPDATE link_requests не меняет строки (нет политики записи)');
select is(try_delete_requests(tx(21)), 0, 'Усл.14: прямой DELETE link_requests не удаляет строки');
select ok((select count(*) from link_requests) >= 1, 'Усл.14: чтение своих запросов работает');
reset role;
select is((select status from link_requests where id = req_id(tx(21), tx(31))), 'pending', 'Усл.14: запрос родителя 21 после попыток записи не изменён');

select * from finish();
rollback;
