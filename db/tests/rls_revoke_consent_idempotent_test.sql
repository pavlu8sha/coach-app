-- pgTAP: идемпотентность revoke_consent на новой модели согласий (#889).
-- Контракт: https://github.com/pavlu8sha/coach-app/issues/889#issuecomment-7276472110
-- Только тесты; поведение старой модели проверяют существующие rls_consent_* тесты.
begin;
create extension if not exists pgtap;
select plan(26);

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

-- Клуб 1, родители 21, 22 и 23, дети 31, 32 и 33. Новая модель согласий включена.
-- У пары 23/33 есть связь, но нет действующего data_processing.
insert into clubs (id, name) values (tx(1), 'Клуб #889');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'Группа #889');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (tx(21), 88921, 'Р21', false, tx(1)),
  (tx(22), 88922, 'Р22', false, tx(1)),
  (tx(23), 88923, 'Р23', false, tx(1));
insert into players (id, club_id, group_id, full_name) values
  (tx(31), tx(1), tx(2), 'Ребёнок 31'),
  (tx(32), tx(1), tx(2), 'Ребёнок 32'),
  (tx(33), tx(1), tx(2), 'Ребёнок 33');
insert into club_settings (club_id, key, scope, value) values (tx(1), 'consent.mode', '', 'all');
insert into consent_doc_versions (id, consent_type, version, effective_from, coach_contacts)
  values (tx(51), 'data_processing', 'syn-889-dp', now() - interval '1 day', true);
insert into consent_versions (version, active) values ('ok-v1', true);
insert into player_guardians (player_id, user_id, consent_version, consent_given_at)
  values (tx(31), tx(21), 'ok-v1', now()),
         (tx(33), tx(23), 'ok-v1', now());
select as_user(tx(21));
select lives_ok($$select accept_consent(tx(31), 'data_processing', tx(51))$$, 'подготовка: согласие принято');
reset role;

-- На момент первого отзыва: approved-запрос по паре 21/31, pending 21/32 и pending другого родителя 22/31.
-- У пары 23/33 запрос существует, хотя действующего data_processing нет.
insert into link_requests (user_id, player_id, status, consent_version) values
  (tx(21), tx(31), 'approved', 'ok-v1'),
  (tx(21), tx(32), 'pending', 'ok-v1'),
  (tx(22), tx(31), 'pending', 'ok-v1'),
  (tx(23), tx(33), 'approved', 'ok-v1');

-- 1. Первый реальный отзыв: событие, оба аудита, удаление только запросов пары 21/31.
select as_user(tx(21));
select lives_ok($$select revoke_consent(tx(31))$$, 'первый отзыв проходит');
reset role;
select is((select count(*)::int from parental_consent_events
            where parent_user_id = tx(21) and player_id = tx(31)
              and consent_type = 'data_processing' and event = 'revoked'), 1,
          'первый отзыв: одно событие revoked');
select is((select count(*)::int from audit_log
            where actor_id = tx(21) and action = 'revoke_consent' and entity_id = tx(31)), 1,
          'первый отзыв: одна запись revoke_consent');
select is((select count(*)::int from audit_log
            where actor_id = tx(21) and action = 'consent_revoked' and entity_id = tx(31)), 1,
          'первый отзыв: одна запись consent_revoked');
select is((select count(*)::int from link_requests where user_id = tx(21) and player_id = tx(31)), 0,
          'первый отзыв: запрос пары 21/31 удалён');
select is((select count(*)::int from link_requests where user_id = tx(21) and player_id = tx(32)), 1,
          'первый отзыв: запрос 21/32 не затронут');
select is((select count(*)::int from link_requests where user_id = tx(22) and player_id = tx(31)), 1,
          'первый отзыв: запрос другого родителя 22/31 не затронут');
select is((select status from parental_consents
            where parent_user_id = tx(21) and player_id = tx(31) and consent_type = 'data_processing'), 'revoked',
          'первый отзыв: data_processing revoked');
select is(parent_access_ok(tx(21), tx(31)), false, 'первый отзыв: доступ закрыт');

-- 2. Новый запрос после первого отзыва и повторный вызов: безопасный no-op.
select as_user(tx(21));
select lives_ok($$select request_link(tx(31), 'ok-v1')$$, 'после отзыва можно подать новый запрос');
reset role;
select is((select count(*)::int from link_requests where user_id = tx(21) and player_id = tx(31)), 1,
          'новый запрос 21/31 создан');
select as_user(tx(21));
select lives_ok($$select revoke_consent(tx(31))$$, 'повторный отзыв не падает');
reset role;
select is((select count(*)::int from parental_consent_events
            where parent_user_id = tx(21) and player_id = tx(31)
              and consent_type = 'data_processing' and event = 'revoked'), 1,
          'повтор: новых событий согласия нет');
select is((select count(*)::int from audit_log
            where actor_id = tx(21) and action = 'revoke_consent' and entity_id = tx(31)), 1,
          'повтор: новой записи revoke_consent нет');
select is((select count(*)::int from audit_log
            where actor_id = tx(21) and action = 'consent_revoked' and entity_id = tx(31)), 1,
          'повтор: новой записи consent_revoked нет');
select is((select count(*)::int from link_requests where user_id = tx(21) and player_id = tx(31)), 1,
          'повтор: новый запрос 21/31 сохранён');
select is((select count(*)::int from link_requests where user_id = tx(21) and player_id = tx(32)), 1,
          'повтор: запрос 21/32 не затронут');
select is((select count(*)::int from link_requests where user_id = tx(22) and player_id = tx(31)), 1,
          'повтор: запрос другого родителя 22/31 не затронут');
select is((select status from parental_consents
            where parent_user_id = tx(21) and player_id = tx(31) and consent_type = 'data_processing'), 'revoked',
          'повтор: статус остаётся revoked');
select as_user(tx(22));
select throws_ok($$select revoke_consent(tx(31))$$, null, 'link not found',
                 'чужой родитель без связи по-прежнему получает link not found');
reset role;

-- 3. Вызов без действующего data_processing: нет реального перехода granted -> revoked,
-- поэтому changed=false, нет события/аудита и запрос не удаляется. Это соответствует
-- контракту: удаляются только запросы, существовавшие на момент реального первого отзыва.
select as_user(tx(23));
select lives_ok($$select revoke_consent(tx(33))$$, 'без data_processing вызов не падает');
reset role;
select is((select count(*)::int from parental_consent_events
            where parent_user_id = tx(23) and player_id = tx(33)
              and consent_type = 'data_processing' and event = 'revoked'), 0,
          'без data_processing: событие revoked не создаётся');
select is((select count(*)::int from audit_log
            where actor_id = tx(23) and action = 'revoke_consent' and entity_id = tx(33)), 0,
          'без data_processing: audit revoke_consent не создаётся');
select is((select count(*)::int from audit_log
            where actor_id = tx(23) and action = 'consent_revoked' and entity_id = tx(33)), 0,
          'без data_processing: audit consent_revoked не создаётся');
select is((select count(*)::int from link_requests where user_id = tx(23) and player_id = tx(33)), 1,
          'без data_processing: запрос 23/33 сохранён');

select * from finish();
rollback;
