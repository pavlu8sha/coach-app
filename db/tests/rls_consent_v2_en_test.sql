-- pgTAP: версии согласия lawyer-2026-11-v2 и lawyer-2026-11-v2-en (миграция 0285). Условия: docs/CONSENT_EN_ACCEPTANCE.md.
\set pf `cat db/ops/preflight.sql`
\set migration `cat db/migrations/0285_consent_lawyer_v2_en.sql`
begin;
create extension if not exists pgtap;
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
select plan(23);
\set rollback `cat db/ops/rollback-0285-consent-lawyer-v2-en.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  (tx(21), 928121, 'Родитель RU', false), (tx(22), 928122, 'Родитель EN', false), (tx(23), 928123, 'Родитель старый', false),
  (tx(24), 928124, 'Родитель после отката', false);
insert into groups (id, club_id, name) values (tx(11), tx(1), 'U9');
insert into players (id, club_id, group_id, full_name) values
  (tx(31), tx(1), tx(11), 'Иванов Петр'), (tx(32), tx(1), tx(11), 'Петрова Анна'), (tx(33), tx(1), tx(11), 'Сидоров Иван'),
  (tx(34), tx(1), tx(11), 'Козлов Олег');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

create temp view pf as :pf;
create function pf_applied(m text) returns boolean language sql as $$ select applied from pf where migration = m $$;

-- В1. Обе новые версии есть, открыты для запросов и разрешают контакты тренеру, как v1
select is((select count(*)::int from consent_versions where version in ('lawyer-2026-11-v2', 'lawyer-2026-11-v2-en') and active and coach_contacts), 2, 'В1: v2 и v2-en есть, active, coach_contacts');
-- В2. Прежняя версия не тронута
select is((select active and coach_contacts from consent_versions where version = 'lawyer-2026-11-v1'), true, 'В2: lawyer-2026-11-v1 по-прежнему active и с контактами');

-- В3. Запрос на привязку принимается с каждой версией, версия сохраняется в запросе
select as_user(tx(21));
select lives_ok($$select request_link(tx(31), 'lawyer-2026-11-v2')$$, 'В3: запрос с русской версией v2 принят');
select as_user(tx(22));
select lives_ok($$select request_link(tx(32), 'lawyer-2026-11-v2-en')$$, 'В3: запрос с английской версией v2-en принят');
select as_user(tx(23));
select lives_ok($$select request_link(tx(33), 'lawyer-2026-11-v1')$$, 'В3: старое приложение (v1) по-прежнему работает');
select throws_ok($$select request_link(tx(34), 'lawyer-2026-11-v3')$$, null, 'consent required', 'В3: неизвестная версия отклоняется');
reset role;
select is((select consent_version from link_requests where user_id = tx(22)), 'lawyer-2026-11-v2-en', 'В3: в запросе видно, что родитель согласился с английским текстом');

-- В4. Уже данные согласия не сбрасываются: связь с v1 остается действующей, тренер видит контакт родителя
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (tx(34), tx(24), 'lawyer-2026-11-v1', now() - interval '10 days');
select is((select count(*)::int from player_guardians where consent_version = 'lawyer-2026-11-v1' and consent_revoked_at is null), 1, 'В4: связь с v1 не тронута миграцией');
select is((select count(*)::int from consent_versions cv join player_guardians pg on pg.consent_version = cv.version where cv.coach_contacts and pg.user_id = tx(24)), 1, 'В4: связь с v1 по-прежнему разрешает контакты тренеру');

-- В5. Откат закрывает только новые версии; строки и ссылки на них остаются
select is(pf_applied('0285_consent_lawyer_v2_en'), true, 'В5: preflight до отката: применена');
select lives_ok(:'rollback', 'В5: скрипт отката выполняется');
select is(pf_applied('0285_consent_lawyer_v2_en'), false, 'В5: preflight после отката: не применена');
select is((select count(*)::int from consent_versions where version in ('lawyer-2026-11-v2', 'lawyer-2026-11-v2-en') and not active), 2, 'В5: после отката v2 и v2-en закрыты');
select is((select count(*)::int from link_requests where consent_version like 'lawyer-2026-11-v2%'), 2, 'В5: запросы с новыми версиями остались');
select as_user(tx(24));
select throws_ok($$select request_link(tx(31), 'lawyer-2026-11-v2')$$, null, 'consent required', 'В5: после отката запрос с v2 отклоняется');
select lives_ok($$select request_link(tx(33), 'lawyer-2026-11-v1')$$, 'В5: после отката v1 работает');
reset role;

-- В6. Миграция, откат, миграция: повторное применение снова открывает версии и контакты тренеру
update consent_versions set coach_contacts = false where version = 'lawyer-2026-11-v2-en';
select lives_ok(:'migration', 'В6: миграция применяется повторно без ошибок');
select is((select count(*)::int from consent_versions where version in ('lawyer-2026-11-v2', 'lawyer-2026-11-v2-en') and active and coach_contacts), 2, 'В6: после повторного применения v2 и v2-en снова active и с контактами');
select is(pf_applied('0285_consent_lawyer_v2_en'), true, 'В6: preflight после повторного применения: применена');
-- 0399 добавляет lawyer-2026-11-v2-ka: ее проверяет rls_consent_v2_ka_test.sql.
select is((select count(*)::int from consent_versions where version in ('lawyer-2026-11-v2', 'lawyer-2026-11-v2-en')), 2, 'В6: дублей версий нет');
select is((select active and coach_contacts from consent_versions where version = 'lawyer-2026-11-v1'), true, 'В6: v1 не тронута');
select as_user(tx(24));
select lives_ok($$select request_link(tx(31), 'lawyer-2026-11-v2')$$, 'В6: запрос с v2 снова принимается');
reset role;
select lives_ok(:'migration', 'В6: третье применение подряд тоже без ошибок');

select * from finish();
rollback;
