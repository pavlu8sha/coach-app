-- pgTAP: функции турниров сверяют клуб турнира (#1236 этап 3д, #772, docs/CLUB_ISOLATION_EVENTS_ACCEPTANCE.md, Т1–Т7).
-- Администратор и тренер клуба Б получают 42501 на турнире клуба А; свой клуб работает. Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13700000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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

-- Клубы А (1) и Б (2); админы 11 (А), 12 (Б); тренеры 13 (А), 14 (Б).
insert into clubs(id,name) values (pg_temp.uid(1),'Клуб А'), (pg_temp.uid(2),'Клуб Б');
insert into users(id,telegram_id,club_id,is_admin,display_name) values
  (pg_temp.uid(11),1370011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1370012,pg_temp.uid(2),true,'Админ Б'),
  (pg_temp.uid(13),1370013,pg_temp.uid(1),false,'Тренер А'), (pg_temp.uid(14),1370014,pg_temp.uid(2),false,'Тренер Б');
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10'), (pg_temp.uid(22),pg_temp.uid(2),'U10');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(13),pg_temp.uid(21)), (pg_temp.uid(14),pg_temp.uid(22));
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',pg_temp.uid(21),'active'), (pg_temp.uid(33),pg_temp.uid(1),'Игрок А2',pg_temp.uid(21),'active');
-- Турнир клуба А (41) со взносом и оплатой; матч клуба А (51) без турнира.
insert into tournaments(id,club_id,team,kind,name,fee,starts_on) values (pg_temp.uid(41),pg_temp.uid(1),'U10','cup','Кубок А',100,'2026-12-20');
insert into tournament_fees(tournament_id,player_id,amount) values (pg_temp.uid(41),pg_temp.uid(31),100);
insert into tournament_payments(id,tournament_id,player_id,amount,paid_on,method) values (pg_temp.uid(81),pg_temp.uid(41),pg_temp.uid(31),30,'2026-12-01','Наличные');
insert into matches(id,club_id,played_on,team,kind) values (pg_temp.uid(51),pg_temp.uid(1),'2026-12-05','U10','friendly');

create temp table foreign_calls(label text, q text, admin_only boolean) on commit drop;
grant all on foreign_calls to authenticated;
insert into foreign_calls values
  ('состав',            format('select * from public.event_roster(%L)', pg_temp.uid(41)), false),
  ('добавить в состав', format('select public.event_roster_add(%L, array[%L]::uuid[])', pg_temp.uid(41), pg_temp.uid(33)), false),
  ('убрать из состава', format('select public.event_roster_remove(%L, %L)', pg_temp.uid(41), pg_temp.uid(31)), false),
  ('игра турнира',      format('select public.event_add_game(%L, current_date, %L)', pg_temp.uid(41), 'Соперник'), false),
  ('взнос',             format('select public.event_set_fee(%L, 999)', pg_temp.uid(41)), false),
  ('взносы',            format('select * from public.event_fees(%L)', pg_temp.uid(41)), false),
  ('платежи',           format('select * from public.event_payments(%L)', pg_temp.uid(41)), false),
  ('оплата',            format('select public.event_pay(%L, array[%L]::uuid[], 5, current_date, %L, null)', pg_temp.uid(41), pg_temp.uid(31), 'Наличные'), false),
  ('оплата с ключом',   format('select public.event_pay_req(gen_random_uuid(), %L, array[%L]::uuid[], 5, current_date, %L, null)', pg_temp.uid(41), pg_temp.uid(31), 'Наличные'), false),
  ('отмена оплаты',     format('select public.event_cancel_payment(%L)', pg_temp.uid(81)), false),
  ('статус',            format('select public.event_set_status(%L, %L)', pg_temp.uid(41), 'finished'), false),
  ('скидка',            format('select public.event_discount(%L, %L, 0, %L)', pg_temp.uid(41), pg_temp.uid(31), 'скидка'), false),
  ('отмена турнира',    format('select public.event_cancel(%L, %L)', pg_temp.uid(41), 'дождь'), false),
  ('возврат турнира',   format('select public.event_restore(%L)', pg_temp.uid(41)), false),
  ('удаление турнира',  format('select public.event_delete(%L)', pg_temp.uid(41)), false),
  ('команда матча',     format('select public.set_match_team_group(%L, %L, true)', pg_temp.uid(51), pg_temp.uid(21)), false),
  ('копия состава',     format('select public.event_create(%L, %L, %L, current_date, 0, %L)', 'cup', 'U10', 'Копия', pg_temp.uid(41)), true);

-- Т1–Т5: администратор клуба Б.
select pg_temp.login(12);
select throws_ok(q, '42501', null, 'админ Б: '||label||' — турнир клуба А закрыт') from foreign_calls order by label;
select is((select count(*)::int from public.event_list() x where x.id = pg_temp.uid(41)), 0, 'Т3: админ Б не видит турнир А в списке');
select lives_ok(format('select public.event_create(%L, %L, %L, %L, 50, null)', 'festival', 'U10', 'Фестиваль Б', '2026-12-25'), 'админ Б: создаёт свой турнир');
select pg_temp.logout();
select is((select club_id from tournaments where name = 'Фестиваль Б'), pg_temp.uid(2), 'Т4: турнир Б в клубе Б (группа U10 есть в обоих клубах)');

-- Т1: тренер клуба Б (функции под event_assert_staff и проверкой тренера).
select pg_temp.login(14);
select throws_ok(q, '42501', null, 'тренер Б: '||label||' — турнир клуба А закрыт') from foreign_calls
 where label in ('состав', 'добавить в состав', 'убрать из состава', 'игра турнира', 'команда матча') order by label;
select is((select count(*)::int from public.event_list() x where x.id = pg_temp.uid(41)), 0, 'Т3: тренер Б не видит турнир А в списке');
select pg_temp.logout();

-- Данные клуба А не изменились.
select is((select fee from tournaments where id = pg_temp.uid(41)), 100::numeric, 'взнос турнира А прежний');
select is((select status from tournaments where id = pg_temp.uid(41)), 'active', 'турнир А не отменён и не завершён');
select is((select count(*)::int from tournament_fees where tournament_id = pg_temp.uid(41)), 1, 'состав турнира А прежний');
select is((select count(*)::int from tournament_payments where tournament_id = pg_temp.uid(41)), 1, 'платежи турнира А прежние');
select is((select count(*)::int from matches where tournament_id = pg_temp.uid(41)), 0, 'игр в турнире А не добавлено');

-- Т6: свой клуб работает.
select pg_temp.login(11);
select is((select count(*)::int from public.event_fees(pg_temp.uid(41))), 1, 'админ А: взносы своего турнира');
select is((select count(*)::int from public.event_list() x where x.id = pg_temp.uid(41)), 1, 'админ А: свой турнир в списке');
select lives_ok(format('select public.event_roster_add(%L, array[%L]::uuid[])', pg_temp.uid(41), pg_temp.uid(33)), 'админ А: добавляет в свой турнир');
select pg_temp.logout();
select pg_temp.login(13);
select lives_ok(format('select * from public.event_roster(%L)', pg_temp.uid(41)), 'тренер А: состав своего турнира');
select pg_temp.logout();

-- Т7: страж.
select is(
  (select coalesce(string_agg(p.proname, ' ' order by p.proname), '') from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname like 'event\_%' and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute')
      and p.prosrc ~* '(event_assert_|is_admin\s*\(|is_any_coach)'
      and p.prosrc !~* '(assert_my_club|my_club|club_event_current_club|is_admin_of|match_assert_club|match_assert_fees)'
      and p.proname not in ('event_assert_staff', 'event_assert_admin')),
  '', 'Т7: каждая функция турниров с проверкой роли сверяет клуб');

select * from finish();
rollback;
