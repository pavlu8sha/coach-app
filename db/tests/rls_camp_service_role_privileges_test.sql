-- pgTAP: права service_role на camps и camp_applications (миграция 0239, Issue #602 находка 3),
-- docs/CAMP_SELF_SIGNUP_ACCEPTANCE.md, условия 87-90.
-- Права по умолчанию Supabase имитируются до миграции: service_role получает все права на обе таблицы, затем применяется 0239.
begin;
create extension if not exists pgtap;
select plan(18);

grant all on camps, camp_applications to service_role;
select ok(has_table_privilege('service_role', 'camps', 'insert') and has_table_privilege('service_role', 'camp_applications', 'update'),
  'до 0239 (как на production) у service_role есть запись в camps и camp_applications');
\i db/migrations/0239_camp_service_role_privileges.sql

-- ===== 87. service_role не пишет, читает =====
select ok(not has_table_privilege('service_role', 'camps', 'insert'), 'camps: нет insert у service_role');
select ok(not has_table_privilege('service_role', 'camps', 'update'), 'camps: нет update у service_role');
select ok(not has_table_privilege('service_role', 'camps', 'delete'), 'camps: нет delete у service_role');
select ok(not has_table_privilege('service_role', 'camps', 'truncate'), 'camps: нет truncate у service_role');
select ok(not has_table_privilege('service_role', 'camp_applications', 'insert') and not has_table_privilege('service_role', 'camp_applications', 'update'), 'camp_applications: нет insert и update у service_role');
select ok(not has_table_privilege('service_role', 'camp_applications', 'delete') and not has_table_privilege('service_role', 'camp_applications', 'truncate'), 'camp_applications: нет delete и truncate у service_role');
select ok(has_table_privilege('service_role', 'camps', 'select') and has_table_privilege('service_role', 'camp_applications', 'select'), 'select у service_role остаётся');

-- ===== 88. anon и authenticated не изменились =====
select ok(not has_table_privilege('anon', 'camps', 'insert,update,delete,truncate') and not has_table_privilege('authenticated', 'camps', 'insert,update,delete,truncate'), 'camps: anon и authenticated не пишут');
select ok(not has_table_privilege('anon', 'camp_applications', 'insert,update,delete,truncate') and not has_table_privilege('authenticated', 'camp_applications', 'insert,update,delete,truncate'), 'camp_applications: anon и authenticated не пишут');

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 6021, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000b1', 6022, 'Родитель', false);
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to public;
create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;

-- функции работают как раньше: security definer, права владельца, а не service_role
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'camp', camp_save(null, 'Зимний сбор', 'Исани', '2099-01-03', '2099-01-10', 100, null, '2098-12-20', true);
select ok((select id from ids where k = 'camp') is not null and exists (select 1 from camps where name = 'Зимний сбор'), 'администратор создаёт сбор через camp_save');
select camp_tariff_save((select id from ids where k = 'camp'), 'Футболист', 1000, true);
insert into ids select 'tariff', id from camp_tariffs where name = 'Футболист';
select as_user('00000000-0000-0000-0000-0000000000b1');
select lives_ok($$select camp_apply((select id from ids where k = 'camp'), 'Ребёнок Гость', '2015-01-01', 'Мама Гость', '555 11 22 33', (select id from ids where k = 'tariff'), null)$$, 'родитель подаёт заявку через camp_apply');
select is((select count(*)::int from camp_applications), 1, 'заявка записана функцией');
reset role;

-- прямая запись из-под service_role отклонена, чтение работает
select set_config('role', 'service_role', true);
select throws_ok($$insert into camps (club_id, name, location, starts_on, ends_on) values ('00000000-0000-0000-0000-00000000c001', 'Прямой', 'Исани', '2099-05-01', '2099-05-02')$$, '42501', null, 'прямой insert в camps от service_role отклонён');
select throws_ok($$update camp_applications set parent_name = 'Подмена'$$, '42501', null, 'прямой update camp_applications от service_role отклонён');
select lives_ok($$select count(*) from camps$$, 'чтение camps от service_role работает');
select lives_ok($$select count(*) from camp_applications$$, 'чтение camp_applications от service_role работает');
reset role;

-- ===== 89. повторный запуск безопасен =====
\i db/migrations/0239_camp_service_role_privileges.sql
select ok(not has_table_privilege('service_role', 'camps', 'insert,update,delete,truncate') and has_table_privilege('service_role', 'camps', 'select'), 'повторный запуск: права те же');

select * from finish();
rollback;
