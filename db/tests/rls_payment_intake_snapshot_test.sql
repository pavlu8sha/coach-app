-- #727 backend slice; fixtures use fake clubs, locations and payments.
begin;
create extension if not exists pgtap;
select plan(28);
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 8901, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000b1', 8902, 'Гио', false),
  ('00000000-0000-0000-0000-0000000000c2', 8903, 'Тренер', false);
-- 0363: один аккаунт = один клуб (users.club_id); пользователи фикстуры в клубе c001.
update users set club_id = '00000000-0000-0000-0000-00000000c001' where club_id is null;
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9-A', 'Исани'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-00000000c001', 'U11', 'Отрачала'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c001', 'U13', 'Квартал');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e2', 'Боря', 'active'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e3', 'Вика', 'active');
update users set club_id='00000000-0000-0000-0000-00000000c001' where id='00000000-0000-0000-0000-0000000000b1';
insert into location_admins (user_id, location) values
  ('00000000-0000-0000-0000-0000000000b1', 'Исани'),
  ('00000000-0000-0000-0000-0000000000b1', 'Отрачала');
insert into clubs (id,name) values ('00000000-0000-0000-0000-00000000c002','Клуб без филиалов');
insert into players (id,club_id,full_name,status) values ('00000000-0000-0000-0000-00000000d004','00000000-0000-0000-0000-00000000c002','Игрок без филиала','active');
-- 0363: игрока клуба без филиалов оплачивает администратор этого клуба (чужому клубу оплата закрыта).
insert into users (id, telegram_id, display_name, is_admin, club_id) values ('00000000-0000-0000-0000-0000000000a2', 8904, 'Админ клуба без филиалов', true, '00000000-0000-0000-0000-00000000c002');
create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

insert into payments (player_id,amount,paid_on,method) values
 ('00000000-0000-0000-0000-00000000d001',8,'2026-09-01','Наличные');
select as_user('00000000-0000-0000-0000-0000000000b1');
select is(payment_intake_branches('00000000-0000-0000-0000-00000000d001'),array['Исани','Отрачала'],'Два разрешенных филиала');
select throws_ok($$select payment_add_at_branch('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-00000000d001',20,'2026-10-01','Наличные',null,null)$$,'22023','choose intake branch','Несколько филиалов: явный выбор обязателен');
select throws_ok($$select payment_add_at_branch('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-00000000d001',20,'2026-10-01','Наличные',null,'Квартал')$$,'22023','invalid intake branch','Нельзя приписать к чужому филиалу');
select throws_ok($$select payment_add_at_branch('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-00000000d003',20,'2026-10-01','Наличные',null,'Исани')$$,'42501','forbidden','Выбор своего филиала не дает права принимать за чужого игрока');
select is(payment_add_at_branch('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-00000000d001',20,'2026-10-01','Наличные',null,'Отрачала')->>'duplicate','false','Первая частичная оплата принята по фактическому филиалу, не по группе');
select is(payment_add_at_branch('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-00000000d001',20,'2026-10-01','Наличные',null,'Отрачала')->>'duplicate','true','Повтор сохранил прежнюю частичную оплату');
select throws_ok($$select payment_add_at_branch('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-00000000d001',20,'2026-10-01','Наличные',null,'Исани')$$,'22023','request id reused','Повтор с другим филиалом не создает повторную запись');
reset role;
delete from location_admins where user_id='00000000-0000-0000-0000-0000000000b1' and location='Отрачала';
select as_user('00000000-0000-0000-0000-0000000000b1');
select is(payment_add_at_branch('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-00000000d001',12,'2026-10-01','Наличные',null,null)->>'duplicate','false','Единственный доступный филиал определяется сервером');
reset role;
select is((select intake_branch from payments where request_id='00000000-0000-0000-0000-000000000012'),'Исани','Записался единственный филиал');
update players set group_id='00000000-0000-0000-0000-0000000000e3' where id='00000000-0000-0000-0000-00000000d001';
select is((select intake_branch from payments where request_id='00000000-0000-0000-0000-000000000011'),'Отрачала','Перевод не трогает ранее записанный филиал');
select as_user('00000000-0000-0000-0000-0000000000a2');
select is(payment_add_at_branch('00000000-0000-0000-0000-000000000013','00000000-0000-0000-0000-00000000d004',14,'2026-10-01','Наличные',null,null)->>'duplicate','false','В клубе без филиалов оплата не блокируется');
select ok((select intake_branch is null from payments where request_id='00000000-0000-0000-0000-000000000013'),'Нет доказанного филиала: NULL');
select as_user('00000000-0000-0000-0000-0000000000a1');
insert into payments (player_id,amount,paid_on,method,cancels)
 select player_id,-amount,date '2026-10-02',method,id from payments where request_id='00000000-0000-0000-0000-000000000011';
select is((select intake_branch from payments where cancels is not null),'Отрачала','Сторно наследует исходный снимок после перевода');
select throws_ok($$update payments set intake_branch='Исани' where request_id='00000000-0000-0000-0000-000000000011'$$,'42501',null,'Права новой колонки не дают менять снимок из приложения');
reset role;
select throws_ok($$update payments set intake_branch='Исани' where request_id='00000000-0000-0000-0000-000000000011'$$,'P0001','payment history is immutable','Снимок после записи неизменяем');
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from payments where request_id='00000000-0000-0000-0000-000000000012'),0,'Табличные права локального админа не расширились после перевода');
reset role;
select ok((select intake_branch is null from payments where player_id='00000000-0000-0000-0000-00000000d001' and request_id is null and cancels is null limit 1),'Ранее записанный платеж остается без филиала');
select ok(not has_function_privilege('anon','public.payment_add_at_branch(uuid,uuid,numeric,date,text,date,text)','execute'),'Анонимный вызов запрещен');
-- Confirmed intake remains visible to the author in the old branch, even when
-- ordinary payment RLS no longer exposes the transferred player.
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((cash_report('2026-10-01','2026-10-31','Исани')->>'total')::numeric,12::numeric,'локальный отчет сохранил свою операцию после перевода');
select is((cash_report('2026-09-01','2026-09-30')->>'total')::numeric,0::numeric,'локальный отчет не показывает неизвестный исторический филиал');
select is(payment_add_at_branch('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-00000000d001',12,'2026-10-01','Наличные',null,'Исани')->>'duplicate','true','тот же ключ сверяется после перевода без расширения RLS');
select throws_ok($$select payment_add_at_branch('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-00000000d001',12,'2026-10-01','Наличные',null,'Квартал')$$,'22023','request id reused','после перевода филиал подтвержденного платежа также защищен');
select is(payment_intake_receipt('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-00000000d001',20,'2026-10-01','Наличные',null,'Отрачала'),null::uuid,'снятый доступ к филиалу не дает сверять даже свой ключ');
select as_user('00000000-0000-0000-0000-0000000000a1');
select is((cash_report('2026-09-01','2026-09-30')->>'total')::numeric,8::numeric,'глобальный отчет без фильтра сохраняет старый неизвестный платеж');
select is((cash_report('2026-09-01','2026-09-30','Квартал')->>'total')::numeric,0::numeric,'глобальный фильтр не приписывает старую оплату новой локации');
select is((cash_report('2026-10-01','2026-10-31','Отрачала')->>'total')::numeric,0::numeric,'связанные платеж и сторно сводятся в исходном филиале');
reset role;
update players set group_id=null,club_id='00000000-0000-0000-0000-00000000c002' where id='00000000-0000-0000-0000-00000000d001';
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((cash_report('2026-10-01','2026-10-31','Исани')->>'total')::numeric,0::numeric,'филиал не открывает локальному администратору запись переведенного в другой клуб игрока');
select is(payment_intake_receipt('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-00000000d001',12,'2026-10-01','Наличные',null,'Исани'),null::uuid,'после межклубного перевода сверка по локальному филиалу закрыта');
select * from finish();
rollback;
