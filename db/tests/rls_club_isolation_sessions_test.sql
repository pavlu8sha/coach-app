-- pgTAP: индивидуальные и дополнительные тренировки сверяют клуб (#1236 этап 3е, docs/CLUB_ISOLATION_SESSIONS_ACCEPTANCE.md, Д1–Д7).
-- Администратор и тренер клуба Б получают 42501 на занятиях клуба А; свой клуб работает. Привилегии по умолчанию Supabase.
begin;
create extension if not exists pgtap;
select no_plan();

alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function pg_temp.uid(n int) returns uuid language sql as $$
  select ('13710000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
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
  (pg_temp.uid(11),1371011,pg_temp.uid(1),true,'Админ А'), (pg_temp.uid(12),1371012,pg_temp.uid(2),true,'Админ Б'),
  (pg_temp.uid(13),1371013,pg_temp.uid(1),false,'Тренер А'), (pg_temp.uid(14),1371014,pg_temp.uid(2),false,'Тренер Б');
insert into groups(id,club_id,name) values (pg_temp.uid(21),pg_temp.uid(1),'U10'), (pg_temp.uid(22),pg_temp.uid(2),'U10');
insert into coach_groups(user_id,group_id) values (pg_temp.uid(13),pg_temp.uid(21)), (pg_temp.uid(14),pg_temp.uid(22));
insert into players(id,club_id,full_name,group_id,status) values
  (pg_temp.uid(31),pg_temp.uid(1),'Игрок А',pg_temp.uid(21),'active'), (pg_temp.uid(33),pg_temp.uid(1),'Игрок А2',pg_temp.uid(21),'active');
-- Индивидуальное занятие А (41) с записью, дополнительное занятие А (42) с записью, шаблон А (43). Даты в будущем.
insert into individual_sessions(id,club_id,external_id,starts_at,topic) values (pg_temp.uid(41),pg_temp.uid(1),'iso-ind-a','2099-03-02 18:00','Дриблинг');
insert into individual_bookings(session_id,player_id,amount) values (pg_temp.uid(41),pg_temp.uid(31),40);
insert into extra_sessions(id,club_id,starts_on,amount,place) values (pg_temp.uid(42),pg_temp.uid(1),'2099-03-03',25,'Исани');
insert into extra_bookings(session_id,player_id) values (pg_temp.uid(42),pg_temp.uid(31));
insert into individual_templates(id,club_id,isodow,start_time) values (pg_temp.uid(43),pg_temp.uid(1),1,'18:00');

create temp table foreign_calls(label text, q text, coach boolean) on commit drop;
grant all on foreign_calls to authenticated;
insert into foreign_calls values
  ('инд.: добавить игрока',   format('select public.ind_add_player(%L, %L)', pg_temp.uid(41), pg_temp.uid(33)), false),
  ('инд.: убрать игрока',     format('select public.ind_remove_player(%L, %L)', pg_temp.uid(41), pg_temp.uid(31)), false),
  ('инд.: удалить занятие',   format('select public.ind_delete_session(%L)', pg_temp.uid(41)), false),
  ('инд.: отметка',           format('select public.ind_set_attended(%L, %L, true)', pg_temp.uid(41), pg_temp.uid(31)), true),
  ('инд.: оплата',            format('select public.ind_set_paid(%L, %L, true, %L, current_date)', pg_temp.uid(41), pg_temp.uid(31), 'Наличные'), false),
  ('инд.: правка занятия',    format('select public.ind_edit_session(%L, %L, %L, %L, false, null)', pg_temp.uid(41), '2099-03-04', '19:00', 'Удар'), false),
  ('инд.: постоянная запись', format('select public.ind_set_regular(%L, false, true)', pg_temp.uid(31)), false),
  ('инд.: место в шаблоне',   format('select public.ind_slot_member_set(%L, %L, %L, true)', pg_temp.uid(43), pg_temp.uid(31), '2099-03-01'), false),
  ('доп.: правка занятия',    format('select public.extra_edit_session(%L, %L, 30, %L)', pg_temp.uid(42), '2099-03-05', 'Ваке'), false),
  ('доп.: удалить занятие',   format('select public.extra_delete_session(%L)', pg_temp.uid(42)), false),
  ('доп.: добавить игрока',   format('select public.extra_add_player(%L, %L)', pg_temp.uid(42), pg_temp.uid(33)), false),
  ('доп.: убрать игрока',     format('select public.extra_remove_player(%L, %L)', pg_temp.uid(42), pg_temp.uid(31)), false),
  ('доп.: отметка',           format('select public.extra_set_attended(%L, %L, true)', pg_temp.uid(42), pg_temp.uid(31)), true),
  ('доп.: время',             format('select public.extra_set_time(%L, %L, %L)', pg_temp.uid(42), '10:00', '11:00'), false),
  ('доп.: места',             format('select public.extra_set_capacity(%L, 3)', pg_temp.uid(42)), false),
  ('доп.: группа',            format('select public.extra_target_group(%L, %L, true)', pg_temp.uid(42), pg_temp.uid(21)), false),
  ('доп.: игрок адресно',     format('select public.extra_target_player(%L, %L, true)', pg_temp.uid(42), pg_temp.uid(33)), false),
  ('доп.: недопустимые',      format('select * from public.extra_ineligible(%L)', pg_temp.uid(42)), true);

-- Д1–Д3: администратор клуба Б.
select pg_temp.login(12);
select throws_ok(q, '42501', null, 'админ Б: '||label||' — клуб А закрыт') from foreign_calls order by label;
-- Д5: списки без занятий А.
select is((select count(*)::int from public.ind_roster_list('2099-03-01','2099-03-31') x where x.session_id = pg_temp.uid(41)), 0, 'Д5: админ Б не видит инд. занятие А');
select is((select count(*)::int from public.extra_roster_list('2099-03-01','2099-03-31') x where x.session_id = pg_temp.uid(42)), 0, 'Д5: админ Б не видит доп. занятие А');
-- Д4: новые занятия Б — в клубе Б.
select lives_ok($$select public.ind_create_session('2099-04-06', '18:00', false, 'Занятие Б', null)$$, 'админ Б: создаёт инд. занятие');
select lives_ok($$select public.extra_create_session('2099-04-07', 25, 'Поле Б', null, null)$$, 'админ Б: создаёт доп. занятие');
select pg_temp.logout();
select is((select club_id from individual_sessions where topic = 'Занятие Б'), pg_temp.uid(2), 'Д4: инд. занятие Б в клубе Б');
select is((select club_id from extra_sessions where place = 'Поле Б'), pg_temp.uid(2), 'Д4: доп. занятие Б в клубе Б');

-- Тренер клуба Б (функции, открытые тренерам).
select pg_temp.login(14);
select throws_ok(q, '42501', null, 'тренер Б: '||label||' — клуб А закрыт') from foreign_calls where coach order by label;
select is((select count(*)::int from public.ind_roster_list('2099-03-01','2099-03-31') x where x.session_id = pg_temp.uid(41)), 0, 'Д5: тренер Б не видит инд. занятие А');
select pg_temp.logout();

-- Данные клуба А не изменились.
select is((select count(*)::int from individual_bookings where session_id = pg_temp.uid(41)), 1, 'записи инд. занятия А прежние');
select is((select topic from individual_sessions where id = pg_temp.uid(41)), 'Дриблинг', 'инд. занятие А не правилось');
select ok((select attended is distinct from true from individual_bookings where session_id = pg_temp.uid(41)), 'отметка инд. занятия А не ставилась');
select is((select count(*)::int from extra_bookings where session_id = pg_temp.uid(42)), 1, 'записи доп. занятия А прежние');
select is((select place from extra_sessions where id = pg_temp.uid(42)), 'Исани', 'доп. занятие А не правилось');
select ok((select cancelled_at is null and capacity is null from extra_sessions where id = pg_temp.uid(42)), 'доп. занятие А не удалено, места не менялись');
select is((select count(*)::int from individual_slot_members where template_id = pg_temp.uid(43)), 0, 'шаблон А без чужой записи');

-- Д6: свой клуб работает.
select pg_temp.login(11);
select is((select count(*)::int from public.ind_roster_list('2099-03-01','2099-03-31') x where x.session_id = pg_temp.uid(41)), 1, 'админ А: своё инд. занятие в списке');
select lives_ok(format('select public.extra_add_player(%L, %L)', pg_temp.uid(42), pg_temp.uid(33)), 'админ А: добавляет в своё доп. занятие');
select lives_ok(format('select public.ind_add_player(%L, %L)', pg_temp.uid(41), pg_temp.uid(33)), 'админ А: добавляет в своё инд. занятие');
select pg_temp.logout();
select pg_temp.login(13);
select is((select count(*)::int from public.extra_roster_list('2099-03-01','2099-03-31') x where x.session_id = pg_temp.uid(42)), 2, 'тренер А: своё доп. занятие в списке');
select pg_temp.logout();

-- Д7: страж.
select is(
  (select coalesce(string_agg(p.proname, ' ' order by p.proname), '') from pg_proc p
    where p.pronamespace = 'public'::regnamespace and (p.proname like 'ind\_%' or p.proname like 'extra\_%') and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute')
      and p.prosrc ~* '(ind_assert_admin|is_admin\s*\(|is_any_coach)'
      and p.prosrc !~* '(assert_my_club|my_club|club_event_current_club|is_admin_of|club_of_)'
      and p.proname not in ('ind_assert_admin', 'ind_autocreate_now')),
  '', 'Д7: каждая функция занятий с проверкой роли сверяет клуб');

select * from finish();
rollback;
