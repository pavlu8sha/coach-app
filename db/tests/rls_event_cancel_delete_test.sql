-- pgTAP: отмена и удаление события (0270): права, запреты на отменённом событии, удаление только пустого, статус у родителя.
begin;
create extension if not exists pgtap;
select plan(35);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 8001, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000c1', 8002, 'Тренер', false),
  ('00000000-0000-0000-0000-0000000000b1', 8003, 'Родитель', false);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок 1', 'active'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Игрок 2', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b1', 'v', now());
-- A: идёт, состав неоплаченный; B: пустое; C: с игрой; D: с платежом; E: с составом и без платежей
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'A', 50, '2026-12-23'),
  ('00000000-0000-0000-0000-0000000007a2', '00000000-0000-0000-0000-00000000c001', 'U9', 'championship', 'B', 50, '2026-12-23'),
  ('00000000-0000-0000-0000-0000000007a3', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'C', 50, '2026-12-23'),
  ('00000000-0000-0000-0000-0000000007a4', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'D', 50, '2026-12-23'),
  ('00000000-0000-0000-0000-0000000007a5', '00000000-0000-0000-0000-00000000c001', 'U9', 'cup', 'E', 50, '2026-12-23');
insert into tournament_fees (tournament_id, player_id, amount) values
  ('00000000-0000-0000-0000-0000000007a1', '00000000-0000-0000-0000-00000000d001', 50),
  ('00000000-0000-0000-0000-0000000007a4', '00000000-0000-0000-0000-00000000d001', 50),
  ('00000000-0000-0000-0000-0000000007a5', '00000000-0000-0000-0000-00000000d001', 50),
  ('00000000-0000-0000-0000-0000000007a5', '00000000-0000-0000-0000-00000000d002', 50);
insert into tournament_payments (tournament_id, player_id, amount, paid_on, method) values
  ('00000000-0000-0000-0000-0000000007a4', '00000000-0000-0000-0000-00000000d001', 50, '2026-12-01', 'cash');
insert into matches (id, club_id, team, kind, played_on, tournament_id) values
  ('00000000-0000-0000-0000-0000000008a1', '00000000-0000-0000-0000-00000000c001', 'U9', 'game', '2026-12-23', '00000000-0000-0000-0000-0000000007a3');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

-- права: тренер и родитель
select as_user('00000000-0000-0000-0000-0000000000c1');
select throws_ok($$select event_cancel('00000000-0000-0000-0000-0000000007a1', 'Причина')$$, '42501', null, 'тренер не отменяет событие');
select throws_ok($$select event_delete('00000000-0000-0000-0000-0000000007a2')$$, '42501', null, 'тренер не удаляет событие');
select throws_ok($$select event_restore('00000000-0000-0000-0000-0000000007a1')$$, '42501', null, 'тренер не возвращает событие');
delete from tournaments where id = '00000000-0000-0000-0000-0000000007a2';
select is((select count(*)::int from event_list() where id = '00000000-0000-0000-0000-0000000007a2'), 1, 'прямой DELETE тренера ничего не удаляет (RLS)');
select as_user('00000000-0000-0000-0000-0000000000b1');
select throws_ok($$select event_cancel('00000000-0000-0000-0000-0000000007a1', 'Причина')$$, '42501', null, 'родитель не отменяет событие');
select throws_ok($$select event_delete('00000000-0000-0000-0000-0000000007a2')$$, '42501', null, 'родитель не удаляет событие');
reset role;
select is((select status from tournaments where id = '00000000-0000-0000-0000-0000000007a1'), 'active', 'после отказов событие идёт');
select is((select count(*)::int from tournaments), 5, 'после отказов все события на месте');

-- отмена администратором
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select event_cancel('00000000-0000-0000-0000-0000000007a1', '   ')$$, 'P0001', 'reason required', 'причина обязательна');
select throws_ok($$select event_cancel('00000000-0000-0000-0000-0000000007ff', 'Причина')$$, 'P0001', 'event not found', 'несуществующее событие');
select lives_ok($$select event_cancel('00000000-0000-0000-0000-0000000007a1', ' Не набрали команды ')$$, 'админ отменяет событие');
select is((select status from event_list() where id = '00000000-0000-0000-0000-0000000007a1'), 'cancelled', 'event_list отдаёт cancelled');
select is((select cancel_reason from event_list() where id = '00000000-0000-0000-0000-0000000007a1'), 'Не набрали команды', 'event_list отдаёт причину отмены');
reset role;
select is((select cancel_reason from tournaments where id = '00000000-0000-0000-0000-0000000007a1'), 'Не набрали команды', 'причина обрезана и сохранена');
select ok((select cancelled_at is not null from tournaments where id = '00000000-0000-0000-0000-0000000007a1'), 'время отмены записано');
select is((select count(*)::int from tournament_fees where tournament_id = '00000000-0000-0000-0000-0000000007a1'), 1, 'состав отменённого события не удалён');
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select event_cancel('00000000-0000-0000-0000-0000000007a1', 'Ещё раз')$$, 'P0001', 'already cancelled', 'повторная отмена отклоняется');

-- запреты на отменённом событии
select throws_ok($$select event_roster_add('00000000-0000-0000-0000-0000000007a1', array['00000000-0000-0000-0000-00000000d002']::uuid[])$$, 'P0001', 'event cancelled', 'в состав отменённого не добавить');
select throws_ok($$select event_add_game('00000000-0000-0000-0000-0000000007a1', '2026-12-23', 'Соперник')$$, 'P0001', 'event cancelled', 'игру в отменённое не добавить');
select throws_ok($$select event_pay('00000000-0000-0000-0000-0000000007a1', array['00000000-0000-0000-0000-00000000d001']::uuid[], 50, '2026-12-10', 'cash', null)$$, 'P0001', 'event cancelled', 'платёж в отменённое не принять');
select throws_ok($$select event_set_status('00000000-0000-0000-0000-0000000007a1', 'active')$$, 'P0001', 'event cancelled', 'статус отменённого меняется только через event_restore');
select throws_ok($$select event_set_status('00000000-0000-0000-0000-0000000007a2', 'cancelled')$$, 'P0001', 'invalid status', 'отменить через event_set_status нельзя');
select throws_ok($$select event_delete('00000000-0000-0000-0000-0000000007a4')$$, 'P0001', 'event not empty', 'событие с платежом не удалить');
select throws_ok($$select event_delete('00000000-0000-0000-0000-0000000007a3')$$, 'P0001', 'event not empty', 'событие с игрой не удалить');

-- родитель видит статус
select as_user('00000000-0000-0000-0000-0000000000b1');
select is((select status from my_tournaments() where name = 'A'), 'cancelled', 'родитель видит cancelled');
select is((select cancel_reason from my_tournaments() where name = 'A'), 'Не набрали команды', 'родитель видит причину отмены');
select is((select status from my_tournaments() where name = 'E'), 'active', 'у идущего active');

-- возврат
select as_user('00000000-0000-0000-0000-0000000000a1');
select lives_ok($$select event_restore('00000000-0000-0000-0000-0000000007a1')$$, 'админ возвращает событие');
reset role;
select is((select status || '|' || coalesce(cancel_reason, 'null') from tournaments where id = '00000000-0000-0000-0000-0000000007a1'), 'active|null', 'после возврата active, причина стёрта');
select as_user('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select event_restore('00000000-0000-0000-0000-0000000007a1')$$, 'P0001', 'not cancelled', 'вернуть можно только отменённое');

-- удаление пустого и события с неоплаченным составом
select lives_ok($$select event_delete('00000000-0000-0000-0000-0000000007a2')$$, 'пустое событие удалено');
select lives_ok($$select event_delete('00000000-0000-0000-0000-0000000007a5')$$, 'событие с неоплаченным составом удалено');
reset role;
select is((select count(*)::int from tournaments), 3, 'остались A, C, D');
select is((select count(*)::int from tournament_fees where tournament_id = '00000000-0000-0000-0000-0000000007a5'), 0, 'состав удалённого события удалён');
select is((select count(*)::int from tournament_payments), 1, 'платежи не тронуты');

select * from finish();
rollback;
