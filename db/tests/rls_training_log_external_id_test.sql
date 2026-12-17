-- #917 identity-only; synthetic direct/ordinary editorial and importer write paths.
begin;
create extension if not exists pgtap;
select plan(15);
insert into clubs (id,name) values
 ('91700000-0000-0000-0000-000000000c01','Клуб 917'),
 ('91700000-0000-0000-0000-000000000c02','Второй клуб');
insert into users (id,telegram_id,display_name,is_admin,club_id) values
 ('91700000-0000-0000-0000-000000000a01',91701,'Администратор',true,'91700000-0000-0000-0000-000000000c01'),
 ('91700000-0000-0000-0000-000000000a02',91702,'Не администратор',false,'91700000-0000-0000-0000-000000000c01');
insert into training_log (id,club_id,external_id,held_on,coach,group_label,kind,starts_at,ends_at,location)
values
 ('91700000-0000-0000-0000-000000000001','91700000-0000-0000-0000-000000000c01','legacy fixture|1',current_date-3,'Тренер 1','U9','Групповая','16:00','17:00','Зал'),
 ('91700000-0000-0000-0000-000000000002','91700000-0000-0000-0000-000000000c02','legacy fixture|1',current_date-3,'Другой тренер','U9','Групповая','16:00','17:00','Другой зал');
select set_config('role','authenticated',true);
select set_config('request.jwt.claims',json_build_object('sub','91700000-0000-0000-0000-000000000a01','role','authenticated')::text,true);
select lives_ok($$select tl_replace_coach('91700000-0000-0000-0000-000000000001','Новый тренер')$$,'законная замена тренера');
select is((select coach from training_log where id='91700000-0000-0000-0000-000000000001'),'Новый тренер','имя обновлено');
select is((select external_id from training_log where id='91700000-0000-0000-0000-000000000001'),'legacy fixture|1','ключ не меняется вместе с именем');
select is(tl_edit_session(current_date-3,'U9','16:00','16:30','18:00','Новый зал'),1,'0300 сохраняет клубную границу при редактировании');
select is((select starts_at from training_log where id='91700000-0000-0000-0000-000000000001'),'16:30'::time,'время обновлено');
select is((select external_id from training_log where id='91700000-0000-0000-0000-000000000001'),'legacy fixture|1','ключ сохраняется при изменении времени');
update training_log set group_label='U10' where id='91700000-0000-0000-0000-000000000001';
select is((select array[group_label, external_id] from training_log where id='91700000-0000-0000-0000-000000000001'),array['U10','legacy fixture|1'],'правка метки группы не меняет ключ');
select lives_ok($$select tl_set_held('91700000-0000-0000-0000-000000000001',false)$$,'статус можно снять');
select is((select external_id from training_log where id='91700000-0000-0000-0000-000000000001'),'legacy fixture|1','статус не меняет ключ');
select throws_ok($$update training_log set external_id='renamed key' where id='91700000-0000-0000-0000-000000000001'$$,'55000','training log external_id is immutable','существующий ключ нельзя переписать');
select lives_ok($$select tl_add(current_date-3,'Новый тренер','U11','Групповая','12:00','13:00','Зал',true)$$,'новая строка получает обычный ключ');
select set_config('request.jwt.claims',json_build_object('sub','91700000-0000-0000-0000-000000000a02','role','authenticated')::text,true);
select throws_ok($$select tl_replace_coach('91700000-0000-0000-0000-000000000001','Недопустимое имя')$$,'42501','forbidden','роль замены не расширена');
reset role;
set local role service_role;
select lives_ok($$insert into training_log (club_id,external_id,held_on,coach,group_label,kind,location)
values ('91700000-0000-0000-0000-000000000c01','legacy fixture|1',current_date-3,'Новый тренер','U9','Групповая','Зал из импорта')
on conflict (club_id,external_id) do update set external_id=excluded.external_id, location=excluded.location$$,'импорт с тем же ключом может обновить метаданные');
select is((select location from training_log where id='91700000-0000-0000-0000-000000000001'),'Зал из импорта','импорт обновил прежнюю строку без смены UUID');
select is((select location from training_log where id='91700000-0000-0000-0000-000000000002'),'Другой зал','другой клуб с тем же ключом не затронут');
select * from finish();
rollback;
