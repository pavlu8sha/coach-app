-- #844: canonical amount in ordinary RSVP for normal admin workflow; fixture data only.
begin;
create extension if not exists pgtap;
select plan(18);
insert into clubs (id, name) values ('00000000-0000-0000-0000-000084400c01', 'Fixture 844');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-000084400a01', 8441, 'Администратор', true, '00000000-0000-0000-0000-000084400c01'),
  ('00000000-0000-0000-0000-000084400a02', 8442, 'Гость', false, '00000000-0000-0000-0000-000084400c01');
insert into players (id, club_id, full_name) values
  ('00000000-0000-0000-0000-000084400d01', '00000000-0000-0000-0000-000084400c01', 'Игрок 1'),
  ('00000000-0000-0000-0000-000084400d02', '00000000-0000-0000-0000-000084400c01', 'Игрок 2');
insert into tournaments (id, club_id, team, kind, name, fee) values
  ('00000000-0000-0000-0000-000084400b01', '00000000-0000-0000-0000-000084400c01', 'U9', 'championship', 'Чемпионат', 40);
insert into matches (id, club_id, played_on, team, kind, lifecycle_status, starts_at, fee, tournament_id) values
  ('00000000-0000-0000-0000-000084400001', '00000000-0000-0000-0000-000084400c01', current_date, 'U9', 'friendly', 'published', now(), 20, null),
  ('00000000-0000-0000-0000-000084400002', '00000000-0000-0000-0000-000084400c01', current_date, 'U9', 'friendly', 'published', now(), null, null),
  ('00000000-0000-0000-0000-000084400003', '00000000-0000-0000-0000-000084400c01', current_date, 'U9', 'friendly', 'legacy', null, null, null),
  ('00000000-0000-0000-0000-000084400004', '00000000-0000-0000-0000-000084400c01', current_date, 'U9', 'friendly', 'draft', now(), 17, null),
  ('00000000-0000-0000-0000-000084400005', '00000000-0000-0000-0000-000084400c01', current_date, 'U9', 'game', 'published', now(), null, '00000000-0000-0000-0000-000084400b01'),
  ('00000000-0000-0000-0000-000084400006', '00000000-0000-0000-0000-000084400c01', current_date, 'U9', 'friendly', 'published', now(), 0, null),
  ('00000000-0000-0000-0000-000084400007', '00000000-0000-0000-0000-000084400c01', current_date, 'U9', 'friendly', 'legacy', null, 16, null),
  ('00000000-0000-0000-0000-000084400008', '00000000-0000-0000-0000-000084400c01', current_date, 'U9', 'friendly', 'cancelled', now(), 17, null);
-- Synthetic imported state: normal writes already forbid inviting into a legacy match.
set local session_replication_role = replica;
insert into match_invitations (match_id, club_id, player_id) values ('00000000-0000-0000-0000-000084400007', '00000000-0000-0000-0000-000084400c01', '00000000-0000-0000-0000-000084400d01');
set local session_replication_role = origin;
insert into match_fees (match_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-000084400001', '00000000-0000-0000-0000-000084400d02', 12, true);
select set_config('role','authenticated',true);
select set_config('request.jwt.claims',json_build_object('sub','00000000-0000-0000-0000-000084400a01','role','authenticated')::text,true);
select throws_ok($$select match_set_fee('00000000-0000-0000-0000-000084400001', 90)$$, '22023', 'fee is managed in match details', 'у опубликованного матча меняется только каноническая сумма');
select is(match_fee_add('00000000-0000-0000-0000-000084400001', array['00000000-0000-0000-0000-000084400d01']::uuid[], 90), 1, 'игрок добавлен по канонической сумме');
select is((select amount from match_fees where match_id='00000000-0000-0000-0000-000084400001' and right(player_id::text,2)='01'),20::numeric,'взнос не зависит от устаревшей суммы клиента');
select is((select amount from match_fees where match_id='00000000-0000-0000-0000-000084400001' and right(player_id::text,2)='02'),12::numeric,'закрытая историческая строка не переписана');
select is(match_fee_add('00000000-0000-0000-0000-000084400001', array['00000000-0000-0000-0000-000084400d01']::uuid[], null), 0, 'повторное добавление без дубликата и сумма клиента не проверяется для RSVP');
select is(match_fee_add('00000000-0000-0000-0000-000084400002', array['00000000-0000-0000-0000-000084400d01']::uuid[], 90), 0, 'без канона долг не создаётся');
select is(match_fee_add('00000000-0000-0000-0000-000084400006', array['00000000-0000-0000-0000-000084400d01']::uuid[], 90), 0, 'нулевой канон не создаёт долг');
select is(match_fee_add('00000000-0000-0000-0000-000084400004', array['00000000-0000-0000-0000-000084400d01']::uuid[], 90), 0, 'в черновике нет долга');
select is(match_fee_add('00000000-0000-0000-0000-000084400008', array['00000000-0000-0000-0000-000084400d01']::uuid[], 90), 0, 'после отмены новый долг не создаётся');
select throws_ok($$select match_fee_add('00000000-0000-0000-0000-000084400005', array[]::uuid[], 90)$$, '22023', 'use guest fee assignment', 'гостевой #998 путь сохранён');
select throws_ok($$select match_set_fee('00000000-0000-0000-0000-000084400005', 90)$$, '22023', 'use guest fee assignment', 'гостевой #998 запрет сохранён');
select is(match_fee_add('00000000-0000-0000-0000-000084400003', array['00000000-0000-0000-0000-000084400d01']::uuid[], 30), 1, 'обычный legacy принимает сумму клиента');
select lives_ok($$select match_set_fee('00000000-0000-0000-0000-000084400003', 33)$$, 'изменение обычного legacy работает');
select is((select amount from match_fees where match_id='00000000-0000-0000-0000-000084400003'),33::numeric,'legacy сумма изменилась');
select throws_ok($$select match_set_fee('00000000-0000-0000-0000-000084400007', 90)$$, '22023', 'fee is managed in match details', 'историческая строка с приглашением защищена');
select is(match_fee_add('00000000-0000-0000-0000-000084400007', array['00000000-0000-0000-0000-000084400d01']::uuid[], null), 1, 'историческая строка с приглашением использует канон');
select is((select amount from match_fees where match_id='00000000-0000-0000-0000-000084400007'),16::numeric,'канон сохранён при legacy приглашении');
select set_config('request.jwt.claims',json_build_object('sub','00000000-0000-0000-0000-000084400a02','role','authenticated')::text,true);
select throws_ok($$select match_fee_add('00000000-0000-0000-0000-000084400001', array[]::uuid[], 20)$$, '42501', null, 'права не расширены');
select * from finish();
rollback;
