-- pgTAP: индивидуальные и вратарские занятия для администратора (0034).
begin;
create extension if not exists pgtap;
select plan(23);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 8301, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 8302, 'Тренер', false);
insert into players (id, club_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', 'Боря', 'active'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', 'Вика', 'active');
insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c002', 'Чужой клуб');
insert into players (id, club_id, full_name, status) values ('00000000-0000-0000-0000-00000000d009', '00000000-0000-0000-0000-00000000c002', 'Чужой', 'active');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create temp table sid (id uuid);
grant all on sid to authenticated;

select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select ind_create_session('2026-11-07', '12:00', false, 'Дриблинг')$$, '42501', 'forbidden', 'тренер не создаёт занятия');

select as_user('00000000-0000-0000-0000-0000000000a1');
select ind_set_regular('00000000-0000-0000-0000-00000000d001', false, true);
insert into sid select ind_create_session('2026-11-07', '12:00', false, 'Дриблинг');
select is((select count(*)::int from individual_bookings where session_id = (select id from sid)), 0, 'на новое занятие никто не записывается автоматически');
select ind_add_player((select id from sid), '00000000-0000-0000-0000-00000000d001');
select is((select amount from individual_bookings where session_id = (select id from sid)), 50::numeric, 'цена по умолчанию 50');
select throws_ok($$select ind_create_session('2026-11-07', '12:00', false, 'Ещё раз')$$, '23505', 'session exists', 'дубль занятия отклоняется');
select lives_ok($$select ind_create_session('2026-11-07', '12:00', true, null)$$, 'вратарское в то же время — отдельное занятие');

select ind_add_player((select id from sid), '00000000-0000-0000-0000-00000000d002');
select throws_ok($$select ind_add_player((select id from sid), '00000000-0000-0000-0000-00000000d002')$$, '23505', 'already booked', 'дважды записать нельзя');
select throws_ok($$select ind_add_player((select id from sid), '00000000-0000-0000-0000-00000000d009')$$, '42501', 'forbidden', 'игрок чужого клуба отклоняется (0378: клуб игрока сверяется до прежней проверки)');

reset role;
insert into club_settings (club_id, key, value) values ('00000000-0000-0000-0000-00000000c001', 'ind.capIndividual', '2');
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select ind_add_player((select id from sid), '00000000-0000-0000-0000-00000000d003')$$, '22023', 'session full', 'мест не больше лимита из настроек');

select ind_set_attended((select id from sid), '00000000-0000-0000-0000-00000000d002', true);
select is((select attended from individual_bookings where session_id = (select id from sid) and player_id = '00000000-0000-0000-0000-00000000d002'), true, 'посещение отмечается');
select throws_ok($$select ind_set_attended((select id from sid), '00000000-0000-0000-0000-00000000d003', true)$$, 'P0002', 'booking not found', 'отметить можно только записанного');
select ind_set_paid((select id from sid), '00000000-0000-0000-0000-00000000d002', true, 'Наличные');
select throws_ok($$select ind_remove_player((select id from sid), '00000000-0000-0000-0000-00000000d002')$$, '22023', 'booking is paid', 'оплаченную запись убрать нельзя');
select throws_ok($$select ind_delete_session((select id from sid))$$, '22023', 'session has payments', 'занятие с оплатой удалить нельзя');
select throws_ok($$select ind_edit_session((select id from sid), '2026-11-08', '12:00', 'x')$$, '22023', 'session has payments', 'занятие с оплатой нельзя перенести');
select lives_ok($$select ind_edit_session((select id from sid), '2026-11-07', '12:00', 'Новая тема')$$, 'тему менять можно');

select ind_set_paid((select id from sid), '00000000-0000-0000-0000-00000000d002', false);
select lives_ok($$select ind_remove_player((select id from sid), '00000000-0000-0000-0000-00000000d002')$$, 'после отмены оплаты запись убирается');
select lives_ok($$select ind_edit_session((select id from sid), '2026-11-08', '11:30', 'Перенос')$$, 'без оплат занятие переносится');
select lives_ok($$select ind_delete_session((select id from sid))$$, 'без оплат занятие удаляется');

select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select ind_set_paid('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-00000000d001', true)$$, '42501', 'forbidden', 'тренер не отмечает оплату');
select throws_ok($$select ind_book('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-00000000d001')$$, '42501', null, 'служебная ind_book недоступна из приложения');

-- смена типа (0051)
select as_user('00000000-0000-0000-0000-0000000000a1');
create temp table sid2 (id uuid); grant all on sid2 to authenticated;
insert into sid2 select ind_create_session('2026-12-05', '11:00', false, 'Тип');
select lives_ok($$select ind_edit_session((select id from sid2), '2026-12-05', '11:00', 'Тип', true)$$, 'тип можно сменить на вратарский');
select is((select external_id from individual_sessions where id = (select id from sid2)), 'IND-2026-12-05-1100-GK', 'внешний ключ получил суффикс -GK');
insert into sid2 select ind_create_session('2026-12-05', '11:00', false, 'Дубль');
select throws_ok($$select ind_edit_session((select id from individual_sessions where external_id = 'IND-2026-12-05-1100'), '2026-12-05', '11:00', 'Тип', true)$$, '23505', 'session exists', 'в то же время вратарское занятие уже есть');
select lives_ok($$select ind_edit_session((select id from individual_sessions where external_id = 'IND-2026-12-05-1100-GK'), '2026-12-05', '11:00', 'Тип')$$, 'вызов без типа (четыре параметра) тип не меняет');

select * from finish();
rollback;
