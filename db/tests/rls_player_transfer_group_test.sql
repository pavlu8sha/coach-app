-- pgTAP (0364): player_transfer_group(): перевод игрока в другую группу. Только синтетические данные.
-- Условия приёмки: docs/PLAYER_GROUP_TRANSFER_ACCEPTANCE.md (T1-T14). Даты считаются от текущего дня.
begin;
create extension if not exists pgtap;
select plan(59);

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create function dd(n int) returns date language sql stable as $$ select tbilisi_day(now()) + n $$;
create function mon() returns date language sql stable as $$ select date_trunc('month', tbilisi_day(now()))::date $$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function tf(p uuid, g uuid, d date default null) returns text language sql as $$ select player_transfer_group(p, g, d, false) ->> 'state' $$;
create function as_nobody() returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', '{}', true);
end $$;

-- Клуб 1; админ 10, тренер 11; группы: 2 «U9-A», 3 «Isani U9-B»... имена задают команду: U9-A, U9-B (одна команда U9), U12-A (другая)
insert into clubs (id, name) values (tx(1), 'Клуб'), (tx(60), 'Клуб B');
insert into users (id, telegram_id, display_name, is_admin, club_id) values (tx(10), 7410, 'Админ', true, tx(1)), (tx(11), 7411, 'Тренер', false, tx(1)), (tx(61), 7461, 'Админ B', true, tx(60));
insert into groups (id, club_id, name) values (tx(2), tx(1), 'U9-A'), (tx(3), tx(1), 'U9-B'), (tx(4), tx(1), 'U12-A'), (tx(62), tx(60), 'B1');
-- игроки: 31 без платежей (месяц уходит), 32 с платежом (месяц остаётся), 33 для будущей даты и ошибок, 34 с номером футболки, 63 клуба B
insert into players (id, club_id, group_id, full_name, status) values
  (tx(31), tx(1), tx(2), 'Синтетик А', 'active'), (tx(32), tx(1), tx(2), 'Синтетик Б', 'active'), (tx(33), tx(1), tx(2), 'Синтетик В', 'active'),
  (tx(34), tx(1), tx(2), 'Синтетик Г', 'active'), (tx(63), tx(60), tx(62), 'Синтетик Б2', 'active');
-- история: все в группе 2 с «сегодня - 30» (до этого другая группа 4, чтобы у начала была граница)
delete from player_group_history where player_id in (tx(31), tx(32), tx(33), tx(34), tx(63));
insert into player_group_history (player_id, group_id, valid_from, valid_to) select p, tx(4), date '1970-01-01', dd(-30) from unnest(array[tx(31), tx(32), tx(33), tx(34)]) p;
insert into player_group_history (player_id, group_id, valid_from) select p, tx(2), dd(-30) from unnest(array[tx(31), tx(32), tx(33), tx(34)]) p;
insert into player_group_history (player_id, group_id, valid_from) values (tx(63), tx(62), date '1970-01-01');
-- абонементы: прошлый месяц и текущий для 31 и 32; платёж за текущий месяц у 32; платёж за прошлый у 31
insert into subscriptions (id, player_id, group_id, month, amount_due) values
  (tx(131), tx(31), tx(2), (mon() - interval '1 month')::date, 165), (tx(132), tx(31), tx(2), mon(), 165),
  (tx(141), tx(32), tx(2), (mon() - interval '1 month')::date, 165), (tx(142), tx(32), tx(2), mon(), 165);
insert into payments (id, player_id, amount, paid_on, for_month, method) values
  (tx(231), tx(31), 165, dd(-40), (mon() - interval '1 month')::date, 'Наличные'),
  (tx(241), tx(32), 100, dd(-1), mon(), 'Перевод');
-- номер футболки у 34 (команда U9)
update player_profiles set jersey_number = 7, jersey_team = 'U9', jersey_season_start = date '2026-09-01' where player_id = tx(34);
create temp table pay0 as select count(*)::int n, sum(amount) s from payments;
grant select on pay0 to public;

-- T1 предпросмотр
select as_user(tx(10));
select is((select player_transfer_group(tx(31), tx(3), null, false) ->> 'month_row'), 'moves', 'T1: предпросмотр: месяц уходит (платежей нет)');
select is((select player_transfer_group(tx(32), tx(3), null, false) ->> 'month_row'), 'stays', 'T1: предпросмотр: месяц остаётся (есть платёж)');
select is((select (player_transfer_group(tx(32), tx(3), null, false) ->> 'paid')::numeric), 100::numeric, 'T1: предпросмотр: сумма платежей месяца');
select is((select (player_transfer_group(tx(31), tx(3), null, false) ->> 'date')::date), dd(0), 'T1: дата по умолчанию сегодня');
select is((select (player_transfer_group(tx(31), tx(3), null, false) ->> 'current_since')::date), dd(-30), 'T1: начало текущей группы');
select is((select (player_transfer_group(tx(34), tx(4), null, false) ->> 'jersey_reset')::boolean), true, 'T7: предпросмотр: смена команды сбросит номер');
select is((select (player_transfer_group(tx(34), tx(3), null, false) ->> 'jersey_reset')::boolean), false, 'T7: предпросмотр: тот же команда U9, номер сохранится');
reset role;
select is((select group_id from players where id = tx(31)), tx(2), 'T1: предпросмотр ничего не меняет (игрок)');
select is((select count(*)::int from player_group_history where player_id = tx(31)), 2, 'T1: предпросмотр ничего не меняет (история)');

-- T8 ошибки без изменений
select as_user(tx(11));
select throws_ok(format($$select player_transfer_group(%L, %L, null, true)$$, tx(31), tx(3)), '42501', 'forbidden', 'T8/T11: тренер получает forbidden');
select as_nobody();
select throws_ok(format($$select player_transfer_group(%L, %L, null, true)$$, tx(31), tx(3)), '42501', 'forbidden', 'T8: без входа forbidden');
select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L, %L, null, true)$$, tx(31), tx(62)), '42501', 'group belongs to another club', 'T8: группа другого клуба');
select throws_ok(format($$select player_transfer_group(%L, %L, null, false)$$, tx(63), tx(3)), '42501', 'forbidden', 'T8: игрок другого клуба даже для предпросмотра');
select throws_ok(format($$select player_transfer_group(%L, %L, null, true)$$, tx(31), tx(2)), '22023', 'same group', 'T8/T9: та же группа');
select throws_ok(format($$select player_transfer_group(%L, null, null, true)$$, tx(31)), '22023', 'group required', 'T8: группа не указана');
select throws_ok(format($$select player_transfer_group(%L, %L, %L, true)$$, tx(31), tx(3), dd(1)), '22023', 'date in future', 'T8: дата в будущем');
select throws_ok(format($$select player_transfer_group(%L, %L, %L, true)$$, tx(31), tx(3), dd(-30)), '22023', 'date before group start', 'T8: дата не позже начала текущей группы');
select throws_ok(format($$select player_transfer_group(%L, %L, %L, true)$$, '00000000-0000-0000-0000-0000000000ff', tx(3), dd(0)), 'P0002', 'player not found', 'T8: игрока нет');
reset role;
select is((select group_id from players where id = tx(31)), tx(2), 'T8: после ошибок игрок не изменился');
select is((select count(*)::int from player_group_history where player_id = tx(31)), 2, 'T8: после ошибок история не изменилась');

-- T2, T4, T5 перевод с сегодняшнего дня: игрок 31 (платежей за месяц нет)
select as_user(tx(10));
select is((select player_transfer_group(tx(31), tx(3), null, true, tf(tx(31), tx(3))) ->> 'month_row'), 'moves', 'T2: применение вернуло month_row = moves');
reset role;
select is((select group_id from players where id = tx(31)), tx(3), 'T2: players.group_id = новая группа');
select is((select valid_to from player_group_history where player_id = tx(31) and group_id = tx(2)), dd(0), 'T2: прежний интервал закрыт сегодняшним днём');
select is((select valid_from from player_group_history where player_id = tx(31) and valid_to is null), dd(0), 'T2: новый интервал с сегодняшнего дня');
select is(points_group_at(tx(31), dd(-1)), tx(2), 'T2: вчера группа старая');
select is(points_group_at(tx(31), dd(0)), tx(3), 'T2: сегодня группа новая');
select is((select group_id from subscriptions where id = tx(132)), tx(3), 'T4: месяц без платежей ушёл в новую группу');
select is((select amount_due from subscriptions where id = tx(132)), 165::numeric, 'T4: сумма месяца не изменилась');
select is((select group_id from subscriptions where id = tx(131)), tx(2), 'T4: прошлый месяц остался в старой группе');

-- T4 игрок 32: платёж есть, месяц остаётся в старой группе
select as_user(tx(10));
select is((select player_transfer_group(tx(32), tx(3), null, true, tf(tx(32), tx(3))) ->> 'month_row'), 'stays', 'T4: применение: месяц остаётся');
reset role;
select is((select group_id from players where id = tx(32)), tx(3), 'T4: игрок переведён');
select is((select group_id from subscriptions where id = tx(142)), tx(2), 'T4: месяц с платежом остался в старой группе');
select is((select group_id from subscriptions where id = tx(141)), tx(2), 'T4: прошлый месяц не менялся');
select is((select n::int from pay0) , (select count(*)::int from payments), 'T5: число платежей не изменилось');
select is((select s from pay0), (select sum(amount) from payments), 'T5: сумма платежей не изменилась');
select is((select subscription_id from payments where id = tx(241)), null, 'T5: платёж не перепривязан');

-- T3 перевод задним числом: игрок 33 с датой «сегодня - 10»
select as_user(tx(10));
select lives_ok(format($$select player_transfer_group(%L, %L, %L, true, tf(%L, %L, %L))$$, tx(33), tx(3), dd(-10), tx(33), tx(3), dd(-10)), 'T3: перевод задним числом выполняется');
reset role;
select is((select valid_from from player_group_history where player_id = tx(33) and valid_to is null), dd(-10), 'T3: граница равна выбранной дате');
select is((select valid_to from player_group_history where player_id = tx(33) and group_id = tx(2)), dd(-10), 'T3: интервалы без дыр');
select is(points_group_at(tx(33), dd(-11)), tx(2), 'T3: день до даты в старой группе');
select is(points_group_at(tx(33), dd(-9)), tx(3), 'T3: день после даты в новой группе');

-- T7 номер футболки: смена команды сбрасывает, внутри команды сохраняет
select as_user(tx(10));
select lives_ok(format($$select player_transfer_group(%L, %L, null, true, tf(%L, %L))$$, tx(34), tx(4), tx(34), tx(4)), 'T7: перевод в другую команду');
reset role;
select is((select jersey_number from player_profiles where player_id = tx(34)), null, 'T7: номер сброшен при смене команды');

-- новые сценарии (блокер ревью): факт операций, а не сумма; привязка применения к предпросмотру
-- игрок 35: платёж и отмена в ноль за текущий месяц
reset role;
insert into players (id, club_id, group_id, full_name, status) values (tx(35), tx(1), tx(2), 'Синтетик Д', 'active'), (tx(36), tx(1), tx(2), 'Синтетик Е', 'active');
delete from player_group_history where player_id in (tx(35), tx(36));
insert into player_group_history (player_id, group_id, valid_from) select p, tx(2), dd(-30) from unnest(array[tx(35), tx(36)]) p;
insert into subscriptions (id, player_id, group_id, month, amount_due) values (tx(151), tx(35), tx(2), mon(), 165), (tx(161), tx(36), tx(2), mon(), 165);
insert into payments (id, player_id, amount, paid_on, for_month, method) values (tx(251), tx(35), 165, dd(-1), mon(), 'Наличные');
insert into payments (id, player_id, amount, paid_on, for_month, method, cancels) values (tx(252), tx(35), -165, dd(0), mon(), 'Наличные', tx(251));
select as_user(tx(10));
select is((select player_transfer_group(tx(35), tx(3), null, false) ->> 'month_row'), 'stays', 'Н1: платёж и отмена в ноль считаются операциями: месяц остаётся в старой группе');
select is((select (player_transfer_group(tx(35), tx(3), null, false) ->> 'ops')::int), 2, 'Н1: предпросмотр показывает число операций');
select lives_ok(format($$select player_transfer_group(%L, %L, null, true, tf(%L, %L))$$, tx(35), tx(3), tx(35), tx(3)), 'Н1: перевод выполняется');
reset role;
select is((select group_id from subscriptions where id = tx(151)), tx(2), 'Н1: строка месяца с операциями осталась в старой группе');
-- без токена предпросмотра применение запрещено
select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L, %L, null, true)$$, tx(36), tx(3)), '22023', 'preview required', 'Н2: применение без токена предпросмотра отклонено');
select throws_ok(format($$select player_transfer_group(%L, %L, null, true, %L)$$, tx(36), tx(3), 'чужой-токен'), '40001', 'state changed', 'Н2: применение с чужим токеном отклонено');
-- токен снят, затем другой администратор вносит платёж: старое подтверждение не срабатывает
create temp table tok as select tf(tx(36), tx(3)) as t;
grant select on tok to public;
reset role;
insert into payments (id, player_id, amount, paid_on, for_month, method) values (tx(261), tx(36), 50, dd(0), mon(), 'Наличные');
select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L, %L, null, true, %L)$$, tx(36), tx(3), (select t from tok)), '40001', 'state changed', 'Н3: платёж после предпросмотра: старое подтверждение отклонено');
reset role;
select is((select group_id from players where id = tx(36)), tx(2), 'Н3: после отказа игрок не переведён');
select is((select group_id from subscriptions where id = tx(161)), tx(2), 'Н3: после отказа строка месяца не изменилась');
-- токен после изменения группы другим администратором
update players set group_id = tx(4) where id = tx(36);
select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L, %L, null, true, %L)$$, tx(36), tx(3), (select t from tok)), '40001', 'state changed', 'Н3: игрок уже в другой группе: старое подтверждение отклонено');
select is((select player_transfer_group(tx(36), tx(3), null, false) ->> 'month_row'), 'stays', 'Н3: новый предпросмотр видит платёж');
reset role;

-- T9 повтор
select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L, %L, null, true)$$, tx(31), tx(3)), '22023', 'same group', 'T9: повтор отвечает same group');
reset role;
select is((select count(*)::int from player_group_history where player_id = tx(31)), 3, 'T9: повтор ничего не дублирует');

-- T11/T12 права и тип функции
select ok(has_function_privilege('authenticated', 'player_transfer_group(uuid,uuid,date,boolean,text)', 'execute'), 'T11: authenticated вызывает');
select ok(not has_function_privilege('anon', 'player_transfer_group(uuid,uuid,date,boolean,text)', 'execute') and not has_function_privilege('public', 'player_transfer_group(uuid,uuid,date,boolean,text)', 'execute'), 'T11: anon и public не вызывают');
select ok(not (select prosecdef from pg_proc where oid = to_regprocedure('player_transfer_group(uuid,uuid,date,boolean,text)')), 'T12: функция выполняется с правами вызывающего (не definer)');

select * from finish();
rollback;
