-- pgTAP: ключ запроса у оплаты взносов матча и события (миграция 0282, #877; docs/acceptance/fee-pay-request-id-877-2026-12-11.md, П1–П3, П5–П10).
-- Одновременные вызовы с одним ключом: db/tests/concurrency_fee_pay_request_id.sh (П4).
begin;
create extension if not exists pgtap;
select plan(41);

insert into clubs (id, name) values ('00000000-0000-0000-0000-000000877c01', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-00000000a877', 98771, 'Админ', true),
  ('00000000-0000-0000-0000-00000000b877', 98772, 'Админ 2', true),
  ('00000000-0000-0000-0000-00000000c877', 98773, 'Тренер', false);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-00000000e877', '00000000-0000-0000-0000-000000877c01', 'U9');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-00000000c877', '00000000-0000-0000-0000-00000000e877');
insert into players (id, club_id, group_id, full_name) values
  ('00000000-0000-0000-0000-00000877d001', '00000000-0000-0000-0000-000000877c01', '00000000-0000-0000-0000-00000000e877', 'Игрок 1'),
  ('00000000-0000-0000-0000-00000877d002', '00000000-0000-0000-0000-000000877c01', '00000000-0000-0000-0000-00000000e877', 'Игрок 2'),
  ('00000000-0000-0000-0000-00000877d003', '00000000-0000-0000-0000-000000877c01', '00000000-0000-0000-0000-00000000e877', 'Игрок 3');
insert into matches (id, club_id, played_on, team, opponent, kind) values
  ('00000000-0000-0000-0000-00000877f001', '00000000-0000-0000-0000-000000877c01', '2026-11-10', 'U9', 'Олимп', 'friendly'),
  ('00000000-0000-0000-0000-00000877f002', '00000000-0000-0000-0000-000000877c01', '2026-11-11', 'U9', 'Звезда', 'friendly');
insert into tournaments (id, club_id, team, kind, name, fee) values ('00000000-0000-0000-0000-00000877a001', '00000000-0000-0000-0000-000000877c01', 'U9', 'championship', 'Ч1', 100);
insert into match_fees (match_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-00000877f001', '00000000-0000-0000-0000-00000877d001', 100, false),
  ('00000000-0000-0000-0000-00000877f001', '00000000-0000-0000-0000-00000877d002', 100, false),
  ('00000000-0000-0000-0000-00000877f002', '00000000-0000-0000-0000-00000877d001', 100, false);
insert into tournament_fees (tournament_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-00000877a001', '00000000-0000-0000-0000-00000877d001', 100, false),
  ('00000000-0000-0000-0000-00000877a001', '00000000-0000-0000-0000-00000877d002', 100, false);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create or replace function mp_count(m uuid, p uuid) returns int language sql security definer as $$ select count(*)::int from public.match_payments where match_id = m and player_id = p $$;
create or replace function mp_sum(m uuid, p uuid) returns numeric language sql security definer as $$ select coalesce(sum(amount), 0) from public.match_payments where match_id = m and player_id = p $$;
create or replace function tp_count(t uuid, p uuid) returns int language sql security definer as $$ select count(*)::int from public.tournament_payments where tournament_id = t and player_id = p $$;
grant execute on function as_user(uuid), mp_count(uuid, uuid), mp_sum(uuid, uuid), tp_count(uuid, uuid) to authenticated;

-- П7, П9, П10: права и тело (до смены роли)
select ok(has_function_privilege('authenticated', 'public.match_pay_req(uuid,uuid,uuid[],numeric,date,text,text)', 'execute'), 'authenticated выполняет match_pay_req');
select ok(not has_function_privilege('anon', 'public.match_pay_req(uuid,uuid,uuid[],numeric,date,text,text)', 'execute'), 'anon не выполняет match_pay_req');
select ok(has_function_privilege('authenticated', 'public.event_pay_req(uuid,uuid,uuid[],numeric,date,text,text)', 'execute'), 'authenticated выполняет event_pay_req');
select ok(not has_function_privilege('anon', 'public.event_pay_req(uuid,uuid,uuid[],numeric,date,text,text)', 'execute'), 'anon не выполняет event_pay_req');
select ok(not has_function_privilege('authenticated', 'public.fee_pay_request_run(uuid,text,uuid,uuid[],numeric,date,text,text)', 'execute'), 'authenticated не вызывает fee_pay_request_run напрямую');
select ok(not has_function_privilege('anon', 'public.fee_pay_request_run(uuid,text,uuid,uuid[],numeric,date,text,text)', 'execute'), 'anon не вызывает fee_pay_request_run');
select ok((select count(*) = 3 from pg_proc where oid in ('public.match_pay_req(uuid,uuid,uuid[],numeric,date,text,text)'::regprocedure, 'public.event_pay_req(uuid,uuid,uuid[],numeric,date,text,text)'::regprocedure, 'public.fee_pay_request_run(uuid,text,uuid,uuid[],numeric,date,text,text)'::regprocedure) and prosecdef and proconfig @> array['search_path=public, pg_temp']), 'три функции: security definer, search_path = public, pg_temp');
select ok((select relrowsecurity from pg_class where oid = 'public.fee_pay_requests'::regclass), 'fee_pay_requests: RLS включена');
select ok(not has_table_privilege('authenticated', 'public.fee_pay_requests', 'select') and not has_table_privilege('authenticated', 'public.fee_pay_requests', 'insert') and not has_table_privilege('anon', 'public.fee_pay_requests', 'select'), 'fee_pay_requests: authenticated и anon не читают и не пишут');
select ok(has_function_privilege('authenticated', 'public.match_pay(uuid,uuid[],numeric,date,text,text)', 'execute') and has_function_privilege('authenticated', 'public.event_pay(uuid,uuid[],numeric,date,text,text)', 'execute'), 'старые match_pay и event_pay на месте');

select as_user('00000000-0000-0000-0000-00000000a877');
-- П6: ключ обязателен
select throws_ok($$select match_pay_req(null, '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30, '2026-12-01', 'Наличные', null)$$, '22023', 'request id required', 'матч: без ключа отказ');
select throws_ok($$select event_pay_req(null, '00000000-0000-0000-0000-00000877a001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30, '2026-12-01', 'Наличные', null)$$, '22023', 'request id required', 'событие: без ключа отказ');

-- П1: повтор того же запроса (матч, явная сумма) не создает второй платеж
select is(match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30, '2026-12-01', 'Наличные', null), '{"paid": 1, "duplicate": false}'::jsonb, 'матч: первая оплата 30 записана');
select is(match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30, '2026-12-01', 'Наличные', null), '{"paid": 1, "duplicate": true}'::jsonb, 'матч: повтор с тем же ключом возвращает прежний результат, duplicate');
select is(mp_count('00000000-0000-0000-0000-00000877f001', '00000000-0000-0000-0000-00000877d001'), 1, 'матч: строк оплат одна');
select is(match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30.00, '2026-12-01', ' Наличные ', ''), '{"paid": 1, "duplicate": true}'::jsonb, 'матч: те же данные с пробелами и 30.00 считаются теми же');

-- П1: пакет игроков в другом порядке и с повтором id — тот же запрос
select is(match_pay_req('00000000-0000-0000-0000-0000877e0002', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d002', '00000000-0000-0000-0000-00000877d001']::uuid[], null, '2026-12-01', 'Перевод', 'пакет'), '{"paid": 2, "duplicate": false}'::jsonb, 'матч: оплата остатка пакетом двух игроков');
select is(match_pay_req('00000000-0000-0000-0000-0000877e0002', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001', '00000000-0000-0000-0000-00000877d002', '00000000-0000-0000-0000-00000877d001']::uuid[], null, '2026-12-01', 'Перевод', 'пакет'), '{"paid": 2, "duplicate": true}'::jsonb, 'матч: повтор пакета в другом порядке — прежний результат');
select is(mp_sum('00000000-0000-0000-0000-00000877f001', '00000000-0000-0000-0000-00000877d001'), 100.00::numeric, 'матч: игрок 1 оплачен ровно 100 (30 + 70), второй доплаты нет');
select is(mp_count('00000000-0000-0000-0000-00000877f001', '00000000-0000-0000-0000-00000877d002'), 1, 'матч: игрок 2 одна оплата');

-- П2: тот же ключ с другими данными
select throws_ok($$select match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 31, '2026-12-01', 'Наличные', null)$$, '22023', 'request id reused', 'другая сумма: отказ');
select throws_ok($$select match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30, '2026-12-02', 'Наличные', null)$$, '22023', 'request id reused', 'другая дата: отказ');
select throws_ok($$select match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30, '2026-12-01', 'Перевод', null)$$, '22023', 'request id reused', 'другой способ: отказ');
select throws_ok($$select match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30, '2026-12-01', 'Наличные', 'другое')$$, '22023', 'request id reused', 'другой комментарий: отказ');
select throws_ok($$select match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d002']::uuid[], 30, '2026-12-01', 'Наличные', null)$$, '22023', 'request id reused', 'другой игрок: отказ');
select throws_ok($$select match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f002', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30, '2026-12-01', 'Наличные', null)$$, '22023', 'request id reused', 'другой матч: отказ');
select throws_ok($$select match_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d001']::uuid[], null, '2026-12-01', 'Наличные', null)$$, '22023', 'request id reused', 'остаток вместо суммы: отказ');
select throws_ok($$select event_pay_req('00000000-0000-0000-0000-0000877e0001', '00000000-0000-0000-0000-00000877a001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 30, '2026-12-01', 'Наличные', null)$$, '22023', 'request id reused', 'ключ матча в оплате события: отказ');
select is(mp_count('00000000-0000-0000-0000-00000877f001', '00000000-0000-0000-0000-00000877d001'), 2, 'после отказов строк оплат игрока 1 по-прежнему две');

-- П3: разные ключи с одинаковыми данными — два самостоятельных платежа
select is(match_pay_req('00000000-0000-0000-0000-0000877e0003', '00000000-0000-0000-0000-00000877f002', array['00000000-0000-0000-0000-00000877d001']::uuid[], 20, '2026-12-01', 'Наличные', null), '{"paid": 1, "duplicate": false}'::jsonb, 'разные ключи: первый платеж 20');
select is(match_pay_req('00000000-0000-0000-0000-0000877e0004', '00000000-0000-0000-0000-00000877f002', array['00000000-0000-0000-0000-00000877d001']::uuid[], 20, '2026-12-01', 'Наличные', null), '{"paid": 1, "duplicate": false}'::jsonb, 'разные ключи: второй платеж 20');
select is(mp_sum('00000000-0000-0000-0000-00000877f002', '00000000-0000-0000-0000-00000877d001'), 40.00::numeric, 'разные ключи: два платежа, итого 40');

-- Событие: П1
select is(event_pay_req('00000000-0000-0000-0000-0000877e0005', '00000000-0000-0000-0000-00000877a001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 50, '2026-12-01', 'Наличные', null), '{"paid": 1, "duplicate": false}'::jsonb, 'событие: оплата 50');
select is(event_pay_req('00000000-0000-0000-0000-0000877e0005', '00000000-0000-0000-0000-00000877a001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 50, '2026-12-01', 'Наличные', null), '{"paid": 1, "duplicate": true}'::jsonb, 'событие: повтор — прежний результат');
select is(tp_count('00000000-0000-0000-0000-00000877a001', '00000000-0000-0000-0000-00000877d001'), 1, 'событие: строк оплат одна');

-- П5: неудачный вызов не занимает ключ (игрока 3 нет во взносе, затем его добавили)
select throws_ok($$select match_pay_req('00000000-0000-0000-0000-0000877e0006', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d003']::uuid[], 15, '2026-12-01', 'Наличные', null)$$, 'P0002', 'player not in match fees', 'ошибка оплаты: платеж не записан');
reset role;
insert into match_fees (match_id, player_id, amount, paid) values ('00000000-0000-0000-0000-00000877f001', '00000000-0000-0000-0000-00000877d003', 100, false);
select as_user('00000000-0000-0000-0000-00000000a877');
select is(match_pay_req('00000000-0000-0000-0000-0000877e0006', '00000000-0000-0000-0000-00000877f001', array['00000000-0000-0000-0000-00000877d003']::uuid[], 15, '2026-12-01', 'Наличные', null), '{"paid": 1, "duplicate": false}'::jsonb, 'после ошибки тот же ключ записывает платеж');

-- П8: ключ принадлежит автору — тот же ключ у другого администратора не повтор
select as_user('00000000-0000-0000-0000-00000000b877');
select is(match_pay_req('00000000-0000-0000-0000-0000877e0003', '00000000-0000-0000-0000-00000877f002', array['00000000-0000-0000-0000-00000877d001']::uuid[], 20, '2026-12-01', 'Наличные', null), '{"paid": 1, "duplicate": false}'::jsonb, 'другой автор с тем же ключом: свой платеж');

-- П7: тренер — товарищеский матч можно, событие нельзя; без доступа о ключе не узнать
select as_user('00000000-0000-0000-0000-00000000c877');
select is(match_pay_req('00000000-0000-0000-0000-0000877e0007', '00000000-0000-0000-0000-00000877f002', array['00000000-0000-0000-0000-00000877d001']::uuid[], 5, '2026-12-01', 'Наличные', null), '{"paid": 1, "duplicate": false}'::jsonb, 'тренер: оплата товарищеского матча с ключом');
select throws_ok($$select event_pay_req('00000000-0000-0000-0000-0000877e0005', '00000000-0000-0000-0000-00000877a001', array['00000000-0000-0000-0000-00000877d001']::uuid[], 50, '2026-12-01', 'Наличные', null)$$, '42501', null, 'тренер: оплата события закрыта, даже с чужим ключом');
select throws_ok($$select * from public.fee_pay_requests$$, '42501', null, 'тренер: таблица ключей закрыта');

select * from finish();
rollback;
