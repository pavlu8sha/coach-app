create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('14290000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б); тренеры 13 (А), 14 (Б).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin) values
  (pg_temp.uid(11),1429011,pg_temp.uid(1),true), (pg_temp.uid(12),1429012,pg_temp.uid(2),true),
  (pg_temp.uid(13),1429013,pg_temp.uid(1),false), (pg_temp.uid(14),1429014,pg_temp.uid(2),false);
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10 А'), (pg_temp.uid(22),pg_temp.uid(2),'U10 Б');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(13),pg_temp.uid(21)), (pg_temp.uid(14),pg_temp.uid(22));
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',pg_temp.uid(21),'active'), (pg_temp.uid(32),pg_temp.uid(2),'Игрок Б',pg_temp.uid(22),'active');
insert into matches(id,club_id,played_on,team,kind,lifecycle_status,goals_for,goals_against) values
  (pg_temp.uid(71),pg_temp.uid(1),'2026-12-05','U10','friendly','legacy',1,0), (pg_temp.uid(72),pg_temp.uid(2),'2026-12-05','U10','friendly','legacy',2,0);
insert into match_players(match_id,player_id) values (pg_temp.uid(71),pg_temp.uid(31)), (pg_temp.uid(72),pg_temp.uid(32));
insert into tournaments(id,club_id,team,kind,name,fee,starts_on) values (pg_temp.uid(41),pg_temp.uid(1),'U10','cup','Кубок А',100,'2026-12-20');
insert into tournament_fees(tournament_id,player_id,amount) values (pg_temp.uid(41),pg_temp.uid(31),100);
insert into tournament_payments(id,tournament_id,player_id,amount,paid_on,method) values (pg_temp.uid(82),pg_temp.uid(41),pg_temp.uid(31),30,current_date,'Наличные');
insert into camps(id,club_id,name,starts_on,ends_on,booking_fee,capacity,active) values
  (pg_temp.uid(41),pg_temp.uid(1),'Сбор А','2099-07-01','2099-07-10',100,10,true),
  (pg_temp.uid(42),pg_temp.uid(2),'Сбор Б','2099-07-01','2099-07-10',100,10,true);
insert into camp_tariffs(id,camp_id,name,price) values (pg_temp.uid(51),pg_temp.uid(41),'Футболист',1000), (pg_temp.uid(52),pg_temp.uid(42),'Футболист',1000);
insert into camp_participants(id,camp_id,player_id,tariff_id,amount,status) values
  (pg_temp.uid(61),pg_temp.uid(41),pg_temp.uid(31),pg_temp.uid(51),1000,'registered');
insert into camp_payments(id,camp_id,participant_id,player_id,amount,paid_on,kind,method) values
  (pg_temp.uid(83),pg_temp.uid(41),pg_temp.uid(61),pg_temp.uid(31),300,current_date,'payment','Наличные');
insert into match_fees(match_id,player_id,amount) values (pg_temp.uid(71),pg_temp.uid(31),30), (pg_temp.uid(72),pg_temp.uid(32),30);
insert into match_payments(id,match_id,player_id,amount,paid_on,method) values (pg_temp.uid(81),pg_temp.uid(71),pg_temp.uid(31),10,'2026-12-05','Наличные');
