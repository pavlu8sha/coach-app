-- pgTAP (0393, #911 «Моя история»). Условия: docs/acceptance/coach-history-911.md.
begin;
create extension if not exists pgtap;
select plan(31);

insert into clubs(id,name) values ('39300000-0000-0000-0000-0000000000c1','A'),('39300000-0000-0000-0000-0000000000c2','B');
insert into groups(id,club_id,name) values
 ('39300000-0000-0000-0000-000000000091','39300000-0000-0000-0000-0000000000c1','U10'),
 ('39300000-0000-0000-0000-000000000092','39300000-0000-0000-0000-0000000000c2','U10');
insert into users(id,telegram_id,display_name,is_admin,club_id,chosen_role) values
 ('39300000-0000-0000-0000-0000000000a1',393001,'Админ',true,'39300000-0000-0000-0000-0000000000c1',null),
 ('39300000-0000-0000-0000-0000000000b1',393002,'Паша тг',false,'39300000-0000-0000-0000-0000000000c1','coach'),
 ('39300000-0000-0000-0000-0000000000b2',393003,'Гио тг',false,'39300000-0000-0000-0000-0000000000c1','coach'),
 ('39300000-0000-0000-0000-0000000000b3',393004,'Без карточки',false,'39300000-0000-0000-0000-0000000000c1','coach'),
 ('39300000-0000-0000-0000-0000000000b4',393005,'Паша B',false,'39300000-0000-0000-0000-0000000000c2','coach'),
 ('39300000-0000-0000-0000-0000000000b5',393006,'Родитель',false,'39300000-0000-0000-0000-0000000000c1','parent'),
 ('39300000-0000-0000-0000-0000000000b6',393007,'Ребенок',false,'39300000-0000-0000-0000-0000000000c1','child');
insert into coach_groups(user_id,group_id) values
 ('39300000-0000-0000-0000-0000000000b1','39300000-0000-0000-0000-000000000091'),
 ('39300000-0000-0000-0000-0000000000b2','39300000-0000-0000-0000-000000000091'),
 ('39300000-0000-0000-0000-0000000000b3','39300000-0000-0000-0000-000000000091'),
 ('39300000-0000-0000-0000-0000000000b4','39300000-0000-0000-0000-000000000092'),
 ('39300000-0000-0000-0000-0000000000b6','39300000-0000-0000-0000-000000000091');
insert into trainers(id,club_id,display_name,user_id) values
 ('39300000-0000-0000-0000-0000000000e1','39300000-0000-0000-0000-0000000000c1','Паша','39300000-0000-0000-0000-0000000000b1'),
 ('39300000-0000-0000-0000-0000000000e2','39300000-0000-0000-0000-0000000000c1','Гио','39300000-0000-0000-0000-0000000000b2'),
 ('39300000-0000-0000-0000-0000000000e4','39300000-0000-0000-0000-0000000000c2','Паша','39300000-0000-0000-0000-0000000000b4');
insert into training_log(club_id,external_id,held_on,coach,location,group_label,kind,starts_at,ends_at,hours,held) values
 ('39300000-0000-0000-0000-0000000000c1','1','2026-10-05',' паша','Red Garden','U10','Групповая','17:00','18:00',1,true),
 ('39300000-0000-0000-0000-0000000000c1','3','2026-10-05','Гио','Red Garden','U10','Групповая','17:00','18:00',1,true),
 ('39300000-0000-0000-0000-0000000000c1','4','2026-10-05','Паша','Red Garden','U10','Групповая','19:00','20:00',1,true),
 ('39300000-0000-0000-0000-0000000000c1','5','2026-10-06','Паша','Red Garden','U12','Групповая','17:00','18:00',1,false),
 ('39300000-0000-0000-0000-0000000000c1','6','2026-10-07','Паша Б','Red Garden','U10','Групповая','17:00','18:00',1,true),
 ('39300000-0000-0000-0000-0000000000c1','7','2026-10-31','Паша',null,'U14','Групповая',null,null,null,true),
 ('39300000-0000-0000-0000-0000000000c1','8','2026-09-14','Паша','Red Garden','U10','Групповая','16:00','17:00',1,true),
 ('39300000-0000-0000-0000-0000000000c2','9','2026-10-08','Паша','Чужой парк','U10','Групповая','17:00','18:00',1,true);
-- И6: старый дубль, какой есть в проде: добавлен до сторожа 0386
alter table training_log disable trigger training_log_guard_duplicate;
insert into training_log(club_id,external_id,held_on,coach,location,group_label,kind,starts_at,ends_at,hours,held) values
 ('39300000-0000-0000-0000-0000000000c1','2','2026-10-05','Паша','Red Garden','U10','Групповая','17:00','18:00',1,true);
alter table training_log enable trigger training_log_guard_duplicate;
insert into matches(id,club_id,team,opponent,played_on,goals_for,goals_against,lifecycle_status,starts_at,cancelled_at) values
 ('39300000-0000-0000-0000-0000000000d1','39300000-0000-0000-0000-0000000000c1','U10','Динамо','2026-10-10',3,1,'legacy',null,null),
 ('39300000-0000-0000-0000-0000000000d2','39300000-0000-0000-0000-0000000000c1','U10','Без счета','2026-10-11',null,null,'legacy',null,null),
 ('39300000-0000-0000-0000-0000000000d3','39300000-0000-0000-0000-0000000000c1','U10','Отмена','2026-10-12',1,0,'cancelled','2026-10-12 12:00+04','2026-10-11 12:00+04'),
 ('39300000-0000-0000-0000-0000000000d4','39300000-0000-0000-0000-0000000000c1','U12','Локо',public.tbilisi_day(now())+1,1,0,'legacy',null,null),
 ('39300000-0000-0000-0000-0000000000d5','39300000-0000-0000-0000-0000000000c2','U10','Чужой','2026-10-10',9,9,'legacy',null,null);
insert into match_staff(match_id,coach,role) values
 ('39300000-0000-0000-0000-0000000000d1','Паша','Тренер'),('39300000-0000-0000-0000-0000000000d1','Паша','Оператор'),
 ('39300000-0000-0000-0000-0000000000d1','Гио','Тренер'),
 ('39300000-0000-0000-0000-0000000000d2','Паша','Тренер'),('39300000-0000-0000-0000-0000000000d3','Паша','Тренер'),
 ('39300000-0000-0000-0000-0000000000d4','Паша','Тренер'),('39300000-0000-0000-0000-0000000000d5','Паша','Тренер');
-- имя уже есть в учете, поэтому 0386 его сама не ставит: связываем, как администратор в «Реестре»
update trainers set log_name='Паша' where display_name='Паша';

create function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
end $$;
create function pg_temp.h() returns jsonb language sql as $$ select public.coach_history('2026-10-01') $$;

-- И11, И13: права
select ok(not has_function_privilege('anon','public.coach_history(date)','execute')
  and not has_function_privilege('service_role','public.coach_history(date)','execute')
  and has_function_privilege('authenticated','public.coach_history(date)','execute'),'функция только для authenticated');
select ok((select prosecdef and provolatile='s' and proconfig=array['search_path=""'] from pg_proc
  where oid='public.coach_history(date)'::regprocedure),'definer, stable, закрытый search_path');
select is((select count(*)::int from pg_proc where proname='coach_history'),1,'нет других перегрузок');

select pg_temp.as_user('39300000-0000-0000-0000-0000000000b1');
select throws_ok($$select 1 from public.trainers$$,'42501',null,'таблица карточек закрыта (И14)');
select is(pg_temp.h()->>'state','ready','связанный тренер видит историю');
-- И6, И8
select is(jsonb_array_length(pg_temp.h()->'trainings'),3,'дубль, снятая, чужие и похожие имена не считаются');
select is(pg_temp.h()->'trainings','[
  {"day":"2026-10-31","time":null,"group":"U14","kind":"Групповая","location":null},
  {"day":"2026-10-05","time":"19:00","group":"U10","kind":"Групповая","location":"Red Garden"},
  {"day":"2026-10-05","time":"17:00","group":"U10","kind":"Групповая","location":"Red Garden"}]'::jsonb,'поля и порядок; два занятия группы в день раздельно (И3, И9)');
-- И7
select is(pg_temp.h()->'matches','[{"day":"2026-10-10","team":"U10","opponent":"Динамо","ours":3,"theirs":1,"roles":["Тренер","Оператор"]}]'::jsonb,
  'две роли дают один матч; без счета, отмена, будущий и чужой клуб исключены');
-- И4
select ok(pg_temp.h()::text !~* 'гио|hours|amount|rate|player|чужой','нет коллег, часов, денег, детей и чужого клуба');
-- И5
select is(pg_temp.h()->>'first','2026-09-14','первый свой факт');
select is(public.coach_history()->>'day',public.tbilisi_day(now())::text,'дата Тбилиси');
select is(public.coach_history()->>'month',date_trunc('month',public.tbilisi_day(now()))::date::text,'по умолчанию текущий месяц');
select is(public.coach_history('2026-10-17')->'trainings',pg_temp.h()->'trainings','любая дата месяца дает весь месяц');
select is(jsonb_array_length(public.coach_history('2026-09-01')->'trainings'),1,'другой месяц отдельно');
select is(public.coach_history('2026-08-01')->'trainings','[]'::jsonb,'пустой месяц: пустой список');
select throws_ok($$select public.coach_history((public.tbilisi_day(now())+40))$$,'22023','bad period','будущий месяц отклонен');
select is((select count(*)::int from (select 1 where public.coach_history('2026-11-01')->'matches'<>'[]'::jsonb) x),0,'факты месяца не переходят в соседний');

-- у коллеги свой факт того же занятия
reset role; update trainers set log_name='Гио' where display_name='Гио';
select pg_temp.as_user('39300000-0000-0000-0000-0000000000b2');
select is(jsonb_array_length(pg_temp.h()->'trainings'),1,'совместная тренировка: у второго тренера свой факт');
select is(pg_temp.h()#>'{matches,0,roles}','["Тренер"]'::jsonb,'роли только свои');

-- И13: второй клуб, то же имя
select pg_temp.as_user('39300000-0000-0000-0000-0000000000b4');
select is(pg_temp.h()#>>'{trainings,0,location}','Чужой парк','тезка из другого клуба видит только свой клуб');
select is(jsonb_array_length(pg_temp.h()->'trainings'),1,'и только свои строки');

-- И12
select pg_temp.as_user('39300000-0000-0000-0000-0000000000b3');
select is(pg_temp.h()->>'state','unlinked','нет карточки: пояснение');
select ok(not pg_temp.h() ? 'trainings','без связи данных нет');
reset role; update trainers set log_name=null where display_name='Гио';
select pg_temp.as_user('39300000-0000-0000-0000-0000000000b2');
select is(pg_temp.h()->>'state','unnamed','нет имени в учете: отдельное пояснение');
reset role; update trainers set status='inactive' where id='39300000-0000-0000-0000-0000000000e1';
select pg_temp.as_user('39300000-0000-0000-0000-0000000000b1');
select is(pg_temp.h()->>'state','unlinked','карточка в архиве: доступа нет');
reset role; update trainers set status='active' where id='39300000-0000-0000-0000-0000000000e1';

-- И10, И13: разрешение отозвано
delete from coach_groups where user_id='39300000-0000-0000-0000-0000000000b1';
select pg_temp.as_user('39300000-0000-0000-0000-0000000000b1');
select throws_ok($$select public.coach_history()$$,'42501','forbidden','без разрешения тренера отказ, хотя карточка связана');
select pg_temp.as_user('39300000-0000-0000-0000-0000000000b5');
select throws_ok($$select public.coach_history()$$,'42501','forbidden','родитель: отказ');
select pg_temp.as_user('39300000-0000-0000-0000-0000000000b6');
select throws_ok($$select public.coach_history()$$,'42501','forbidden','ребенок: отказ даже с группой');
select pg_temp.as_user('39300000-0000-0000-0000-0000000000a1');
select throws_ok($$select public.coach_history()$$,'42501','forbidden','администратор без тренерских групп: отказ');
select set_config('request.jwt.claims','{}',true);
select throws_ok($$select public.coach_history()$$,'42501','forbidden','без сессии отказ');
reset role;
insert into coach_groups(user_id,group_id) values ('39300000-0000-0000-0000-0000000000b1','39300000-0000-0000-0000-000000000091');
update coach_groups set group_id='39300000-0000-0000-0000-000000000092' where user_id='39300000-0000-0000-0000-0000000000b1';
select pg_temp.as_user('39300000-0000-0000-0000-0000000000b1');
select throws_ok($$select public.coach_history()$$,'42501','forbidden','группа чужого клуба разрешения не дает');
select * from finish();
rollback;
