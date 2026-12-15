-- #1006: metadata only, enforce selected child's guardian link and current consent.
begin;
create extension if not exists pgtap;
select plan(13);
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0295_parent_calendar_additions.sql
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
select ok(not has_function_privilege('anon','public.parent_calendar_additions(uuid,date,date)','execute'),'anon: нет execute');
select ok(not has_function_privilege('service_role','public.parent_calendar_additions(uuid,date,date)','execute'),'нет execute по умолчанию у service_role');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}',true);
create temp view visible as select * from public.parent_calendar_additions('00000000-0000-0000-0000-000000000020','2099-02-01','2099-02-28');
select is((select count(*)::int from visible),4,'только две даты сбора и два мероприятия');
select is((select event_status from visible where title='Отмена клуба'),'cancelled','отмена клуба видна');
select is((select string_agg(title,',' order by title) from visible where event_type='club_event'),'Открыто,Отмена клуба','нет черновика, чужого или отмененной записи');
select is((select string_agg(event_date::text,',' order by event_date) from visible where event_type='camp'),'2099-02-01,2099-02-02','даты сбора включительно, ограничены месяцем');
select is((select count(distinct event_id)::int from visible),4,'ключи дат уникальны');
select ok((select not (to_jsonb(visible) ?| array['base_price','player_id','amount','participants']) from visible limit 1),'нет платежных/чужих данных');
select throws_ok($$select * from public.parent_calendar_additions('00000000-0000-0000-0000-000000000021','2099-02-01','2099-02-28')$$,'42501','forbidden','нет доступа к чужому ребенку');
select throws_ok($$select * from public.parent_calendar_additions('00000000-0000-0000-0000-000000000020','2099-02-28','2099-02-01')$$,'22023','invalid date range','проверка диапазона');
reset role;
update club_events set starts_on='2099-02-10' where id='00000000-0000-0000-0000-000000000030';
set local role authenticated;
select is((select event_date from visible where event_id='club_event:00000000-0000-0000-0000-000000000030'),'2099-02-10'::date,'перенос с прежним ID');
reset role;
update player_guardians set consent_revoked_at=now() where player_id='00000000-0000-0000-0000-000000000020';
set local role authenticated;
select throws_ok($$select * from visible$$,'42501','forbidden','отозванное согласие закрывает доступ');
select set_config('request.jwt.claims','{}',true);
select throws_ok($$select * from visible$$,'42501','not authenticated','даже authenticated без uid не пройдет');
reset role;
select * from finish();
rollback;
