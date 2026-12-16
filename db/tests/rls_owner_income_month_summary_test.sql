-- #1153: месячная сводка отличает месяц абонемента от даты движения денег.
begin;
create extension if not exists pgtap;
select plan(10);
set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-0000312a0c01', 'Клуб А'), ('00000000-0000-0000-0000-0000312a0c02', 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000312a0a01', 929841, 'Админ', true, '00000000-0000-0000-0000-0000312a0c01'),
  ('00000000-0000-0000-0000-0000312a0a03', 929843, 'Тренер', false, '00000000-0000-0000-0000-0000312a0c01'),
  ('00000000-0000-0000-0000-0000312a0a04', 929844, 'Родитель', false, '00000000-0000-0000-0000-0000312a0c01'),
  ('00000000-0000-0000-0000-0000312a0a05', 929845, 'Гость', false, null),
  ('00000000-0000-0000-0000-0000312a0a06', 929846, 'Владелец А', false, '00000000-0000-0000-0000-0000312a0c01'),
  ('00000000-0000-0000-0000-0000312a0a07', 929847, 'Владелец Б', false, '00000000-0000-0000-0000-0000312a0c02'),
  ('00000000-0000-0000-0000-0000312a0a08', 929848, 'Бывший владелец', false, '00000000-0000-0000-0000-0000312a0c01'),
  ('00000000-0000-0000-0000-0000312a0a09', 929849, 'Супер-админ', false, null);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-0000312a0b01', '00000000-0000-0000-0000-0000312a0a06', 'owner', '00000000-0000-0000-0000-0000312a0c01', 'тест'),
  ('00000000-0000-0000-0000-0000312a0b02', '00000000-0000-0000-0000-0000312a0a07', 'owner', '00000000-0000-0000-0000-0000312a0c02', 'тест'),
  ('00000000-0000-0000-0000-0000312a0b03', '00000000-0000-0000-0000-0000312a0a08', 'owner', '00000000-0000-0000-0000-0000312a0c01', 'тест'),
  ('00000000-0000-0000-0000-0000312a0b04', '00000000-0000-0000-0000-0000312a0a09', 'super_admin', null, 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = '00000000-0000-0000-0000-0000312a0b03';
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-0000312a0d01', '00000000-0000-0000-0000-0000312a0c01', 'Игрок 1', 'active'),
  ('00000000-0000-0000-0000-0000312a0d02', '00000000-0000-0000-0000-0000312a0c01', 'Игрок 2', 'active'),
  ('00000000-0000-0000-0000-0000312a0d03', '00000000-0000-0000-0000-0000312a0c01', 'Игрок 3', 'active'),
  ('00000000-0000-0000-0000-0000312a0d04', '00000000-0000-0000-0000-0000312a0c01', 'Игрок 4', 'active'),
  ('00000000-0000-0000-0000-0000312a0d05', '00000000-0000-0000-0000-0000312a0c01', 'Игрок 5 без абонемента', 'active'),
  ('00000000-0000-0000-0000-0000312a0d06', '00000000-0000-0000-0000-0000312a0c02', 'Игрок Б', 'active');
insert into payments (id, player_id, amount, paid_on, for_month, method, recorded_at) values
  ('00000000-0000-0000-0000-0000312a2001','00000000-0000-0000-0000-0000312a0d01', 70,'2026-11-25','2026-12-01','Наличные',null),
  ('00000000-0000-0000-0000-0000312a2002','00000000-0000-0000-0000-0000312a0d01', 30,'2026-12-07','2026-12-01','Наличные',now()),
  ('00000000-0000-0000-0000-0000312a2003','00000000-0000-0000-0000-0000312a0d01', 10,'2027-01-07','2026-12-01','Перевод',now()),
  ('00000000-0000-0000-0000-0000312a2004','00000000-0000-0000-0000-0000312a0d01', 90,'2026-12-24','2027-01-01','Перевод',null),
  ('00000000-0000-0000-0000-0000312a2005','00000000-0000-0000-0000-0000312a0d01', 50,'2026-12-07',null,'Наличные',now()),
  ('00000000-0000-0000-0000-0000312a2006','00000000-0000-0000-0000-0000312a0d06',999,'2026-12-07','2026-12-01','Наличные',now());
insert into payments (id,player_id,amount,paid_on,for_month,method,cancels) values
  ('00000000-0000-0000-0000-0000312a2007','00000000-0000-0000-0000-0000312a0d01',-30,'2027-01-08','2026-12-01','Наличные','00000000-0000-0000-0000-0000312a2002');
insert into camps (id,club_id,name,starts_on,ends_on) values
  ('00000000-0000-0000-0000-0000312a3001','00000000-0000-0000-0000-0000312a0c01','Сбор','2027-01-05','2027-01-08');
insert into camp_participants (id,camp_id,player_id,amount) values
  ('00000000-0000-0000-0000-0000312a4001','00000000-0000-0000-0000-0000312a3001','00000000-0000-0000-0000-0000312a0d01',100);
insert into camp_payments (camp_id,participant_id,player_id,amount,paid_on,kind,method) values
  ('00000000-0000-0000-0000-0000312a3001','00000000-0000-0000-0000-0000312a4001','00000000-0000-0000-0000-0000312a0d01',20,'2026-12-03','payment','Наличные');
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

select as_user('00000000-0000-0000-0000-0000312a0a06');
create temporary table month_values on commit drop as select public.owner_income_month_summary('2026-12-01') j;
select is((select array[(e->>'receipts_sum')::numeric,(e->>'reversals_sum')::numeric,(e->>'total_sum')::numeric]
  from month_values, jsonb_array_elements(j->'sources') e where e->>'source'='subscription'),
  array[160,-30,130]::numeric[], 'Декабрь: предоплата, частичные, поздняя оплата и позднее сторно, без январского платежа');
select is((select (e->>'receipts_count')::integer from month_values, jsonb_array_elements(j->'sources') e where e->>'source'='subscription'),4,'Абонементы: фактические операции, не начисления');
select is((select (e->>'total_sum')::numeric from month_values, jsonb_array_elements(j->'sources') e where e->>'source'='camp'),20::numeric,'Сборы: дата оплаты, хотя сам сбор в январе');
select is((select (e->>'total_sum')::numeric from jsonb_array_elements(public.owner_income_month_summary('2027-01-01')->'sources') e where e->>'source'='subscription'),90::numeric,'Январь: предоплаченный январский абонемент; без декабрьской доплаты и сторно');
select is((select (e->>'total_sum')::numeric from jsonb_array_elements(public.owner_income_summary('2026-12-01','2026-12-31')->'sources') e where e->>'source'='subscription'),170::numeric,'Произвольный период не меняется: дата платежа');
select is((select (public.owner_income_list('2026-12-01','2026-12-31',null,50,0)->>'total_count')::int),4,'Журнал не меняется: три платежа абонементов и одна оплата сбора');
select throws_ok($$select public.owner_income_month_summary('2026-12-02')$$,'22023','bad period','Только первое число месяца');
select as_user('00000000-0000-0000-0000-0000312a0a07');
select is((select (e->>'total_sum')::numeric from jsonb_array_elements(public.owner_income_month_summary('2026-12-01')->'sources') e where e->>'source'='subscription'),999::numeric,'Другой владелец видит только свой клуб');
select as_user('00000000-0000-0000-0000-0000312a0a01');
select throws_ok($$select public.owner_income_month_summary('2026-12-01')$$,'42501','forbidden','Обычный администратор не владелец');
reset role;
select ok(not has_function_privilege('anon','public.owner_income_month_summary(date)','execute') and not has_function_privilege('service_role','public.owner_income_month_summary(date)','execute'),'Нет публичного RPC для anon и service_role');
select * from finish();
rollback;
