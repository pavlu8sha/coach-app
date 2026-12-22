-- #1019: отмена не скрывается тренировкой другого подтверждённого негруппового слота.
begin;
create extension if not exists pgtap;
select plan(12);

create function pc_test_id(n int) returns uuid language sql immutable as
$$ select ('00000000-0000-0000-0000-' || lpad(to_hex(1019000+n), 12, '0'))::uuid $$;
create function pc_test_user(n int) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pc_test_id(n), 'role', 'authenticated')::text, true);
end $$;
grant execute on function pc_test_id(int), pc_test_user(int) to authenticated;

insert into clubs (id,name) values (pc_test_id(1),'Тест #1019'), (pc_test_id(2),'Другой клуб #1019');
insert into groups (id,club_id,name) values (pc_test_id(3),pc_test_id(1),'U9-1019'), (pc_test_id(4),pc_test_id(2),'U9-1019');
insert into users(id,telegram_id,display_name,club_id,is_admin) values
  (pc_test_id(10),101910,'Админ',pc_test_id(1),true),
  (pc_test_id(11),101911,'Родитель А',pc_test_id(1),false),
  (pc_test_id(12),101912,'Родитель Б',pc_test_id(2),false);
insert into players(id,club_id,group_id,full_name) values (pc_test_id(20),pc_test_id(1),pc_test_id(3),'Игрок А');
insert into player_guardians(player_id,user_id,consent_version,consent_given_at) values (pc_test_id(20),pc_test_id(11),'test',now());
-- 2099-11-07 — суббота; модель даты расписания та же, что в базовом тесте 0280.
insert into weekly_schedule(id,group_id,weekday,starts_at,kind) values
  (pc_test_id(31),pc_test_id(3),6,'17:00','Групповая'),
  (pc_test_id(32),pc_test_id(3),6,'20:00','Вратарская'),
  (pc_test_id(33),pc_test_id(3),6,'21:00','Индивидуальная'),
  (pc_test_id(34),pc_test_id(4),6,'22:00','Вратарская');

select pc_test_user(10);
select schedule_day_change_set(pc_test_id(3),'2099-11-07',pc_test_id(31),null,null,null,true,null,false);
reset role;
create function pc_cancel_count() returns bigint language sql stable as $$
  select count(*) from parent_calendar(pc_test_id(20),'2099-11-07','2099-11-07')
  where event_id = 'schedule:' || pc_test_id(31) || ':2099-11-07' and event_status = 'cancelled'
$$;
grant execute on function pc_cancel_count() to authenticated;

select pc_test_user(11);
select is(pc_cancel_count(), 1::bigint, 'отмена видна без журнала (контроль)');
reset role;
insert into training_log(id,club_id,external_id,held_on,coach,group_label,kind,starts_at,held)
  values (pc_test_id(40),pc_test_id(1),'PC-1019', '2099-11-07','Тренер','U9-1019','Вратарская','20:00',true);
select pc_test_user(11);
select is(pc_cancel_count(), 1::bigint, 'другой слот: отмена 17:00 не скрыта проведённой вратарской в 20:00');
select is((select count(*) from parent_calendar(pc_test_id(20),'2099-11-07','2099-11-07') where event_type = 'training' and event_time = '20:00'),
  1::bigint, 'другой слот в 20:00 показан один раз');
select is((select event_status from parent_calendar(pc_test_id(20),'2099-11-07','2099-11-07') where event_time = '20:00'),
  'past', 'другой слот берётся из журнала как проведённый');
reset role;

update training_log set kind='Индивидуальная', starts_at='21:00' where id=pc_test_id(40);
select pc_test_user(11);
select is(pc_cancel_count(), 1::bigint, 'проведённая индивидуальная в другом подтверждённом слоте также не скрывает отмену');
reset role;
update training_log set starts_at='17:00' where id=pc_test_id(40);
select pc_test_user(11);
select is(pc_cancel_count(), 0::bigint, 'то же время: прежнее поведение, противоречащего дубля отмены нет');
reset role;
update training_log set starts_at=null where id=pc_test_id(40);
select pc_test_user(11);
select is(pc_cancel_count(), 0::bigint, 'неизвестное время: прежнее поведение');
reset role;
update training_log set kind='Вратарская', starts_at='22:00' where id=pc_test_id(40);
select pc_test_user(11);
select is(pc_cancel_count(), 0::bigint, 'слот другой группы/клуба не подтверждает отдельное занятие');
reset role;
update training_log set kind='Групповая', starts_at='20:00' where id=pc_test_id(40);
select pc_test_user(11);
select is(pc_cancel_count(), 0::bigint, 'неоднозначный групповой журнал с другим временем: прежнее поведение');
reset role;
update training_log set kind='Вратарская' where id=pc_test_id(40);
insert into training_log(id,club_id,external_id,held_on,coach,group_label,kind,starts_at,held)
  values (pc_test_id(41),pc_test_id(1),'PC-1019-SAME', '2099-11-07','Тренер','U9-1019','Групповая','17:00',true);
select pc_test_user(11);
select is(pc_cancel_count(), 0::bigint, 'подтверждённая отдельная запись не отменяет подавление записью того же слота');
select pc_test_user(12);
select throws_ok($$select pc_cancel_count()$$, '42501', 'forbidden', 'другая семья не получает доступ');
reset role;
update player_guardians set consent_revoked_at = now() where player_id=pc_test_id(20);
select pc_test_user(11);
select throws_ok($$select pc_cancel_count()$$, '42501', 'forbidden', 'после отзыва согласия календарь закрыт');
reset role;

select * from finish();
rollback;
