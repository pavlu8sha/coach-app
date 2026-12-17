-- #1022: no inferred opportunities after a known departure; preserve explicit holds.
begin;
create extension if not exists pgtap;
select plan(10);
create function fixture1022(n int) returns uuid language sql immutable as $$select ('00000000-0000-0000-0000-0000000314' || lpad(n::text,2,'0'))::uuid$$;
insert into clubs(id,name) values (fixture1022(1),'Club 1022');
insert into users(id,telegram_id,display_name,is_admin) values (fixture1022(2),1031402,'Admin',true);
insert into groups(id,club_id,name) values (fixture1022(3),fixture1022(1),'A'),(fixture1022(4),fixture1022(1),'B');
insert into players(id,club_id,group_id,full_name,status,joined_on,ends_on) values
 (fixture1022(10),fixture1022(1),fixture1022(3),'Anchor','active','2026-01-01',null),
 (fixture1022(11),fixture1022(1),fixture1022(3),'Dated','inactive','2026-01-01','2026-02-02'),
 (fixture1022(12),fixture1022(1),fixture1022(3),'Legacy','inactive','2026-01-01','2026-02-02'),
 (fixture1022(13),fixture1022(1),fixture1022(3),'Unknown','inactive','2026-01-01',null),
 (fixture1022(14),fixture1022(1),fixture1022(3),'Paused','paused','2026-01-01',null),
 (fixture1022(15),fixture1022(1),fixture1022(4),'Moved and returned','active','2026-01-01',null),
 (fixture1022(16),fixture1022(1),fixture1022(3),'Unknown no marks','inactive','2026-01-01',null),
 (fixture1022(17),fixture1022(1),fixture1022(3),'Explicit present','inactive','2026-01-01','2026-02-02');
delete from player_group_history where player_id between fixture1022(10) and fixture1022(17);
insert into player_group_history(player_id,group_id,valid_from,valid_to)
 select fixture1022(n),fixture1022(3),'2026-01-01',case when n=15 then '2026-02-02'::date end from generate_series(10,17) n;
insert into player_group_history(player_id,group_id,valid_from) values (fixture1022(15),fixture1022(4),'2026-02-02');
insert into player_status_log(player_id,status,on_date) values
 (fixture1022(11),'inactive','2026-02-02'),(fixture1022(14),'paused','2026-02-02'),
 (fixture1022(15),'inactive','2026-02-03'),(fixture1022(15),'active','2026-02-04'),
 (fixture1022(17),'inactive','2026-02-02');
insert into sessions(id,group_id,starts_at,source_key)
 select fixture1022(20+n),fixture1022(3),'2026-02-01 18:00+04'::timestamptz + n * interval '1 day','1022-A-'||n from generate_series(0,3) n
 union all select fixture1022(30+n),fixture1022(4),'2026-02-01 18:00+04'::timestamptz + n * interval '1 day','1022-B-'||n from generate_series(0,3) n;
insert into attendance(session_id,player_id,status)
 select fixture1022(n),fixture1022(10),'present' from unnest(array[20,21,22,30,31,32,33]) n;
insert into attendance(session_id,player_id,status) values
 (fixture1022(21),fixture1022(11),'absent'),(fixture1022(20),fixture1022(13),'absent'),
 (fixture1022(20),fixture1022(14),'present'),(fixture1022(22),fixture1022(17),'present');
select set_config('request.jwt.claims',json_build_object('sub',fixture1022(2),'role','authenticated')::text,true);
set local role authenticated;
select is((select total from attendance_stats('2026-02-01','2026-02-04') where player_id=fixture1022(11)),1,'logged exit excludes day of departure even with non-present mark');
select is((select total from attendance_stats('2026-02-01','2026-02-04') where player_id=fixture1022(12)),2,'legacy ends_on includes date, even without marks');
select is((select total from attendance_stats('2026-02-01','2026-02-04') where player_id=fixture1022(13)),1,'unknown exit preserves marked day only');
select is((select attended from attendance_stats('2026-02-01','2026-02-04') where player_id=fixture1022(13)),0,'explicit absence does not enter numerator');
select is((select total from attendance_stats('2026-02-01','2026-02-04') where player_id=fixture1022(14)),3,'known pause does not become exit, 0287 accounting retained');
select is((select total from attendance_stats('2026-02-01','2026-02-04') where player_id=fixture1022(15) and group_id=fixture1022(3)),1,'old group stops on transfer');
select is((select total from attendance_stats('2026-02-01','2026-02-04') where player_id=fixture1022(15) and group_id=fixture1022(4)),2,'new group excludes exited day and includes return');
select is((select count(*)::int from attendance_stats('2026-02-01','2026-02-04') where player_id=fixture1022(16)),0,'unknown exit no marks means no guessed opportunities');
select is((select array[attended,total,sessions] from attendance_stats('2026-02-01','2026-02-04') where player_id=fixture1022(17)),array[1,2,3],'explicit present survives on held session; counts stay independent');
select is((select count(*)::int from attendance_stats('2026-02-04','2026-02-04') where group_id=fixture1022(3)),0,'unheld training still excluded');
select * from finish();
rollback;
