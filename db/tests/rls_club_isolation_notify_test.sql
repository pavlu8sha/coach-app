-- pgTAP: сообщения администраторам только своего клуба (#1236 этап 3м, docs/CLUB_ISOLATION_NOTIFY_ACCEPTANCE.md, У1–У3).
-- Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13840000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role','postgres',true);
  perform set_config('request.jwt.claims','{}',true);
end $$;
-- Кто из людей теста получил сообщения вида k с текстом like pat (номера через запятую).
create function pg_temp.got(k text, pat text) returns text language sql as $$
  select coalesce(string_agg(distinct right(n.user_id::text, 2), ',' order by right(n.user_id::text, 2)), '')
    from public.notifications n where n.user_id::text like '13840000-%' and n.kind = k and n.text like pat
$$;

-- Клубы А (1) и Б (2). Админы: 11 и 13 (А), 12 (Б), 17 (без клуба), 18 (А, админ площадки). Родители: 15 (А), 16 (без клуба, ребёнок в А).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1384011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(13),1384013,pg_temp.uid(1),true,'Админ А2'),
  (pg_temp.uid(12),1384012,pg_temp.uid(2),true,'Админ Б'), (pg_temp.uid(18),1384018,pg_temp.uid(1),true,'Админ площадки А'),
  (pg_temp.uid(15),1384015,pg_temp.uid(1),false,'Родитель А');
insert into users(id,telegram_id,is_admin,display_name) values
  (pg_temp.uid(17),1384017,true,'Админ без клуба'), (pg_temp.uid(16),1384016,false,'Родитель без клуба');
insert into location_admins(user_id,location) values (pg_temp.uid(18),'Исани');
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10 А');
insert into players(id,club_id,full_name,group_id) values
  (pg_temp.uid(31),pg_temp.uid(1),'Тестов Первый',pg_temp.uid(21)), (pg_temp.uid(32),pg_temp.uid(1),'Тестов Второй',pg_temp.uid(21));
insert into player_guardians(user_id,player_id,consent_version,consent_given_at) values (pg_temp.uid(15),pg_temp.uid(31),'t',now()), (pg_temp.uid(16),pg_temp.uid(31),'t',now());

-- У1: запрос на привязку, новый и повторный.
insert into link_requests(id,user_id,player_id,status) values (pg_temp.uid(51),pg_temp.uid(15),pg_temp.uid(32),'pending');
select is(pg_temp.got('link_request','Новый запрос%'), '11,13,18', 'У1: новый запрос на привязку получают только админы клуба ребёнка');
update link_requests set status = 'rejected' where id = pg_temp.uid(51);
delete from link_notify_log where user_id = pg_temp.uid(15);
update link_requests set status = 'pending' where id = pg_temp.uid(51);
select is(pg_temp.got('link_request','Повторный запрос%'), '11,13,18', 'У1: повторный запрос получают только админы клуба ребёнка');

-- У1: запрос на удаление данных.
insert into data_requests(id,user_id,kind) values (pg_temp.uid(52),pg_temp.uid(15),'delete');
select is(pg_temp.got('data_request','%Родитель А%'), '11,13,18', 'У1: запрос на удаление данных получают админы клуба пользователя');
-- Клуб у пользователя 16 снимаем явно: триггер users_default_club мог его проставить.
update users set club_id = null where id = pg_temp.uid(16);
insert into data_requests(id,user_id,kind) values (pg_temp.uid(53),pg_temp.uid(16),'delete');
select is(pg_temp.got('data_request','%Родитель без клуба%'), '11,13,18', 'У1: у пользователя без клуба берётся клуб его ребёнка');

-- У1: запись и отмена записи на индивидуальную тренировку.
insert into club_settings(club_id,key,value) values (pg_temp.uid(1),'booking.notify','on'), (pg_temp.uid(1),'camps.notify','on');
insert into individual_sessions(id,club_id,external_id,starts_at,topic) values (pg_temp.uid(41),pg_temp.uid(1),'iso384','2099-03-03 10:00','Техника');
select pg_temp.login(15);
select lives_ok($$select public.booking_signup('individual', pg_temp.uid(41), pg_temp.uid(31))$$, 'У1: родитель записывает ребёнка');
select lives_ok($$select public.booking_cancel('individual', pg_temp.uid(41), pg_temp.uid(31))$$, 'У1: родитель отменяет запись');
select pg_temp.logout();
select is(pg_temp.got('booking','Запись на занятие: Тестов Первый%'), '11,13,18', 'У1: о записи на занятие узнают только админы своего клуба');
select is(pg_temp.got('booking','Отмена записи на занятие: Тестов Первый%'), '11,13,18', 'У1: об отмене записи узнают только админы своего клуба');

-- У1, У2: сбор — гостевая заявка и отмена записи.
insert into camps(id,club_id,name,location,starts_on,ends_on) values (pg_temp.uid(61),pg_temp.uid(1),'Сбор А','Исани','2099-05-01','2099-05-07');
insert into camp_tariffs(id,camp_id,name,price) values (pg_temp.uid(62),pg_temp.uid(61),'Игрок',100);
insert into camp_applications(camp_id,owner_user_id,child_name,child_birth,parent_name,parent_phone,tariff_id) values
  (pg_temp.uid(61),pg_temp.uid(15),'Гость','2016-01-01','Родитель','+995500000000',pg_temp.uid(62));
select is(pg_temp.got('camp_application','Новая гостевая заявка на сбор «Сбор А»%'), '11,13', 'У1: гостевую заявку получают админы клуба сбора, кроме админа площадки');
insert into camp_participants(id,camp_id,player_id,tariff_id,amount) values (pg_temp.uid(63),pg_temp.uid(61),pg_temp.uid(31),pg_temp.uid(62),100);
insert into camp_participant_events(participant_id,camp_id,player_id,from_status,to_status,actor_id,note,paid) values
  (pg_temp.uid(63),pg_temp.uid(61),pg_temp.uid(31),'registered','cancelled',pg_temp.uid(13),'parent-cancel',0);
select is(pg_temp.got('camp_cancel','Отмена записи на сбор «Сбор А»%'), '11', 'У2: отмену сбора не получают её автор, админ площадки и другой клуб');

-- У2: неизвестный клуб при нескольких клубах — никому.
select public.enqueue_to_club_admins(null, 'iso384', 'без клуба');
select is(pg_temp.got('iso384','%'), '', 'У2: без клуба события при нескольких клубах сообщение никому не уходит');

-- У3: права и отсутствие старых вызовов.
select ok(not has_function_privilege('anon','public.enqueue_to_club_admins(uuid,text,text,uuid,boolean)','execute')
  and not has_function_privilege('authenticated','public.enqueue_to_club_admins(uuid,text,text,uuid,boolean)','execute')
  and not has_function_privilege('service_role','public.enqueue_to_club_admins(uuid,text,text,uuid,boolean)','execute'), 'У3: функция закрыта для приложения и ключа службы');
select is((select coalesce(string_agg(p.proname, ',' order by p.proname), '') from pg_proc p
  where p.pronamespace in ('public'::regnamespace,'owner_private'::regnamespace) and p.prosrc ~ '\m(enqueue_to_admins|camp_enqueue_admins)\s*\('), '',
  'У3: рассылок «всем админам базы» не осталось');
-- Страж: любой новый перебор users.is_admin для рассылки обязан упоминать клуб.
select is((select coalesce(string_agg(p.proname, ',' order by p.proname), '') from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosrc ~ 'enqueue_notification' and p.prosrc ~ '\mis_admin\M(?!\s*\()' and p.prosrc !~ 'club_id'), 'camp_enqueue_admins,enqueue_to_admins',
  'У3: рассылка админам без клуба есть только в двух старых функциях, которые никто не вызывает');

select * from finish();
rollback;
