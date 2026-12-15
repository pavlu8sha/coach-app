-- pgTAP: напоминания должникам (0288, #988, docs/DEBT_REMINDERS_ACCEPTANCE.md).
begin;
create extension if not exists pgtap;
select plan(38);

insert into clubs (id, name) values
  ('00000000-0000-0000-0000-00000000c001', 'Клуб'),
  ('00000000-0000-0000-0000-00000000c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000000000a1', 9401, 'Админ', true, '00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-0000000000a2', 9402, 'Админ 2', true, '00000000-0000-0000-0000-00000000c002'),
  ('00000000-0000-0000-0000-0000000000a3', 9403, 'Админ без клуба', true, null),
  ('00000000-0000-0000-0000-0000000000b1', 9411, 'Мама Ани', false, null),
  ('00000000-0000-0000-0000-0000000000b2', 9412, 'Папа Гоши', false, null),
  ('00000000-0000-0000-0000-0000000000b3', 9413, 'Мама Евы', false, null),
  ('00000000-0000-0000-0000-0000000000b4', 9414, 'Папа Жени', false, null),
  ('00000000-0000-0000-0000-0000000000b5', 9415, 'Мама Зои', false, null);
update users set notifications_enabled = false where id = '00000000-0000-0000-0000-0000000000b2';
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c001', 'U9', 'Isani'),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c002', 'U9', 'Vake');
insert into prices (club_id, group_id, kind, amount, valid_from) values
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'subscription', 100, '2026-09-01'),
  ('00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000f2', 'subscription', 100, '2026-09-01');
insert into players (id, club_id, group_id, full_name, status, external_id) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'Аня', 'active', 'R1'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'Вера', 'active', 'R2'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'Гоша', 'active', 'R3'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'Дима', 'active', 'R4'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'Ева', 'active', 'R5'),
  ('00000000-0000-0000-0000-00000000d006', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f1', 'Женя', 'active', 'R6'),
  ('00000000-0000-0000-0000-00000000d007', '00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000f2', 'Зоя', 'active', 'R7');
-- Ира перешла в индивидуальные, строка абонемента осталась в U9: как на экране «Должники», в текущем месяце не должна
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-00000000c001', 'Индивидуальные / вратарские', 'Isani');
insert into players (id, club_id, group_id, full_name, status, external_id) values
  ('00000000-0000-0000-0000-00000000d008', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000f3', 'Ира', 'active', 'R8');
insert into subscriptions (player_id, group_id, month) values
  ('00000000-0000-0000-0000-00000000d008', '00000000-0000-0000-0000-0000000000f1', date_trunc('month', tbilisi_day(now()))::date);
-- Мама Ани: двое детей с долгом. Папа Гоши отключил уведомления. У Димы нет родителя. Ева оплатила.
-- Папа Жени отозвал согласие: у Жени родителя с доступом нет. Зоя из другого клуба.
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'v', now(), null),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b1', 'v', now(), null),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000000b2', 'v', now(), null),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-0000000000b3', 'v', now(), null),
  ('00000000-0000-0000-0000-00000000d006', '00000000-0000-0000-0000-0000000000b4', 'v', now(), now()),
  ('00000000-0000-0000-0000-00000000d007', '00000000-0000-0000-0000-0000000000b5', 'v', now(), null);
insert into payments (player_id, amount, paid_on, for_month) values
  ('00000000-0000-0000-0000-00000000d005', 100, tbilisi_day(now()), date_trunc('month', tbilisi_day(now()))::date);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create temp table cm as select date_trunc('month', tbilisi_day(now()))::date m;
grant select on cm to authenticated;

-- 1. Кому уйдет
select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table pv on commit drop as select * from debt_reminder_preview((select m from cm));
reset role;
select is((select count(*)::int from pv), 4, 'предпросмотр: мама Ани, папа Гоши, Дима и Женя без родителя');
select is((select channel || '|' || names || '|' || debt::int from pv where user_id = '00000000-0000-0000-0000-0000000000b1'), 'bot|Аня, Вера|200',
  'один родитель одной строкой: двое детей через запятую, долг суммой');
select is((select channel || '|' || reason from pv where user_id = '00000000-0000-0000-0000-0000000000b2'), 'manual|notifications_off',
  'родитель отключил уведомления: вручную');
select is((select string_agg(names, ',' order by names) from pv where user_id is null and reason = 'no_parent'), 'Дима',
  'нет привязанного родителя: вручную, причина no_parent');
select is((select channel || '|' || reason from pv where names = 'Женя'), 'manual|no_access',
  'родитель привязан, но согласие отозвано: вручную, причина no_access, а не «нет родителя»');
select is((select user_id from pv where names = 'Женя'), null::uuid, 'родителю без согласия бот не пишет: строка без адресата');
select is((select count(*)::int from pv where names like '%Ева%'), 0, 'оплатившая Ева не попадает');
select is((select count(*)::int from pv where names like '%Зоя%'), 0, 'должник другого клуба не попадает');
select is((select count(*)::int from pv where names like '%Ира%'), 0, 'ушедшая в индивидуальные не попадает, как на экране');

-- 2. Вера оплатила между предпросмотром и отправкой: долги пересчитываются при отправке
insert into payments (player_id, amount, paid_on, for_month) values
  ('00000000-0000-0000-0000-00000000d002', 100, tbilisi_day(now()), date_trunc('month', tbilisi_day(now()))::date);

select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table s1 on commit drop as
  select * from debt_reminder_send((select m from cm), E'Добрый день\nНе оплачен абонемент за {месяц}: {имя}', 'декабрь', null,
                                   '00000000-0000-0000-0000-0000000000e1');
create temp table s1b on commit drop as
  select * from debt_reminder_send((select m from cm), 'другой текст', 'декабрь', null, '00000000-0000-0000-0000-0000000000e1');
reset role;
select is((select bot || '|' || manual || '|' || recent from s1), '1|3|0', 'отправка: одному через бота, троим вручную');
select is((select text from notifications where kind = 'debt_reminder'), E'Добрый день\nНе оплачен абонемент за декабрь: Аня',
  'текст: месяц и имя подставлены, оплатившая Вера не упомянута');
select is((select user_id from notifications where kind = 'debt_reminder'), '00000000-0000-0000-0000-0000000000b1'::uuid, 'сообщение маме Ани');
select is((select player_ids from notifications where kind = 'debt_reminder'), array['00000000-0000-0000-0000-00000000d001'::uuid],
  'в очереди указан ребенок: согласие проверится при выдаче');
select is((select count(*)::int from notifications where user_id = '00000000-0000-0000-0000-0000000000b2'), 0, 'родителю с отключенными уведомлениями не ставится');
select is((select reminder_id from s1b), (select reminder_id from s1), 'повтор того же запроса: та же рассылка');
select is((select count(*)::int from notifications where kind = 'debt_reminder'), 1, 'повтор того же запроса ничего не отправляет');
select is((select count(*)::int from debt_reminders), 1, 'повтор того же запроса не создает вторую рассылку');

-- 3. Выбор детей и повтор в течение суток
select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table s2 on commit drop as
  select * from debt_reminder_send((select m from cm), 'Долг за {месяц}', 'декабрь', array['00000000-0000-0000-0000-00000000d003'::uuid],
                                   '00000000-0000-0000-0000-0000000000e2');
create temp table s3 on commit drop as
  select * from debt_reminder_send((select m from cm), 'Долг за {месяц}', 'декабрь', null, '00000000-0000-0000-0000-0000000000e3');
reset role;
select is((select bot || '|' || manual || '|' || recent from s2), '0|1|0', 'выбран только Гоша: одна строка вручную');
select is((select bot || '|' || manual || '|' || recent from s3), '0|3|1', 'маме Ани меньше суток назад уже отправлено: недавно, не повторяем');
select is((select count(*)::int from notifications where kind = 'debt_reminder'), 1, 'повтор в течение суток не ставит сообщение');

-- 4. Журнал и получатели
update notifications set state = 'sent', sent_at = now() where kind = 'debt_reminder';
select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table lg on commit drop as select * from debt_reminder_log((select m from cm));
create temp table rc on commit drop as select * from debt_reminder_recipients_list((select reminder_id from s1));
reset role;
select is((select count(*)::int from lg), 3, 'журнал: три рассылки за месяц');
select is((select bot || '|' || delivered || '|' || failed || '|' || manual || '|' || created_by from lg where reminder_id = (select reminder_id from s1)),
  '1|1|0|3|Админ', 'журнал: доставлено одно, трое вручную, кто отправил');
select is((select count(*)::int from rc), 4, 'получатели первой рассылки: четыре строки');
select is((select state from rc where user_id = '00000000-0000-0000-0000-0000000000b1'), 'sent', 'состояние доставки из очереди');
select is((select count(*)::int from rc where channel = 'manual' and state is null), 3, 'у строк вручную нет состояния доставки');
select is((select string_agg(names || ':' || reason, ',' order by names) from rc where channel = 'manual'),
  'Гоша:notifications_off,Дима:no_parent,Женя:no_access', 'в журнале получателей те же причины');

delete from notifications where kind = 'debt_reminder'; -- отправленные удаляются из очереди через 30 дней
select as_user('00000000-0000-0000-0000-0000000000a1');
select is((select delivered from debt_reminder_log((select m from cm)) where reminder_id = (select reminder_id from s1)), 1,
  'строка очереди удалена после доставки: по-прежнему доставлено');
reset role;

-- 5. Доступ
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok('select * from debt_reminder_preview(current_date)', '42501', 'forbidden', 'родителю предпросмотр закрыт');
select throws_ok($$select * from debt_reminder_send(current_date, 'x', 'x', null, gen_random_uuid())$$, '42501', 'forbidden', 'родителю отправка закрыта');
select throws_ok('select * from debt_reminder_log(current_date)', '42501', 'forbidden', 'родителю журнал закрыт');
reset role;

select as_user('00000000-0000-0000-0000-0000000000a2');
create temp table pv2 on commit drop as select * from debt_reminder_preview((select m from cm));
select throws_ok(format('select * from debt_reminder_recipients_list(%L)', (select reminder_id from s1)), '42501', 'forbidden',
  'администратор другого клуба не видит чужую рассылку');
select is((select count(*)::int from debt_reminder_log((select m from cm))), 0, 'журнал другого клуба пуст');
reset role;
select is((select string_agg(names, ',') from pv2), 'Зоя', 'администратор другого клуба видит только своих должников');

select as_user('00000000-0000-0000-0000-0000000000a3');
select throws_ok('select * from debt_reminder_preview(current_date)', '42501', 'forbidden', 'клуб не определен: отказ');
reset role;

select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select * from debt_reminder_send(current_date, '  ', 'x', null, gen_random_uuid())$$, 'bad template', 'пустой текст не отправляется');
select throws_ok($$select * from debt_reminder_send(current_date, 'x', 'x', null, null)$$, 'request_id required', 'без request_id отказ');
reset role;

select ok(not has_function_privilege('anon', 'debt_reminder_send(date, text, text, uuid[], uuid)', 'execute'), 'anon не может отправить');
select ok(not has_table_privilege('authenticated', 'debt_reminders', 'select'), 'таблицу рассылок напрямую не прочитать');

select * from finish();
rollback;
