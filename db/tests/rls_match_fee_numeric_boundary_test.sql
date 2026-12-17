-- #887: finite cent amounts in existing operations; synthetic fixture data only.
begin;
create extension if not exists pgtap;
select plan(28);
insert into clubs (id,name) values ('00000000-0000-0000-0000-000088700c01','Fixture 887');
insert into users (id,telegram_id,display_name,club_id,is_admin) values
 ('00000000-0000-0000-0000-000088700a01',88701,'Администратор','00000000-0000-0000-0000-000088700c01',true);
insert into players (id,club_id,full_name) values
 ('00000000-0000-0000-0000-000088700d01','00000000-0000-0000-0000-000088700c01','Частичная оплата'),
 ('00000000-0000-0000-0000-000088700d02','00000000-0000-0000-0000-000088700c01','Сторно'),
 ('00000000-0000-0000-0000-000088700d03','00000000-0000-0000-0000-000088700c01','Нет платежей');
insert into matches (id,club_id,team,played_on,kind,lifecycle_status,starts_at,fee)
values ('00000000-0000-0000-0000-000088700001','00000000-0000-0000-0000-000088700c01','U9',current_date-1,'friendly','published',now()-interval '1 day',25);
insert into match_players (match_id,player_id,played)
select '00000000-0000-0000-0000-000088700001', id, true from players where club_id='00000000-0000-0000-0000-000088700c01';
insert into match_fees (match_id,player_id,amount)
select '00000000-0000-0000-0000-000088700001', id, 25 from players where club_id='00000000-0000-0000-0000-000088700c01';
insert into match_payments (id,match_id,player_id,amount,paid_on,cancels) values
 ('00000000-0000-0000-0000-000088700b01','00000000-0000-0000-0000-000088700001','00000000-0000-0000-0000-000088700d01',5,current_date,null),
 ('00000000-0000-0000-0000-000088700b02','00000000-0000-0000-0000-000088700001','00000000-0000-0000-0000-000088700d02',25,current_date,null),
 ('00000000-0000-0000-0000-000088700b03','00000000-0000-0000-0000-000088700001','00000000-0000-0000-0000-000088700d02',-25,current_date,'00000000-0000-0000-0000-000088700b02');

-- Synthetic pre-existing anomaly: restore triggers before invoking the behavior.
set local session_replication_role = replica;
insert into matches (id,club_id,team,played_on,kind,fee)
values ('00000000-0000-0000-0000-000088700002','00000000-0000-0000-0000-000088700c01','U9',current_date-1,'friendly','NaN');
set local session_replication_role = origin;
select set_config('role','authenticated',true);
select set_config('request.jwt.claims',json_build_object('sub','00000000-0000-0000-0000-000088700a01','role','authenticated')::text,true);
create function pg_temp.mk(a numeric) returns uuid language sql as $$
  select match_rsvp_create_draft('00000000-0000-0000-0000-000088700c01','friendly','U9','Проверка',now()+interval '5 days',null,null,null,null,a)
$$;
select throws_ok($$select pg_temp.mk('NaN'::numeric)$$,'22023','bad fee amount','NaN не создаёт черновик');
select throws_ok($$select pg_temp.mk('Infinity'::numeric)$$,'22023','bad fee amount','бесконечность не создаёт черновик');
select throws_ok($$select pg_temp.mk(99999999.995)$$,'22023','bad fee amount','переполнение после округления отклонено');
select throws_ok($$select pg_temp.mk(-0.001)$$,'22023','bad fee','незначительная отрицательная сумма не становится нулём');
create temp table drift as select pg_temp.mk(25.345) id;
select is((select fee from matches where id=(select id from drift)),25.35::numeric,'черновик хранит сумму в тетри');
select throws_ok($$select match_rsvp_update((select id from drift),'{"fee":"NaN"}')$$,'22023','bad fee amount','NaN не изменяет сумму');
select throws_ok($$select match_rsvp_update((select id from drift),'{"fee":"Infinity"}')$$,'22023','bad fee amount','бесконечность не изменяет сумму');
select throws_ok($$select match_rsvp_update((select id from drift),'{"fee":"пробел"}')$$,'22023','bad fee amount','некорректный ввод получает понятную ошибку');
select throws_ok($$select match_rsvp_update((select id from drift),'{"fee":99999999.995}')$$,'22023','bad fee amount','обновление учитывает границу после округления');
select is((select fee from matches where id=(select id from drift)),25.35::numeric,'отказ не меняет сумму');
select lives_ok($$select match_rsvp_update((select id from drift),'{"fee":14.995}')$$,'валидное округление при редактировании');
select is((select fee from matches where id=(select id from drift)),15.00::numeric,'новый канон округлён');
select lives_ok($$select match_rsvp_update((select id from drift),'{"fee":0}')$$,'честный ноль по-прежнему разрешен до начала');
select is((select fee from matches where id=(select id from drift)),0::numeric,'сохранён ноль');
select lives_ok($$select match_rsvp_update((select id from drift),'{"fee":null}')$$,'сумму можно очистить');
select is((select fee from matches where id=(select id from drift)),null::numeric,'null оставляет матч без суммы');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-000088700001',99999999.995)$$,'22023','bad fee amount','после старта переполнение округления также отклонено');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-000088700001',-5)$$,'22023','bad fee','после старта прежняя ошибка отрицательной суммы');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-000088700001','NaN')$$,'22023','bad fee amount','после старта нечисловая сумма получает отдельную ошибку');
select throws_ok($$select match_fee_set_started('00000000-0000-0000-0000-000088700001','Infinity')$$,'22023','bad fee amount','после старта бесконечность получает отдельную ошибку');
select is(match_fee_set_started('00000000-0000-0000-0000-000088700001',35.005),0,'сумма после старта меняется без лишних строк');
select is((select amount from match_fees where right(player_id::text,2)='01' and match_id='00000000-0000-0000-0000-000088700001'),25::numeric,'частично оплаченный взнос сохранён');
select is((select amount from match_fees where right(player_id::text,2)='02' and match_id='00000000-0000-0000-0000-000088700001'),25::numeric,'отменённая оплата всё равно защищает старую сумму');
select is((select amount from match_fees where right(player_id::text,2)='03' and match_id='00000000-0000-0000-0000-000088700001'),35.01::numeric,'новая сумма применяется только к свободным от истории строкам');
select is((select count(*)::int from match_payments where match_id='00000000-0000-0000-0000-000088700001'),3,'журнал не переписывается');
select throws_ok($$update matches set fee='NaN' where id=(select id from drift)$$,'22023','bad fee amount','хранилище отклоняет новую нечисловую сумму');
select lives_ok($$update matches set opponent='Уточнение старой карточки' where id='00000000-0000-0000-0000-000088700002'$$,'посторонняя правка старой записи не блокируется');
select is((select fee::text from matches where id='00000000-0000-0000-0000-000088700002'),'NaN','старый импорт не исправляется автоматически');
select * from finish();
rollback;
