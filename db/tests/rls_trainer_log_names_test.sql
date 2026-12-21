-- pgTAP (0386, #910 этап 2, #916). Условия: docs/acceptance/trainer-registry-910-stage2.md.
begin;
create extension if not exists pgtap;
select plan(53);

insert into clubs(id,name) values ('38500000-0000-0000-0000-0000000000c1','A'),('38500000-0000-0000-0000-0000000000c2','B');
insert into users(id,telegram_id,display_name,is_admin,club_id) values
 ('38500000-0000-0000-0000-0000000000a1',385001,'Админ A',true,'38500000-0000-0000-0000-0000000000c1'),
 ('38500000-0000-0000-0000-0000000000a2',385002,'Админ B',true,'38500000-0000-0000-0000-0000000000c2'),
 ('38500000-0000-0000-0000-0000000000b1',385003,'Тренер',false,'38500000-0000-0000-0000-0000000000c1');
insert into groups(id,club_id,name) values
 ('38500000-0000-0000-0000-000000000091','38500000-0000-0000-0000-0000000000c1','U10'),
 ('38500000-0000-0000-0000-000000000092','38500000-0000-0000-0000-0000000000c2','U10');
insert into weekly_schedule(group_id,weekday,starts_at,ends_at,kind,coaches) values
 ('38500000-0000-0000-0000-000000000091',1,'17:00','18:00','Групповая','Паша; Гио'),
 ('38500000-0000-0000-0000-000000000092',1,'17:00','18:00','Групповая','Чужой');
insert into training_log(club_id,external_id,held_on,coach,group_label,kind,starts_at,ends_at,hours,held) values
 ('38500000-0000-0000-0000-0000000000c1','h1',current_date-10,'Паша','U10','Групповая','17:00','18:00',1,true),
 ('38500000-0000-0000-0000-0000000000c1','h2',current_date-9,'Паша','U10','Групповая','17:00','18:00',1,true),
 ('38500000-0000-0000-0000-0000000000c1','h3',current_date-400,'Старый','U10','Групповая','17:00','18:00',1,true),
 ('38500000-0000-0000-0000-0000000000c2','h4',current_date-10,'Чужой','U10','Групповая','17:00','18:00',1,true);
insert into matches(id,club_id,team,played_on,goals_for,goals_against) values
 ('38500000-0000-0000-0000-0000000000d1','38500000-0000-0000-0000-0000000000c1','U10',current_date-5,1,0);
insert into match_staff(match_id,coach,role) values ('38500000-0000-0000-0000-0000000000d1','Оператор Лео','Оператор');
create temporary table before_log as select * from training_log;
create temporary table before_staff as select * from match_staff;
grant select on before_log, before_staff to authenticated;

create function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',uid,'role','authenticated')::text,true);
end $$;
create function pg_temp.card(p uuid) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.trainer_names()->'cards') x where x->>'id'=p::text $$;
create function pg_temp.opts() returns text[] language sql as $$
  select coalesce(array_agg(x->>'name' order by x->>'name' collate "C"),'{}') from jsonb_array_elements(public.trainer_options()) x $$;

-- Р7: права
select ok(not has_function_privilege('anon',f,'execute') and not has_function_privilege('service_role',f,'execute')
  and has_function_privilege('authenticated',f,'execute')
  and (select prosecdef and proconfig=array['search_path=""'] from pg_proc where oid=f::regprocedure), f||': права и search_path')
from unnest(array['public.trainer_names()','public.trainer_options()','public.trainer_set_log_name(uuid,integer,text)']) f;
select is((select count(*)::int from pg_proc where pronamespace='public'::regnamespace
  and proname in ('trainer_name_norm','trainer_name_ok','trainer_name_history','trainer_name_in_use','trainers_log_name_default','training_log_guard_duplicate','tl_event_lock')
  and (has_function_privilege('anon',oid,'execute') or has_function_privilege('authenticated',oid,'execute') or has_function_privilege('service_role',oid,'execute'))),
  0,'внутренние функции закрыты');
select pg_temp.as_user('38500000-0000-0000-0000-0000000000b1');
select throws_ok($$select public.trainer_names()$$,'42501',null,'не администратор не видит имена');
select throws_ok($$select public.trainer_options()$$,'42501',null,'не администратор не получает список выбора');
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e1',1,'Х')$$,'42501',null,'не администратор не связывает');

select pg_temp.as_user('38500000-0000-0000-0000-0000000000a1');
select throws_ok($$select log_name from public.trainers$$,'42501',null,'таблица карточек закрыта');

-- Р12: имена без карточки
select is((select array_agg(x->>'name' order by x->>'name' collate "C") from jsonb_array_elements(public.trainer_names()->'unbound') x),
  array['Гио','Оператор Лео','Паша','Старый'],'имена без карточки: все источники, только свой клуб');
select is((select (x-'last_on') from jsonb_array_elements(public.trainer_names()->'unbound') x where x->>'name'='Паша'),
  '{"name":"Паша","trainings":2,"matches":0,"slots":1}'::jsonb,'счетчики имени');
-- Р8
select is(pg_temp.opts(),array['Гио','Оператор Лео','Паша'],'до карточек: расписание и последние 180 дней, без давних');

-- Р1
select lives_ok($$select public.trainer_save('38500000-0000-0000-0000-0000000000e1',0,'  Новый  Тренер ',array['38500000-0000-0000-0000-000000000091']::uuid[])$$,'новая карточка');
select is(pg_temp.card('38500000-0000-0000-0000-0000000000e1')->>'log_name','Новый Тренер','новое имя сразу в учете');
select is((select x from jsonb_array_elements(public.trainer_options()) x where x->>'name'='Новый Тренер'),
  '{"name":"Новый Тренер","display_name":"Новый  Тренер","card":true,"groups":["38500000-0000-0000-0000-000000000091"]}'::jsonb,'новый тренер доступен для выбора с группой');
-- Р2, Р3
select public.trainer_save('38500000-0000-0000-0000-0000000000e2',0,'Паша','{}');
select is(pg_temp.card('38500000-0000-0000-0000-0000000000e2')->>'log_name',null,'имя из истории само не связывается');
select public.trainer_save('38500000-0000-0000-0000-0000000000e3',0,'новый тренер','{}');
select is(pg_temp.card('38500000-0000-0000-0000-0000000000e3')->>'log_name',null,'тезка создается, но без имени в учете');
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e3',1,' НОВЫЙ   тренер ')$$,'23505','trainer name taken','имя в учете уникально без учета регистра и пробелов');
select lives_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e3',1,'Новый Т.')$$,'тезке дают другое имя');
-- Р4
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',1,'Паша, Гио')$$,'22023','bad trainer name','запятая');
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',1,'Паша;')$$,'22023','bad trainer name','точка с запятой');
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',1,'Паша|1')$$,'22023','bad trainer name','черта');
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',1,repeat('я',81))$$,'22023','bad trainer name','длина');
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',1,'   ')$$,'22023','bad trainer name','пустое');
-- Р7: ревизия, чужой клуб
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',9,'Паша')$$,'40001','trainer changed','старая ревизия');
select pg_temp.as_user('38500000-0000-0000-0000-0000000000a2');
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',1,'Чужой')$$,'40001','trainer changed','чужой клуб');
select is(pg_temp.opts(),array['Чужой'],'список другого клуба отдельный');
select is(jsonb_array_length(public.trainer_names()->'cards'),0,'карточки другого клуба не видны');
select pg_temp.as_user('38500000-0000-0000-0000-0000000000a1');
-- Р5
select lives_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',1,' паша ')$$,'связь с историей');
select is(pg_temp.card('38500000-0000-0000-0000-0000000000e2')->>'log_name','Паша','написание из учета');
select is((select count(*)::int from jsonb_array_elements(public.trainer_names()->'unbound') x where x->>'name'='Паша'),0,'связанное имя ушло из списка без карточки');
-- Р6
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',2,'Павел')$$,'22023','trainer name in use','имя с историей не заменить одним действием');
select lives_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',2,null)$$,'явная отвязка');
select throws_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',3,null)$$,'40001','trainer changed','повторная отвязка');
select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e2',3,'Паша');
select lives_ok($$select public.trainer_set_log_name('38500000-0000-0000-0000-0000000000e3',2,'Другой Т.')$$,'неиспользованное имя меняется сразу');
-- Р9
select public.trainer_set_status('38500000-0000-0000-0000-0000000000e2',4,'inactive');
select is(pg_temp.opts(),array['Гио','Другой Т.','Новый Тренер','Оператор Лео'],'архивный не предлагается, хотя есть в расписании');
select is((pg_temp.card('38500000-0000-0000-0000-0000000000e2')->>'slots')::int,1,'видно, что архивный остался в расписании');
reset role;
select results_eq('select * from training_log order by id','select * from before_log order by id','журнал не изменился');
select results_eq('select * from match_staff','select * from before_staff','штат матчей не изменился');

-- Р14–Р19: журнал
select pg_temp.as_user('38500000-0000-0000-0000-0000000000a1');
select is(public.tl_confirm('2026-10-05','U10','Групповая','17:00','18:00','Зал',array['Гио']),1,'первое подтверждение');
select is(public.tl_confirm('2026-10-05','U10','Групповая','17:00','18:00','Зал',array['Гио']),0,'повтор ничего не добавляет');
select is(public.tl_confirm('2026-10-05','U10','Групповая','17:00','18:00','Зал',array['Гио','Новый Тренер',' Новый Тренер ']),1,'второй тренер добавлен один раз');
select is((select count(*)::int from training_log where held_on='2026-10-05' and held),2,'две строки на двух тренеров');
select public.tl_set_held((select id from training_log where held_on='2026-10-05' and coach='Гио'),false);
select is(public.tl_confirm('2026-10-05','U10','Групповая','17:00','18:00','Зал',array['Гио','Новый Тренер']),0,'снятый тренер повторным подтверждением не возвращается');
select is(public.tl_add('2026-10-05','Гио','U10','Групповая','17:00','18:00','Зал'),
  (select id from training_log where held_on='2026-10-05' and coach='Гио'),'возврат снятого тренера: та же строка');
select is((select count(*)::int from training_log where held_on='2026-10-05'),2,'второй строки нет');
select throws_ok($$select public.tl_add('2026-10-05',' гио ','U10','Групповая','17:00','18:00','Зал')$$,'23505','coach already in','дважды один тренер не добавляется');
select is(public.tl_confirm('2026-10-05','U10','Групповая','19:00','20:00','Зал',array['Гио']),1,'другое время того же дня: другая тренировка');
select throws_ok($$insert into public.training_log(club_id,external_id,held_on,coach,group_label,kind,starts_at,held)
  values('38500000-0000-0000-0000-0000000000c1','dup','2026-10-05','Гио','U10','Групповая','17:00',true)$$,'23505','coach already in','дубль отклоняет сама база');
select lives_ok($$insert into public.training_log(club_id,external_id,held_on,coach,group_label,kind,starts_at,held)
  values('38500000-0000-0000-0000-0000000000c1','not-held','2026-10-05','Гио','U10','Групповая','17:00',false)$$,'непроведенная строка дублем не считается');
select throws_ok($$update public.training_log set held=true where external_id='not-held'$$,'23505','coach already in','дубль через отметку «проведена» тоже');
select lives_ok($$insert into public.training_log(club_id,external_id,held_on,coach,group_label,kind,starts_at,held)
  select club_id,external_id,held_on,coach,group_label,kind,starts_at,true from public.training_log where external_id='h1' limit 1
  on conflict (club_id,external_id) do update set location='Импорт'$$,'повторная запись с тем же ключом импорта проходит');
select lives_ok($$update public.training_log set location='Зал 2' where external_id='h2'$$,'обычная правка строки проходит');
select throws_ok($$select public.tl_add('2999-01-01','Гио','U10','Групповая','17:00','18:00',null)$$,'22023','date in the future','будущая дата');

select * from finish();
rollback;
