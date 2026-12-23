-- pgTAP: основа изоляции клубов (#1236 этап 3а, миграция 0363, docs/CLUB_ISOLATION_BASE_ACCEPTANCE.md, И1–И8).
-- Прямые запросы authenticated к таблицам: админ клуба Б не видит и не меняет строки клуба А. Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13630000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language plpgsql as $$
begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true);
end $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role','postgres',true);
  perform set_config('request.jwt.claims','',true);
end $$;

-- Два клуба: А (uid 1) и Б (uid 2). Админы: 11 (А), 12 (Б). Пользователь 13 без клуба.
select not exists (select 1 from clubs) as empty \gset
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А');
insert into users(id,telegram_id) values (pg_temp.uid(14), 1363014);
select case when :'empty'::boolean then is((select club_id from users where id = pg_temp.uid(14)), pg_temp.uid(1), 'И5: клуб в базе один — новый пользователь получает его')
  else skip('в базе уже есть клубы', 1) end;
insert into clubs(id,name) values (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin) values
  (pg_temp.uid(11), 1363011, pg_temp.uid(1), true),
  (pg_temp.uid(12), 1363012, pg_temp.uid(2), true),
  (pg_temp.uid(13), 1363013, null, true);
select is((select club_id from users where id = pg_temp.uid(13)), null, 'И5: при двух клубах новый пользователь без клуба остается без клуба');

insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'А-группа'), (pg_temp.uid(22),pg_temp.uid(2),'Б-группа');
insert into players(id,club_id,full_name,group_id) values (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',pg_temp.uid(21)), (pg_temp.uid(32),pg_temp.uid(2),'Игрок Б',pg_temp.uid(22));
insert into sessions(id,group_id,starts_at) values (pg_temp.uid(41),pg_temp.uid(21),'2026-12-01 10:00+04'), (pg_temp.uid(42),pg_temp.uid(22),'2026-12-01 10:00+04');
insert into payments(id,player_id,amount,paid_on) values (pg_temp.uid(51),pg_temp.uid(31),100,'2026-12-01'), (pg_temp.uid(52),pg_temp.uid(32),100,'2026-12-01');
insert into camps(id,club_id,name,starts_on,ends_on) values (pg_temp.uid(61),pg_temp.uid(1),'Сбор А','2027-01-02','2027-01-08'), (pg_temp.uid(62),pg_temp.uid(2),'Сбор Б','2027-01-02','2027-01-08');
insert into camp_participants(camp_id,player_id) values (pg_temp.uid(61),pg_temp.uid(31)), (pg_temp.uid(62),pg_temp.uid(32));
insert into matches(id,club_id,played_on,team) values (pg_temp.uid(71),pg_temp.uid(1),'2026-12-05','U10'), (pg_temp.uid(72),pg_temp.uid(2),'2026-12-05','U10');
insert into match_players(match_id,player_id) values (pg_temp.uid(71),pg_temp.uid(31)), (pg_temp.uid(72),pg_temp.uid(32));
insert into equipment_orders(id,club_id,player_id) values (pg_temp.uid(81),pg_temp.uid(1),pg_temp.uid(31)), (pg_temp.uid(82),pg_temp.uid(2),pg_temp.uid(32));
insert into club_events(id,club_id,name,starts_on,base_price) values (pg_temp.uid(91),pg_temp.uid(1),'Событие А','2027-02-01',10), (pg_temp.uid(92),pg_temp.uid(2),'Событие Б','2027-02-01',10);
insert into club_event_participants(event_id,player_id) values (pg_temp.uid(91),pg_temp.uid(31)), (pg_temp.uid(92),pg_temp.uid(32));
insert into club_settings(club_id,key,value) values (pg_temp.uid(1),'t.iso','a'), (pg_temp.uid(2),'t.iso','b');

-- Сколько строк клуба А видит вошедший n (по каждой ветке связи).
create function pg_temp.seen_a() returns text language sql as $$
  select concat_ws(',',
    (select count(*) from public.clubs where id = pg_temp.uid(1)),
    (select count(*) from public.users where id = pg_temp.uid(11)),
    (select count(*) from public.groups where id = pg_temp.uid(21)),
    (select count(*) from public.players where id = pg_temp.uid(31)),
    (select count(*) from public.sessions where id = pg_temp.uid(41)),
    (select count(*) from public.payments where id = pg_temp.uid(51)),
    (select count(*) from public.camps where id = pg_temp.uid(61)),
    (select count(*) from public.camp_participants where camp_id = pg_temp.uid(61)),
    (select count(*) from public.matches where id = pg_temp.uid(71)),
    (select count(*) from public.match_players where match_id = pg_temp.uid(71)),
    (select count(*) from public.equipment_orders where id = pg_temp.uid(81)),
    (select count(*) from public.club_events where id = pg_temp.uid(91)),
    (select count(*) from public.club_event_participants where event_id = pg_temp.uid(91)),
    (select count(*) from public.club_settings where club_id = pg_temp.uid(1) and key = 't.iso'))
$$;

select pg_temp.login(11);
select is(public.my_club(), pg_temp.uid(1), 'И1: my_club() админа А');
select ok(public.is_admin_of(pg_temp.uid(1)) and not public.is_admin_of(pg_temp.uid(2)), 'И2: is_admin_of только для своего клуба');
select is(pg_temp.seen_a(), '1,1,1,1,1,1,1,1,1,1,1,1,1,1', 'И3: админ А видит строки своего клуба во всех ветках');
select pg_temp.logout();

select pg_temp.login(12);
select is(public.my_club(), pg_temp.uid(2), 'И1: my_club() админа Б');
select is(pg_temp.seen_a(), '0,0,0,0,0,0,0,0,0,0,0,0,0,0', 'И3: админ Б не видит ни одной строки клуба А');
select is((select count(*)::int from public.players), 1, 'И3: админ Б видит только своего игрока');
update public.players set full_name = 'взлом' where id = pg_temp.uid(31);
update public.match_players set goals = 9 where match_id = pg_temp.uid(71);
delete from public.club_settings where club_id = pg_temp.uid(1);
select throws_ok($$ insert into public.payments(player_id,amount,paid_on) values (pg_temp.uid(31), 5, '2026-12-02') $$, '42501', null, 'И3: оплата игроку клуба А не вставляется');
select throws_ok($$ insert into public.groups(club_id,name) values (pg_temp.uid(1),'чужая') $$, '42501', null, 'И3: группа в клуб А не создается');
select throws_ok($$ update public.players set club_id = pg_temp.uid(1) where id = pg_temp.uid(32) $$, '42501', null, 'И3: своего игрока нельзя перенести в клуб А');
select pg_temp.logout();
select is((select full_name from players where id = pg_temp.uid(31)), 'Игрок А', 'И3: игрок клуба А не изменен');
select is((select coalesce(goals,0) from match_players where match_id = pg_temp.uid(71)), 0, 'И3: состав матча клуба А не изменен');
select is((select count(*)::int from club_settings where club_id = pg_temp.uid(1) and key = 't.iso'), 1, 'И3: настройка клуба А не удалена');

select pg_temp.login(13);
select is(public.my_club(), null, 'И4: без клуба при двух клубах my_club() = null');
select is((select count(*)::int from public.players), 0, 'И4: без клуба не видно ни одного игрока');
select is((select count(*)::int from public.clubs), 0, 'И4: без клуба не видно клубов');
select pg_temp.logout();

-- И8: страж — у каждой таблицы с грантом authenticated есть club_isolation, кроме общих таблиц платформы.
select is(
  (select coalesce(string_agg(c.relname, ' ' order by c.relname), '') from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and has_table_privilege('authenticated', c.oid, 'select')
      and c.relname not in ('consent_versions','consent_doc_versions','equipment_bundle_steps','club_photos')
      and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname
                       and p.policyname = 'club_isolation' and p.permissive = 'RESTRICTIVE')),
  '', 'И8: все таблицы клуба под ограничивающей политикой club_isolation');

select ok(public.club_of_player(pg_temp.uid(32)) = pg_temp.uid(2) and public.club_of_match(pg_temp.uid(71)) = pg_temp.uid(1), 'И3: club_of_* находят клуб родителя');

select * from finish();
rollback;
