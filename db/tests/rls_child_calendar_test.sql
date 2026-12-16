-- #1006: personal child calendar, explicit JWT scoping and consent.
begin;
create extension if not exists pgtap;
select plan(18);
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0298_child_calendar.sql
insert into clubs(id,name) values ('00000000-0000-0000-0000-000000000001','Клуб');
insert into users(id,telegram_id,display_name,is_admin) values
 ('00000000-0000-0000-0000-000000000010',100610,'Родитель',false),
 ('00000000-0000-0000-0000-000000000011',100611,'Другой родитель',false);
insert into players(id,club_id,full_name) values
 ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000001','Ребенок А'),
 ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000001','Ребенок Б');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values
 ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010','test',now()),
 ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011','test',now());
insert into club_events(id,club_id,name,starts_on,base_price,status) values
 ('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000001','Открыто','2099-02-02',0,'active'),
 ('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000001','Отмена клуба','2099-02-03',0,'cancelled'),
 ('00000000-0000-0000-0000-000000000032','00000000-0000-0000-0000-000000000001','Черновик','2099-02-04',0,'draft'),
 ('00000000-0000-0000-0000-000000000033','00000000-0000-0000-0000-000000000001','Отмена записи','2099-02-05',0,'active'),
 ('00000000-0000-0000-0000-000000000034','00000000-0000-0000-0000-000000000001','Другой ребенок','2099-02-06',0,'active');
insert into club_event_participants(event_id,player_id,status)
select id, case when name='Другой ребенок' then '00000000-0000-0000-0000-000000000021'::uuid else '00000000-0000-0000-0000-000000000020'::uuid end,
  case when name='Отмена записи' then 'cancelled' else 'active' end from club_events;
insert into camps(id,club_id,name,starts_on,ends_on,active) values
 ('00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000001','Подтвержден','2099-01-31','2099-02-02',true),
 ('00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000001','Снят','2099-02-01','2099-02-02',true),
 ('00000000-0000-0000-0000-000000000042','00000000-0000-0000-0000-000000000001','Архив','2099-02-01','2099-02-03',false);
insert into camp_participants(camp_id,player_id,amount,status) values
 ('00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000020',0,'registered'),
 ('00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000020',0,'cancelled'),
 ('00000000-0000-0000-0000-000000000042','00000000-0000-0000-0000-000000000020',0,'registered');

update users set chosen_role='parent' where id='00000000-0000-0000-0000-000000000010';
insert into users(id,telegram_id,display_name,chosen_role) values
 ('00000000-0000-0000-0000-000000000050',100650,'Аккаунт ребенка А','child'),
 ('00000000-0000-0000-0000-000000000051',100651,'Аккаунт ребенка Б','child'),
 ('00000000-0000-0000-0000-000000000052',100652,'Непривязанный','child');
insert into child_links(user_id,player_id) values
 ('00000000-0000-0000-0000-000000000050','00000000-0000-0000-0000-000000000020'),
 ('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-000000000021');
insert into matches(id,club_id,played_on,team,opponent,lifecycle_status,starts_at) values
 ('00000000-0000-0000-0000-000000000061','00000000-0000-0000-0000-000000000001','2099-02-06','U9','Приглашен','published','2099-02-06 10:00+04'),
 ('00000000-0000-0000-0000-000000000062','00000000-0000-0000-0000-000000000001','2099-02-07','U9','Сыграл','legacy',null),
 ('00000000-0000-0000-0000-000000000063','00000000-0000-0000-0000-000000000001','2099-02-08','U9','Не сыграл','legacy',null),
 ('00000000-0000-0000-0000-000000000064','00000000-0000-0000-0000-000000000001','2099-02-09','U9','Чужое приглашение','published','2099-02-09 10:00+04');
insert into match_invitations(match_id,club_id,player_id) values
 ('00000000-0000-0000-0000-000000000061','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000020'),
 ('00000000-0000-0000-0000-000000000064','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021');
insert into match_players(match_id,player_id,played) values
 ('00000000-0000-0000-0000-000000000062','00000000-0000-0000-0000-000000000020',true),
 ('00000000-0000-0000-0000-000000000063','00000000-0000-0000-0000-000000000020',false);
insert into individual_sessions(id,club_id,external_id,starts_at,topic,goalkeepers) values
 ('00000000-0000-0000-0000-000000000071','00000000-0000-0000-0000-000000000001','PCAL1006-c1','2099-02-09 18:00','Своя запись',false),
 ('00000000-0000-0000-0000-000000000072','00000000-0000-0000-0000-000000000001','PCAL1006-c2','2099-02-09 19:00','Чужая запись',false);
insert into individual_bookings(session_id,player_id) values
 ('00000000-0000-0000-0000-000000000071','00000000-0000-0000-0000-000000000020'),
 ('00000000-0000-0000-0000-000000000072','00000000-0000-0000-0000-000000000021');

insert into extra_sessions(id,club_id,starts_on,starts_time) values
 ('00000000-0000-0000-0000-000000000081','00000000-0000-0000-0000-000000000001','2099-02-09','14:35'),
 ('00000000-0000-0000-0000-000000000082','00000000-0000-0000-0000-000000000001','2099-02-10',null);
insert into extra_bookings(session_id,player_id) values
 ('00000000-0000-0000-0000-000000000081','00000000-0000-0000-0000-000000000020'),
 ('00000000-0000-0000-0000-000000000082','00000000-0000-0000-0000-000000000020');

select ok(not has_function_privilege('anon','public.child_calendar(date,date)','execute'),'аноним не вызывает RPC');
select ok(not has_function_privilege('service_role','public.child_calendar(date,date)','execute'),'права по умолчанию отозваны');
select ok(not has_schema_privilege('authenticated','calendar_private','usage'),'внутренний источник закрыт');
select ok(to_regprocedure('public.child_calendar(uuid,date,date)') is null,'нет игрока в аргументах');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000050","role":"authenticated"}',true);
create temp view mine as select * from public.child_calendar('2099-02-01','2099-02-28');
select results_eq($$select title from mine where event_type='match' order by event_date$$, array['Приглашен','Сыграл'],'активное приглашение или сыграл, без чужого и несыгранного');
select is((select event_status from mine where title='Приглашен'),'invited','приглашение не подтверждение');
select is((select event_time from mine where title='Приглашен'),'10:00'::time,'локальное время матча');
select results_eq($$select title from mine where event_type='training' and event_id not like 'extra:%'$$, array['Индивидуальная тренировка: Своя запись'],'только свое индивидуальное занятие');
set local time zone 'UTC';
select results_eq(
 $$select event_time from public.child_calendar('2099-02-09','2099-02-09') where event_type='training'$$,
 array['14:35'::time,'18:00'::time], 'точное время по Тбилиси и порядок занятий одного дня');
select is((select event_time from mine where event_id='extra:00000000-0000-0000-0000-000000000082'),null::time,'без указанного времени не подставляем полночь');
select is((select count(*)::int from mine where event_type='camp'),2,'подтвержденный сбор по дням');
select is((select count(*)::int from mine where event_type='club_event'),2,'только свои опубликованные мероприятия, включая отмену клуба');
select ok(not exists (select 1 from mine m where to_jsonb(m) ?| array['amount','player_id','participants','price','responded_by']),'нет личных/платежных полей');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000051","role":"authenticated"}',true);
select results_eq($$select title from mine where event_type='match' order by event_date$$, array['Чужое приглашение'],'другой ребенок видит только свое');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000052","role":"authenticated"}',true);
select throws_ok($$select * from mine$$,'42501','forbidden','без привязки недоступно');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}',true);
select throws_ok($$select * from mine$$,'42501','forbidden','родитель не проходит детский RPC');
reset role;
update users set chosen_role='parent' where id='00000000-0000-0000-0000-000000000050';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000050","role":"authenticated"}',true);
select throws_ok($$select * from mine$$,'42501','forbidden','прежняя привязка без роли ребенка недостаточна');
reset role;
update users set chosen_role='child' where id='00000000-0000-0000-0000-000000000050';
update player_guardians set consent_revoked_at=now() where player_id='00000000-0000-0000-0000-000000000020';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000050","role":"authenticated"}',true);
select throws_ok($$select * from mine$$,'42501','forbidden','после отзыва доступ прекращен');
reset role;
select * from finish();
rollback;
