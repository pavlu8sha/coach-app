-- pgTAP: 0294 (#644). camps.notifySignup управляет только новой записью родителя.
-- Без отдельной настройки запись наследует camps.notify; явное значение меняет только запись.
-- Значения on, true, 1, да читаются без учёта регистра и пробелов; остальные значения выключают.
begin;
create extension if not exists pgtap;
select plan(11);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c901', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, notifications_enabled) values
  ('00000000-0000-0000-0000-0000000009a1', 7901, 'Админ 1', true, true),
  ('00000000-0000-0000-0000-0000000009a2', 7902, 'Админ 2', true, true),
  ('00000000-0000-0000-0000-0000000009b1', 7903, 'Родитель', false, true);
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d901', '00000000-0000-0000-0000-00000000c901', 'Ребенок 1', 'active'),
  ('00000000-0000-0000-0000-00000000d902', '00000000-0000-0000-0000-00000000c901', 'Ребенок 2', 'active'),
  ('00000000-0000-0000-0000-00000000d903', '00000000-0000-0000-0000-00000000c901', 'Ребенок 3', 'active'),
  ('00000000-0000-0000-0000-00000000d904', '00000000-0000-0000-0000-00000000c901', 'Ребенок 4', 'active'),
  ('00000000-0000-0000-0000-00000000d905', '00000000-0000-0000-0000-00000000c901', 'Ребенок 5', 'active'),
  ('00000000-0000-0000-0000-00000000d906', '00000000-0000-0000-0000-00000000c901', 'Ребенок 6', 'active'),
  ('00000000-0000-0000-0000-00000000d907', '00000000-0000-0000-0000-00000000c901', 'Ребенок 7', 'active'),
  ('00000000-0000-0000-0000-00000000d908', '00000000-0000-0000-0000-00000000c901', 'Ребенок 8', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at)
select p.id, '00000000-0000-0000-0000-0000000009b1', 'test', now()
  from players p where p.club_id = '00000000-0000-0000-0000-00000000c901';
insert into camps (id, club_id, name, location, starts_on, ends_on) values
  ('00000000-0000-0000-0000-0000000009ca', '00000000-0000-0000-0000-00000000c901', 'Тестовый сбор', 'Исани', '2099-01-03', '2099-01-10');
insert into camp_tariffs (id, camp_id, name, price, active) values
  ('00000000-0000-0000-0000-0000000009e1', '00000000-0000-0000-0000-0000000009ca', 'Футболист', 1000, true);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to public;
create or replace function nq(k text) returns int language sql security definer as $$
  select count(*)::int from notifications
   where kind = k and user_id in (select id from users where telegram_id between 7901 and 7910)
$$;
grant execute on function nq(text) to public;

-- 1. Без настроек записи сообщений нет.
select as_user('00000000-0000-0000-0000-0000000009b1');
select camp_parent_register('00000000-0000-0000-0000-0000000009ca', '00000000-0000-0000-0000-00000000d901', '00000000-0000-0000-0000-0000000009e1', null);
select is(nq('camp_signup'), 0, 'без настроек новая запись не уведомляет');

-- 2. Если узкого значения нет, общий флаг сохраняет прежнее поведение.
reset role;
insert into club_settings (club_id, key, value, scope) values
  ('00000000-0000-0000-0000-00000000c901', 'camps.notify', 'on', '');
select as_user('00000000-0000-0000-0000-0000000009b1');
select camp_parent_register('00000000-0000-0000-0000-0000000009ca', '00000000-0000-0000-0000-00000000d902', '00000000-0000-0000-0000-0000000009e1', null);
select is(nq('camp_signup'), 2, 'общий camps.notify включает уведомление о новой записи при отсутствии override');

-- 3. camps.notifySignup=true включает новую запись.
reset role;
insert into club_settings (club_id, key, value, scope) values
  ('00000000-0000-0000-0000-00000000c901', 'camps.notifySignup', ' TRUE ', '');
select as_user('00000000-0000-0000-0000-0000000009b1');
select camp_parent_register('00000000-0000-0000-0000-0000000009ca', '00000000-0000-0000-0000-00000000d903', '00000000-0000-0000-0000-0000000009e1', null);
select is(nq('camp_signup'), 4, 'значение true включает уведомление двум администраторам');

-- 4. Значение 1 тоже включает.
reset role;
update club_settings set value = '1' where club_id = '00000000-0000-0000-0000-00000000c901' and key = 'camps.notifySignup';
select as_user('00000000-0000-0000-0000-0000000009b1');
select camp_parent_register('00000000-0000-0000-0000-0000000009ca', '00000000-0000-0000-0000-00000000d904', '00000000-0000-0000-0000-0000000009e1', null);
select is(nq('camp_signup'), 6, 'значение 1 включает уведомление');

-- 5. Значение да тоже включает.
reset role;
update club_settings set value = 'да' where club_id = '00000000-0000-0000-0000-00000000c901' and key = 'camps.notifySignup';
select as_user('00000000-0000-0000-0000-0000000009b1');
select camp_parent_register('00000000-0000-0000-0000-0000000009ca', '00000000-0000-0000-0000-00000000d905', '00000000-0000-0000-0000-0000000009e1', null);
select is(nq('camp_signup'), 8, 'значение да включает уведомление');

-- 6. OFF выключает только новую запись; отмена при общем camps.notify=on продолжает уведомлять.
reset role;
update club_settings set value = 'OFF' where club_id = '00000000-0000-0000-0000-00000000c901' and key = 'camps.notifySignup';
select as_user('00000000-0000-0000-0000-0000000009b1');
select camp_parent_register('00000000-0000-0000-0000-0000000009ca', '00000000-0000-0000-0000-00000000d906', '00000000-0000-0000-0000-0000000009e1', null);
select is(nq('camp_signup'), 8, 'значение OFF выключает уведомление о новой записи');
select camp_parent_cancel((select id from camp_participants where camp_id = '00000000-0000-0000-0000-0000000009ca' and player_id = '00000000-0000-0000-0000-00000000d906'));
select is(nq('camp_cancel'), 2, 'отмена по-прежнему управляется общим camps.notify');

-- 7. camps.notifySignup сам по себе отмену не включает.
reset role;
update club_settings set value = 'off' where club_id = '00000000-0000-0000-0000-00000000c901' and key = 'camps.notify';
update club_settings set value = 'on' where club_id = '00000000-0000-0000-0000-00000000c901' and key = 'camps.notifySignup';
select as_user('00000000-0000-0000-0000-0000000009b1');
select camp_parent_register('00000000-0000-0000-0000-0000000009ca', '00000000-0000-0000-0000-00000000d907', '00000000-0000-0000-0000-0000000009e1', null);
select camp_parent_cancel((select id from camp_participants where camp_id = '00000000-0000-0000-0000-0000000009ca' and player_id = '00000000-0000-0000-0000-00000000d907'));
select is(nq('camp_signup')::text || '/' || nq('camp_cancel')::text, '10/2', 'camps.notifySignup включает запись, но не отмену');

-- 8. Служебный helper не выдан пользователям.
select throws_ok($$select camp_signup_notify_enabled('00000000-0000-0000-0000-00000000c901')$$, '42501', null, 'служебный helper уведомлений не выдан пользователям');

-- Отсечка чужого клуба, неясного legacy клуба и личного opt-out.
reset role;
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c902', 'Другой клуб');
-- 0363: пока клуб был один, триггер users_default_club дал клуб всем; «неясный legacy клуб» у остальных админов задается явно.
update users set club_id = null where is_admin and telegram_id <> 7901;
update users set club_id = '00000000-0000-0000-0000-00000000c901' where telegram_id = 7901;
insert into users (id, telegram_id, display_name, is_admin, notifications_enabled, club_id) values
  ('00000000-0000-0000-0000-0000000009a3', 7904, 'Чужой админ', true, true, '00000000-0000-0000-0000-00000000c902'),
  ('00000000-0000-0000-0000-0000000009a4', 7905, 'Отключил уведомления', true, false, '00000000-0000-0000-0000-00000000c901');
select as_user('00000000-0000-0000-0000-0000000009b1');
select camp_parent_register('00000000-0000-0000-0000-0000000009ca', '00000000-0000-0000-0000-00000000d908', '00000000-0000-0000-0000-0000000009e1', null);
select is(nq('camp_signup'), 11, 'при двух клубах новая запись отправлена только одному администратору своего клуба');
reset role;
select is((select count(*)::int from notifications n join users u on u.id = n.user_id where n.kind = 'camp_signup' and u.telegram_id in (7904, 7905)), 0, 'чужой администратор и отключивший уведомления ничего не получили');

select * from finish();
rollback;
