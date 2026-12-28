set local timezone='Asia/Tbilisi';
create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('14291000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1429111,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1429112,pg_temp.uid(2),true,'Админ Б'),
  (pg_temp.uid(13),1429113,pg_temp.uid(1),false,'Тренер А'), (pg_temp.uid(14),1429114,pg_temp.uid(2),false,'Тренер Б');
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10'), (pg_temp.uid(22),pg_temp.uid(2),'U10');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(13),pg_temp.uid(21)), (pg_temp.uid(14),pg_temp.uid(22));
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',pg_temp.uid(21),'active'), (pg_temp.uid(33),pg_temp.uid(1),'Игрок А2',pg_temp.uid(21),'active'),
  (pg_temp.uid(32),pg_temp.uid(2),'Игрок Б',pg_temp.uid(22),'active');
-- Тренировка А (51) сегодня: гость А2 (не оплачен), визит за плату игрока А.
insert into sessions(id,group_id,starts_at,source_key) values (pg_temp.uid(51),pg_temp.uid(21),date_trunc('day', now()) + interval '9 hours','ISO1429|A');
insert into session_guests(session_id,player_id,amount) values (pg_temp.uid(51),pg_temp.uid(33),20);
insert into own_visits(session_id,player_id,amount) values (pg_temp.uid(51),pg_temp.uid(31),15);
insert into individual_sessions(id,club_id,external_id,starts_at,topic) values (pg_temp.uid(41),pg_temp.uid(1),'iso-ind-1429','2099-03-02 18:00','Дриблинг');
insert into individual_bookings(session_id,player_id,amount) values (pg_temp.uid(41),pg_temp.uid(31),40);
insert into extra_sessions(id,club_id,starts_on,amount,place) values (pg_temp.uid(42),pg_temp.uid(1),'2099-03-03',25,'Исани');
insert into extra_bookings(session_id,player_id) values (pg_temp.uid(42),pg_temp.uid(31));
