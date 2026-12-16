-- pgTAP (#998): явная сумма, отдельное основание, снятие без потери истории.
begin;
create extension if not exists pgtap;
select plan(30);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values ('00000000-0000-0000-0000-0000000000a1', 9201, 'Админ', true);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9-B');
insert into players (id, club_id, group_id, full_name) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'В заявке'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Гость');
insert into tournaments (id, club_id, team, kind, name, fee) values ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000c001', 'U9', 'championship', 'Ч2', 50);
insert into tournament_fees (tournament_id, player_id, amount) values ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d001', 50);
insert into matches (id, club_id, played_on, team, opponent, kind, tournament_id) values ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000c001', '2026-10-11', 'U9', 'Звезда', 'game', '00000000-0000-0000-0000-0000000000aa');
insert into matches (id, club_id, played_on, team, opponent, kind) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000c001', '2026-10-10', 'U9', 'Олимп', 'friendly');

insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-00000000c001', 'matches.guestFee', '30', '');
select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);

select lives_ok($$select save_match('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000e1', '2026-10-11', 'Звезда', null, null,
  '[{"player_id":"00000000-0000-0000-0000-00000000d001","played":true},{"player_id":"00000000-0000-0000-0000-00000000d002","played":true}]'::jsonb)$$, 'матч чемпионата сохраняется');

select is((select count(*)::int from match_fees), 0, 'без явной суммы нет строки, несмотря на действующую настройку');
select is(match_guest_fee_assign('00000000-0000-0000-0000-0000000000f2', 39.20), 1, 'назначается только сыгравший гость');
select is((select amount from match_fees where is_champ_guest), 39.20, 'есть явная сумма и provenance');
select is(match_guest_fee_assign('00000000-0000-0000-0000-0000000000f2', 41), 0, 'повторное назначение не дублирует');
select is((select amount from match_fees where is_champ_guest), 39.20, 'суммы действующих начислений не меняются');
select lives_ok($$select remove_match_player('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000d002')$$, 'гость исключён из состава');
select is((select count(*)::int from match_fees), 0, 'пустое гостевое начисление снимается');
select lives_ok($$select save_match('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000e1', '2026-10-11', 'Звезда', null, null,
  '[{"player_id":"00000000-0000-0000-0000-00000000d002","played":true}]'::jsonb)$$, 'повторное участие допускается');
select is((select amount from match_fees where is_champ_guest), 41::numeric, 'сумма только нового начисления обновилась');
select is(match_pay('00000000-0000-0000-0000-0000000000f2', array['00000000-0000-0000-0000-00000000d002']::uuid[], 10, current_date, 'cash', null), 1, 'частичная оплата');
select lives_ok($$select remove_match_player('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000d002')$$, 'участие можно снять после оплаты');
select is((select amount from match_fees where is_champ_guest), 41::numeric, 'частично оплаченный взнос не снят');
select is((select count(*)::int from match_payments), 1, 'строка журнала сохранилась');
select throws_ok($$select match_guest_fee_assign('00000000-0000-0000-0000-0000000000f2', 0)$$, '22023', 'invalid guest fee', 'нулевая сумма запрещена');
select throws_ok($$select match_fee_add('00000000-0000-0000-0000-0000000000f2', array[]::uuid[], 20)$$, '22023', 'use guest fee assignment', 'обычный интерфейс не назначает гостевой взнос');
select lives_ok($$select match_rsvp_create_guest_draft('00000000-0000-0000-0000-00000000c001', 'game', 'U9', 'Соперник', now() + interval '5 days',
  null, null, null, '00000000-0000-0000-0000-0000000000aa', 24.75)$$, 'матч создан с явно заданной суммой');
select is((select guest_fee from matches where opponent = 'Соперник'), 24.75, 'гостевая сумма сохранена уже при создании');
select is((select (match_guest_fee_status(id)->>'can_configure')::boolean from matches where opponent = 'Соперник'), true, 'админу можно настроить черновик');
select is((select match_guest_fee_assign(id, 22.25) from matches where opponent = 'Соперник'), 0, 'исправление конфигурации черновика ничего не начисляет');
select is((select guest_fee from matches where opponent = 'Соперник'), 22.25, 'исправление черновика сохранено');
select is((select count(*)::int from match_fees), 1, 'черновик не выставляет взносов');


select throws_ok($$update matches set guest_fee = 11 where opponent = 'Соперник'$$, '22023', 'use guest fee assignment', 'запись суммы только через безопасный RPC');
select throws_ok($$insert into match_fees (match_id, player_id, amount) values ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000d001', 10)$$, '22023', 'use guest fee assignment', 'ручное начисление по чемпионату проходит только через специализированную проверку');
select lives_ok($$select match_cancel_payment((select id from match_payments where amount > 0))$$, 'полный возврат обнуляет оплату, но сохраняет журнал');
select is(match_guest_fee_assign('00000000-0000-0000-0000-0000000000f2', 42), 0, 'повторное назначение после возврата не удаляет взнос с историей');
select is((select count(*)::int from match_payments), 2, 'оплата и её сторно остались');
select lives_ok($$select match_rsvp_create_guest_series('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000aa',
  jsonb_build_array(jsonb_build_object('starts_at', now() + interval '6 days', 'opponent', 'Серия 1'),
                    jsonb_build_object('starts_at', now() + interval '7 days', 'opponent', 'Серия 2')), 27.25)$$, 'два отдельных черновика серии с общей явной суммой');
select is((select count(*)::int from matches where guest_fee = 27.25 and opponent like 'Серия %'), 2, 'оба черновика хранят явные индивидуальные настройки');
select is((select count(*)::int from match_fees), 1, 'серия черновиков не создаёт взносов');
select * from finish();
rollback;
