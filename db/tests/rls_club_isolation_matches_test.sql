-- pgTAP: функции матчей сверяют клуб матча (#1236 этап 3б, #843, docs/CLUB_ISOLATION_MATCHES_ACCEPTANCE.md, М1–М8).
-- Администратор и тренер клуба Б получают 42501 на матче клуба А; свой клуб работает. Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13640000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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
insert into users(id,telegram_id,club_id,is_admin) values
  (pg_temp.uid(11),1364011,pg_temp.uid(1),true), (pg_temp.uid(12),1364012,pg_temp.uid(2),true),
  (pg_temp.uid(13),1364013,pg_temp.uid(1),false), (pg_temp.uid(14),1364014,pg_temp.uid(2),false);
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10 А'), (pg_temp.uid(22),pg_temp.uid(2),'U10 Б');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(13),pg_temp.uid(21)), (pg_temp.uid(14),pg_temp.uid(22));
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',pg_temp.uid(21),'active'), (pg_temp.uid(32),pg_temp.uid(2),'Игрок Б',pg_temp.uid(22),'active');
-- Товарищеский матч клуба А (legacy, взносы ведутся старым путём) и такой же в клубе Б.
insert into matches(id,club_id,played_on,team,kind,lifecycle_status,goals_for,goals_against) values
  (pg_temp.uid(71),pg_temp.uid(1),'2026-12-05','U10','friendly','legacy',1,0), (pg_temp.uid(72),pg_temp.uid(2),'2026-12-05','U10','friendly','legacy',2,0);
insert into match_players(match_id,player_id) values (pg_temp.uid(71),pg_temp.uid(31)), (pg_temp.uid(72),pg_temp.uid(32));
insert into match_fees(match_id,player_id,amount) values (pg_temp.uid(71),pg_temp.uid(31),30), (pg_temp.uid(72),pg_temp.uid(32),30);
insert into match_payments(id,match_id,player_id,amount,paid_on,method) values (pg_temp.uid(81),pg_temp.uid(71),pg_temp.uid(31),10,'2026-12-05','Наличные');
insert into match_staff(match_id,coach,role) values (pg_temp.uid(71),'Тренер А','Тренер');

-- М2–М6: администратор и тренер клуба Б на матче клуба А.
create function pg_temp.foreign_checks(who text) returns setof text language plpgsql as $$
declare a uuid := pg_temp.uid(71); p uuid := pg_temp.uid(31);
begin
  return next throws_ok(format('select * from public.match_fees_list(%L)', a), '42501', null, who||': взносы матча А не читаются');
  return next throws_ok(format('select * from public.match_payments_list(%L)', a), '42501', null, who||': платежи матча А не читаются');
  return next throws_ok(format('select public.match_pay(%L, array[%L]::uuid[], 5, current_date, %L, null)', a, p, 'Наличные'), '42501', null, who||': оплата матча А не записывается');
  return next throws_ok(format('select public.match_pay_req(gen_random_uuid(), %L, array[%L]::uuid[], 5, current_date, %L, null)', a, p, 'Наличные'), '42501', null, who||': оплата с ключом матча А не записывается');
  return next throws_ok(format('select public.match_set_fee(%L, 99)', a), '42501', null, who||': сумма взноса матча А не меняется');
  return next throws_ok(format('select public.match_fees_sync_played(%L)', a), '42501', null, who||': взносы матча А не пересчитываются');
end $$;

select pg_temp.login(12);
select * from pg_temp.foreign_checks('админ Б');
select throws_ok(format('select public.match_discount(%L, %L, 0, %L)', pg_temp.uid(71), pg_temp.uid(31), 'скидка'), '42501', null, 'админ Б: скидка в матче А закрыта');
select throws_ok(format('select public.match_fee_remove(%L, %L)', pg_temp.uid(71), pg_temp.uid(31)), '42501', null, 'админ Б: взнос матча А не удаляется');
select throws_ok(format('select public.match_cancel_payment(%L)', pg_temp.uid(81)), '42501', null, 'админ Б: оплата матча А не отменяется');
select throws_ok(format('select public.match_rsvp_cancel(%L, %L)', pg_temp.uid(71), 'дождь'), '42501', null, 'админ Б: матч А не отменяется');
select throws_ok(format('select public.match_staff_set(%L, %L::jsonb)', pg_temp.uid(71), '[]'), '42501', null, 'админ Б: штаб матча А не меняется');
select is((select count(*)::int from public.match_staff_list('2026-12-01','2026-12-31') where match_id = pg_temp.uid(71)), 0, 'админ Б: в списке штаба нет матча А');
select pg_temp.logout();

select pg_temp.login(14);
select * from pg_temp.foreign_checks('тренер Б');
select pg_temp.logout();

-- Данные клуба А не изменились.
select is((select amount from match_fees where match_id = pg_temp.uid(71)), 30::numeric, 'взнос матча А прежний');
select is((select count(*)::int from match_payments where match_id = pg_temp.uid(71)), 1, 'платежи матча А прежние');
select is((select count(*)::int from match_staff where match_id = pg_temp.uid(71)), 1, 'штаб матча А прежний');
select is((select lifecycle_status from matches where id = pg_temp.uid(71)), 'legacy', 'матч А не отменен');

-- М7: свой клуб работает.
select pg_temp.login(11);
select is((select count(*)::int from public.match_fees_list(pg_temp.uid(71))), 1, 'админ А: взносы своего матча');
select is((select count(*)::int from public.match_payments_list(pg_temp.uid(71))), 1, 'админ А: платежи своего матча');
select lives_ok(format('select public.match_staff_set(%L, %L::jsonb)', pg_temp.uid(71), '[{"coach":"Тренер А","role":"Тренер"}]'), 'админ А: штаб своего матча');
select is((select count(*)::int from public.match_staff_list('2026-12-01','2026-12-31') where match_id = pg_temp.uid(71)), 1, 'админ А: свой матч в списке штаба');
select pg_temp.logout();
select pg_temp.login(13);
select is((select count(*)::int from public.match_fees_list(pg_temp.uid(71))), 1, 'тренер А: взносы своего матча');
select pg_temp.logout();

-- М8: страж — функции матчей с проверкой администратора/штаба сверяют клуб.
select is(
  (select coalesce(string_agg(p.proname, ' ' order by p.proname), '') from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname like 'match%' and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute')
      and p.prosrc ~* '(is_admin\s*\(|event_assert_admin|event_assert_staff|is_any_coach|is_match_staff)'
      and p.prosrc !~* '(match_assert_club|match_assert_fees\s*\(|is_admin_of|my_club|club_event_current_club|club_id)'),
  '', 'М8: каждая функция матчей с проверкой роли сверяет клуб');
select ok((select prosrc ~ 'match_assert_club' from pg_proc where oid = 'public.match_assert_fees(uuid)'::regprocedure), 'М2: match_assert_fees сверяет клуб матча');
select ok((select proconfig in (array['search_path=""'], array['search_path=public, pg_temp']) from pg_proc where oid = 'public.match_assert_fees(uuid)'::regprocedure), 'М2: search_path пустой (0482), до нее с pg_temp в конце');

select * from finish();
rollback;
