-- pgTAP: версия согласия lawyer-2026-11-v2-ka (миграция 0399). Условия: docs/I18N_KA_ACCEPTANCE.md.
\set pf `cat db/ops/preflight.sql`
\set migration `cat db/migrations/0399_consent_lawyer_v2_ka.sql`
begin;
create extension if not exists pgtap;
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
select plan(16);
\set rollback `cat db/ops/rollback-0399-consent-lawyer-v2-ka.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  (tx(21), 939121, 'Родитель KA', false), (tx(22), 939122, 'Родитель после отката', false);
insert into groups (id, club_id, name) values (tx(11), tx(1), 'U9');
insert into players (id, club_id, group_id, full_name) values
  (tx(31), tx(1), tx(11), 'Иванов Петр'), (tx(32), tx(1), tx(11), 'Петрова Анна'), (tx(33), tx(1), tx(11), 'Сидоров Иван');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

create temp view pf as :pf;
create function pf_applied(m text) returns boolean language sql as $$ select applied from pf where migration = m $$;

-- Г1. Версия есть, открыта и разрешает контакты тренеру, как v2 и v2-en; прежние версии не тронуты
select is((select active and coach_contacts from consent_versions where version = 'lawyer-2026-11-v2-ka'), true, 'Г1: v2-ka есть, active, coach_contacts');
select is((select count(*)::int from consent_versions where version in ('lawyer-2026-11-v2', 'lawyer-2026-11-v2-en') and active and coach_contacts), 2, 'Г1: v2 и v2-en не тронуты');

select is((select active and coach_contacts from consent_versions where version = 'club-2026-12-v1-ka'), true, 'Г1: грузинская версия шаблона для других клубов есть');

-- Г2. Запрос на привязку с грузинской версией принимается, версия сохраняется в запросе
select as_user(tx(21));
select lives_ok($$select request_link(tx(31), 'lawyer-2026-11-v2-ka')$$, 'Г2: запрос с грузинской версией принят');
reset role;
select is((select consent_version from link_requests where user_id = tx(21)), 'lawyer-2026-11-v2-ka', 'Г2: в запросе видно, что родитель согласился с грузинским текстом');

-- Г3. Откат закрывает только грузинскую версию; запрос с ней остается
select is(pf_applied('0399_consent_lawyer_v2_ka'), true, 'Г3: preflight до отката: применена');
select lives_ok(:'rollback', 'Г3: скрипт отката выполняется');
select is(pf_applied('0399_consent_lawyer_v2_ka'), false, 'Г3: preflight после отката: не применена');
select is((select active from consent_versions where version = 'club-2026-12-v1-ka'), false, 'Г3: версия для других клубов тоже закрыта');
select is((select count(*)::int from link_requests where consent_version = 'lawyer-2026-11-v2-ka'), 1, 'Г3: запрос с грузинской версией остался');
select as_user(tx(22));
select throws_ok($$select request_link(tx(32), 'lawyer-2026-11-v2-ka')$$, null, 'consent required', 'Г3: после отката запрос с v2-ka отклоняется');
select lives_ok($$select request_link(tx(33), 'lawyer-2026-11-v2-en')$$, 'Г3: после отката v2-en работает');
reset role;

-- Г4. Миграция, откат, миграция: повторное применение снова открывает версию, дублей нет
update consent_versions set coach_contacts = false where version = 'lawyer-2026-11-v2-ka';
select lives_ok(:'migration', 'Г4: миграция применяется повторно без ошибок');
select is((select active and coach_contacts from consent_versions where version = 'lawyer-2026-11-v2-ka'), true, 'Г4: после повторного применения v2-ka снова active и с контактами');
select is(pf_applied('0399_consent_lawyer_v2_ka'), true, 'Г4: preflight после повторного применения: применена');
select is((select count(*)::int from consent_versions where version = 'lawyer-2026-11-v2-ka'), 1, 'Г4: дублей версии нет');

select * from finish();
rollback;
