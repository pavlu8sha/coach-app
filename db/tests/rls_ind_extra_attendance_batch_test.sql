-- #700 PR-1: role, conflict, retry and atomic failure on synthetic fixtures.
begin;
create extension if not exists pgtap;
select plan(20);
insert into clubs (id,name) values
 ('70000000-0000-0000-0000-000000000c01','Клуб 700'),('70000000-0000-0000-0000-000000000c02','Другой клуб');
insert into users (id,telegram_id,display_name,club_id,is_admin) values
 ('70000000-0000-0000-0000-000000000a01',70001,'Админ','70000000-0000-0000-0000-000000000c01',true),
 ('70000000-0000-0000-0000-000000000a02',70002,'Не тренер','70000000-0000-0000-0000-000000000c01',false),
 ('70000000-0000-0000-0000-000000000a03',70003,'Чужой админ','70000000-0000-0000-0000-000000000c02',true);
insert into players (id,club_id,full_name) values
 ('70000000-0000-0000-0000-000000000d01','70000000-0000-0000-0000-000000000c01','Игрок A'),
 ('70000000-0000-0000-0000-000000000d02','70000000-0000-0000-0000-000000000c01','Игрок B');
insert into individual_sessions (id,club_id,external_id,starts_at) values
 ('70000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000c01','test-700',(now() at time zone 'Asia/Tbilisi') - interval '3 days');
insert into extra_sessions (id,club_id,starts_on,amount) values
 ('70000000-0000-0000-0000-000000000002','70000000-0000-0000-0000-000000000c01',current_date-3,15);
insert into individual_bookings (session_id,player_id,amount)
select '70000000-0000-0000-0000-000000000001', id, 50 from players where club_id='70000000-0000-0000-0000-000000000c01';
insert into extra_bookings (session_id,player_id)
select '70000000-0000-0000-0000-000000000002', id from players where club_id='70000000-0000-0000-0000-000000000c01';
create function test_700_second_write_fails() returns trigger language plpgsql as $$
begin
  if new.player_id='70000000-0000-0000-0000-000000000d02' and new.attended then raise exception 'synthetic mark failure'; end if;
  return new;
end $$;
create trigger z_test_700_second_write_fails before update of attended on individual_bookings
for each row execute function test_700_second_write_fails();
create function pg_temp.marks(kind text, s uuid, was boolean) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('player_id',m.player_id,'version',m.version,'was',was))
   from training_attendance_snapshot(kind,s) m
$$;
select set_config('role','authenticated',true);
select set_config('request.jwt.claims',json_build_object('sub','70000000-0000-0000-0000-000000000a01','role','authenticated')::text,true);
select is((select count(*)::int from training_attendance_snapshot('ind','70000000-0000-0000-0000-000000000001')),2,'свой состав доступен');
create temp table op700 as select pg_temp.marks('ind','70000000-0000-0000-0000-000000000001',true) marks;
select throws_ok($$select training_attendance_save_batch('ind','70000000-0000-0000-0000-000000000001',(select marks from op700))$$,'P0001','synthetic mark failure','ошибка второго setter отклоняет пакет');
select is((select count(*)::int from training_attendance_snapshot('ind','70000000-0000-0000-0000-000000000001') where attended is not null),0,'первая отметка откатилась');
select is(pg_temp.marks('ind','70000000-0000-0000-0000-000000000001',true),(select marks from op700),'версии тоже не изменились');
reset role;
drop trigger z_test_700_second_write_fails on individual_bookings;
select set_config('role','authenticated',true);
select is((select count(*)::int from training_attendance_save_batch('ind','70000000-0000-0000-0000-000000000001',(select marks from op700)) where attended),2,'полный пакет сохраняет обе отметки');
select throws_ok($$select training_attendance_save_batch('ind','70000000-0000-0000-0000-000000000001',(select marks from op700))$$,'40001','attendance snapshot conflict','повтор старого снимка не пишет снова');
select lives_ok($$select ind_set_attended('70000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000d01',false)$$,'существующая одиночная отметка доступна');
select lives_ok($$select ind_set_attended('70000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000d01',null)$$,'существующая очистка доступна');
select throws_ok($$select training_attendance_save_batch('ind','70000000-0000-0000-0000-000000000001',(select marks from op700))$$,'40001','attendance snapshot conflict','A→B→A не восстанавливает старую версию');
select is((select count(*)::int from training_attendance_snapshot('ind','70000000-0000-0000-0000-000000000001') where attended),1,'другая актуальная отметка сохранена');
select is((select count(*)::int from training_attendance_save_batch('extra','70000000-0000-0000-0000-000000000002',pg_temp.marks('extra','70000000-0000-0000-0000-000000000002',false)) where attended is false),2,'дополнительное занятие использует ту же транзакцию');
select throws_ok($$select training_attendance_save_batch('extra','70000000-0000-0000-0000-000000000002','[{"player_id":"70000000-0000-0000-0000-000000000d01","version":null,"was":true},{"player_id":"70000000-0000-0000-0000-000000000d01","version":null,"was":false}]')$$,'22023','invalid attendance batch','дубликат состава отвергается');
select throws_ok($$select training_attendance_save_batch('extra','70000000-0000-0000-0000-000000000002','[{"player_id":null,"version":null,"was":true}]')$$,'22023','invalid attendance batch','некорректный пакет отвергается');
select is((select count(*)::int from training_attendance_snapshot('extra','70000000-0000-0000-0000-000000000002') where attended is false),2,'после неверного пакета изменения отсутствуют');
select set_config('request.jwt.claims',json_build_object('sub','70000000-0000-0000-0000-000000000a02','role','authenticated')::text,true);
select throws_ok($$select training_attendance_snapshot('ind','70000000-0000-0000-0000-000000000001')$$,'42501','forbidden','без прав отметки не выдаются');
select throws_ok($$select training_attendance_save_batch('ind','70000000-0000-0000-0000-000000000001','[]')$$,'42501','forbidden','без прав пакет не принимается');
select set_config('request.jwt.claims',json_build_object('sub','70000000-0000-0000-0000-000000000a03','role','authenticated')::text,true);
select throws_ok($$select training_attendance_snapshot('extra','70000000-0000-0000-0000-000000000002')$$,'P0002','session not found','другой клуб не читает состав');
select throws_ok($$select training_attendance_save_batch('extra','70000000-0000-0000-0000-000000000002','[]')$$,'P0002','session not found','другой клуб не меняет отметки');
reset role;
select ok(not has_function_privilege('anon','training_attendance_snapshot(text,uuid)','execute'),'анонимный снимок невозможен');
select ok(not has_function_privilege('anon','training_attendance_save_batch(text,uuid,jsonb)','execute'),'анонимная запись невозможна');
select * from finish();
rollback;
