-- pgTAP (0364): player_transfer_group(): перевод игрока в другую группу. Только синтетические данные.
-- Условия приёмки: docs/PLAYER_GROUP_TRANSFER_ACCEPTANCE.md (T1-T14). Даты считаются от текущего дня.
begin;
create extension if not exists pgtap;
select plan(85);

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create function dd(n int) returns date language sql stable as $$ select tbilisi_day(now()) + n $$;
create function mon() returns date language sql stable as $$ select date_trunc('month', tbilisi_day(now()))::date $$;
create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function as_nobody() returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', '{}', true);
end $$;

create function transfer_confirm(p uuid,g uuid,d date) returns jsonb language plpgsql as $$
declare e jsonb;
begin
  e := player_transfer_group(p,g,d,false)->'expectation';
  return player_transfer_group(p,g,d,true,e);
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

-- T8 ошибки без изменений. С 0363 (#1236) строки чужого клуба скрыты правилом club_isolation: чужой игрок «не найден», а не «запрещён».
select as_user(tx(11));
select throws_ok(format($$select player_transfer_group(%L, %L, null, true)$$, tx(31), tx(3)), '42501', 'forbidden', 'T8/T11: тренер получает forbidden');
select as_nobody();
select throws_ok(format($$select player_transfer_group(%L, %L, null, true)$$, tx(31), tx(3)), '42501', 'forbidden', 'T8: без входа forbidden');
select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L, %L, null, false)$$, tx(31), tx(62)), '42501', 'group belongs to another club', 'T8: группа другого клуба');
select throws_ok(format($$select player_transfer_group(%L, %L, null, false)$$, tx(63), tx(3)), 'P0002', 'player not found', 'T8: игрок другого клуба даже для предпросмотра');
select throws_ok(format($$select player_transfer_group(%L, %L, null, false)$$, tx(31), tx(2)), '22023', 'same group', 'T8/T9: та же группа');
select throws_ok(format($$select player_transfer_group(%L, null, null, true)$$, tx(31)), '22023', 'group required', 'T8: группа не указана');
select throws_ok(format($$select player_transfer_group(%L, %L, %L, false)$$, tx(31), tx(3), dd(1)), '22023', 'date in future', 'T8: дата в будущем');
select throws_ok(format($$select player_transfer_group(%L, %L, %L, false)$$, tx(31), tx(3), dd(-30)), '22023', 'date before group start', 'T8: дата не позже начала текущей группы');
select throws_ok(format($$select player_transfer_group(%L, %L, %L, false)$$, '00000000-0000-0000-0000-0000000000ff', tx(3), dd(0)), 'P0002', 'player not found', 'T8: игрока нет');
reset role;
select is((select group_id from players where id = tx(31)), tx(2), 'T8: после ошибок игрок не изменился');
select is((select count(*)::int from player_group_history where player_id = tx(31)), 2, 'T8: после ошибок история не изменилась');

-- T2, T4, T5 перевод с сегодняшнего дня: игрок 31 (платежей за месяц нет)
select as_user(tx(10));
select is((select transfer_confirm(tx(31), tx(3), null) ->> 'month_row'), 'moves', 'T2: применение вернуло month_row = moves');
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
select is((select transfer_confirm(tx(32), tx(3), null) ->> 'month_row'), 'stays', 'T4: применение: месяц остаётся');
reset role;
select is((select group_id from players where id = tx(32)), tx(3), 'T4: игрок переведён');
select is((select group_id from subscriptions where id = tx(142)), tx(2), 'T4: месяц с платежом остался в старой группе');
select is((select group_id from subscriptions where id = tx(141)), tx(2), 'T4: прошлый месяц не менялся');
select is((select n::int from pay0) , (select count(*)::int from payments), 'T5: число платежей не изменилось');
select is((select s from pay0), (select sum(amount) from payments), 'T5: сумма платежей не изменилась');
select is((select subscription_id from payments where id = tx(241)), null, 'T5: платёж не перепривязан');

-- T3 перевод задним числом: игрок 33 с датой «сегодня - 10»
select as_user(tx(10));
select lives_ok(format($$select transfer_confirm(%L, %L, %L)$$, tx(33), tx(3), dd(-10)), 'T3: перевод задним числом выполняется');
reset role;
select is((select valid_from from player_group_history where player_id = tx(33) and valid_to is null), dd(-10), 'T3: граница равна выбранной дате');
select is((select valid_to from player_group_history where player_id = tx(33) and group_id = tx(2)), dd(-10), 'T3: интервалы без дыр');
select is(points_group_at(tx(33), dd(-11)), tx(2), 'T3: день до даты в старой группе');
select is(points_group_at(tx(33), dd(-9)), tx(3), 'T3: день после даты в новой группе');

-- T7 номер футболки: смена команды сбрасывает, внутри команды сохраняет
select as_user(tx(10));
select lives_ok(format($$select transfer_confirm(%L, %L, null)$$, tx(34), tx(4)), 'T7: перевод в другую команду');
reset role;
select is((select jersey_number from player_profiles where player_id = tx(34)), null, 'T7: номер сброшен при смене команды');

-- T9 повтор
select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L, %L, null, false)$$, tx(31), tx(3)), '22023', 'same group', 'T9: повтор отвечает same group');
reset role;
select is((select count(*)::int from player_group_history where player_id = tx(31)), 3, 'T9: повтор ничего не дублирует');

-- T11/T12 права и тип функции
select ok(has_function_privilege('authenticated', 'player_transfer_group(uuid,uuid,date,boolean,jsonb)', 'execute'), 'T11: authenticated вызывает');
select ok(not has_function_privilege('anon', 'player_transfer_group(uuid,uuid,date,boolean,jsonb)', 'execute') and not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid=to_regprocedure('player_transfer_group(uuid,uuid,date,boolean,jsonb)') and a.grantee=0 and a.privilege_type='EXECUTE'), 'T11: anon и public не вызывают');
select ok(not (select prosecdef from pg_proc where oid = to_regprocedure('player_transfer_group(uuid,uuid,date,boolean,jsonb)')), 'T12: функция выполняется с правами вызывающего (не definer)');


-- Two admins of the same synthetic club. No real payment, notification, or record.
insert into users (id, telegram_id, display_name, is_admin, club_id) values (tx(12), 7412, 'Админ 2', true, tx(1));
insert into players(id, club_id, group_id, full_name, status)
select tx(i), tx(1), tx(2), 'Синтетика '||i, 'active' from generate_series(35,40) i;
insert into subscriptions(id,player_id,group_id,month,amount_due)
select tx(i+100),tx(i),tx(2),mon(),165 from generate_series(35,40) i;
create temp table preview_cache(id int primary key, expectation jsonb);
grant select, insert on preview_cache to authenticated;

select as_user(tx(10));
select is((player_transfer_group(tx(32),tx(4),null,false)->>'applied')::boolean,false,'R2 preview distinguishes a non-applied response');
select is((player_transfer_group(tx(32),tx(4),null,false)->>'month_group_id')::uuid,tx(2),'R2 second transfer B to C shows the original paid subscription group A');
select is((transfer_confirm(tx(32),tx(4),null)->>'applied')::boolean,true,'R2 committed response explicitly verifies apply');
select is((select group_id from subscriptions where id=tx(142)),tx(2),'R2 second move preserves the original paid subscription group A');
select throws_ok(format($$select player_transfer_group(%L,%L,null,true)$$,tx(35),tx(3)),'40001','PLAYER_TRANSFER_PREVIEW_STALE','R2 old apply signature cannot proceed without expectation');
select throws_ok(format($$select player_transfer_group(%L,%L,null,true,'[]'::jsonb)$$,tx(35),tx(3)),'40001','PLAYER_TRANSFER_PREVIEW_STALE','R2 malformed expectation cannot write');
insert into preview_cache select i,player_transfer_group(tx(i),tx(4),null,false)->'expectation' from generate_series(35,39) i;
reset role;

-- Separate ordinary actions alter independent preview inputs.
select as_user(tx(12));
insert into payments(id,player_id,amount,paid_on,for_month,method) values(tx(235),tx(35),100,dd(0),mon(),'Перевод');
insert into payments(id,player_id,amount,paid_on,for_month,method,cancels) values(tx(236),tx(35),-100,dd(0),mon(),'Перевод',tx(235));
update subscriptions set amount_due = 180 where id=tx(136);
update player_profiles set jersey_number = 17 where player_id=tx(37);
select transfer_confirm(tx(38),tx(3),null);
reset role;
create temp table history_before as select id,player_id,group_id,valid_from,valid_to from player_group_history where player_id in (tx(35),tx(36),tx(37),tx(38));
create temp table payments_before as select * from payments where player_id in (tx(35),tx(36),tx(37),tx(38));

select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L,%L,null,true,(select expectation from preview_cache where id=35))$$,tx(35),tx(4)),'40001','PLAYER_TRANSFER_PREVIEW_STALE','R2 payment and reversal invalidate stale preview even though the net is identical');
select throws_ok(format($$select player_transfer_group(%L,%L,null,true,(select expectation from preview_cache where id=36))$$,tx(36),tx(4)),'40001','PLAYER_TRANSFER_PREVIEW_STALE','R2 a price change invalidates earlier allowance');
select throws_ok(format($$select player_transfer_group(%L,%L,null,true,(select expectation from preview_cache where id=37))$$,tx(37),tx(4)),'40001','PLAYER_TRANSFER_PREVIEW_STALE','R2 newly assigned jersey invalidates earlier allowance');
select throws_ok(format($$select player_transfer_group(%L,%L,null,true,(select expectation from preview_cache where id=38))$$,tx(38),tx(4)),'40001','PLAYER_TRANSFER_PREVIEW_STALE','R2 concurrent ordinary transfer invalidates a source-group snapshot');
select throws_ok(format($$select player_transfer_group(%L,%L,null,true,(select expectation from preview_cache where id=39))$$,tx(39),tx(3)),'40001','PLAYER_TRANSFER_PREVIEW_STALE','R2 a different destination needs its own preview');
select is((player_transfer_group(tx(35),tx(4),null,false)->>'paid')::numeric,0::numeric,'R2 cancelled net amount still reports zero');
select is(player_transfer_group(tx(35),tx(4),null,false)->>'month_row','stays','R2 cancelled payment is present; do not move the month');
select is((player_transfer_group(tx(35),tx(4),null,false)->>'month_group_id')::uuid,tx(2),'R2 actual month group is returned');
reset role;
select results_eq('select * from history_before order by id','select id,player_id,group_id,valid_from,valid_to from player_group_history where player_id in (tx(35),tx(36),tx(37),tx(38)) order by id','R2 stale applies never alter history');
select results_eq('select * from payments_before order by id','select * from payments where player_id in (tx(35),tx(36),tx(37),tx(38)) order by id','R2 stale applies never alter the journal');
select is((select group_id from subscriptions where id=tx(136)),tx(2),'R2 rejection preserves the subscription group');
select is((select amount_due from subscriptions where id=tx(136)),180::numeric,'R2 rejection preserves the newer subscription value');
select as_user(tx(10));
select is((player_transfer_group(tx(35),tx(4),null,false)->'expectation'->>'payment_rows')::int,2,'R2 payment and reversal are both counted despite net zero');
select is(transfer_confirm(tx(35),tx(4),null)->>'month_row','stays','R2 refreshed completed transfer keeps the fully reversed month placed');
select is((select group_id from subscriptions where id=tx(135)),tx(2),'R2 fully reversed month remains in group A after successful transfer');
reset role;


-- Current history can change without changing group ID.
select as_user(tx(12));
select transfer_confirm(tx(39),tx(3),null);
reset role;
-- Establish and exercise the normal administrative history-date correction.
select as_user(tx(10));
insert into preview_cache select 139,player_transfer_group(tx(39),tx(4),null,false)->'expectation';
select as_user(tx(12));
select player_group_since(tx(39),dd(-2),true);
select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L,%L,null,true,(select expectation from preview_cache where id=139))$$,tx(39),tx(4)),'40001','PLAYER_TRANSFER_PREVIEW_STALE','R2 earlier history boundary changed even though the group ID did not');
select throws_ok(format($$select player_save_group_checked(%L,null,jsonb_build_object('full_name','Не сохранять','group_id',%L,'birth_date',null,'status','active'),'{}'::jsonb,%L)$$,tx(38),tx(2),tx(2)),'40001','PLAYER_GROUP_CHANGED','R2 unrelated profile edit cannot restore stale group A');
select throws_ok(format($$select player_save_group_checked(%L,null,jsonb_build_object('full_name','Не сохранять','group_id',%L,'birth_date',null,'status','active'),'{}'::jsonb,%L)$$,tx(38),tx(4),tx(3)),'22023','group transfer requires confirmation','R2 guarded profile editor is not a second transfer route');
select is((select full_name from players where id=tx(38)),'Синтетика 38','R2 neither rejected save edited the player name');
select is(player_save_group_checked(tx(38),null,jsonb_build_object('full_name','Обновлено штатно','group_id',tx(3),'birth_date',null,'status','active'),'{}'::jsonb,tx(3)),tx(38),'R2 refreshed profile edit on current group is allowed');
select is((select group_id from subscriptions where id=tx(138)),tx(3),'R2 refreshed profile edit leaves subscription attribution intact');
select is((select full_name from players where id=tx(38)),'Обновлено штатно','R2 refreshed profile edit saves the requested name');
select as_user(tx(61));
select throws_ok(format($$select player_save_group_checked(%L,null,jsonb_build_object('group_id',%L),'{}'::jsonb,%L)$$,tx(38),tx(3),tx(3)),'P0002','player not found','R2 guarded editor retains current-club authorization');
reset role;
-- Same price after deleting/recreating a previously unpaid subscription still changes identity.
select as_user(tx(10));
insert into preview_cache select 140,player_transfer_group(tx(40),tx(4),null,false)->'expectation';
select as_user(tx(12));
delete from subscriptions where id=tx(140);
insert into subscriptions(id,player_id,group_id,month,amount_due) values (tx(150),tx(40),tx(2),mon(),165);
select as_user(tx(10));
select throws_ok(format($$select player_transfer_group(%L,%L,null,true,(select expectation from preview_cache where id=140))$$,tx(40),tx(4)),'40001','PLAYER_TRANSFER_PREVIEW_STALE','R2 an equally priced replacement month row still invalidates the preview');

-- A -> B -> A can reset the jersey while the original form's group ID still matches.
select as_user(tx(12));
select transfer_confirm(tx(37),tx(4),null);
select transfer_confirm(tx(37),tx(2),null);
select is((select jersey_number from player_profiles where player_id=tx(37)),null,'R2 returning to the original group does not restore the jersey');
select as_user(tx(10));
select is(player_save_group_checked(tx(37),null,jsonb_build_object('full_name','Обычная правка','group_id',tx(2),'birth_date',null,'status','active'),
  jsonb_build_object('jersey_number',17),tx(2),true),tx(37),'R2 older same-group profile may save when jersey was untouched');
select is((select jersey_number from player_profiles where player_id=tx(37)),null,'R2 untouched old jersey stays cleared');
select is(player_save_group_checked(tx(37),null,jsonb_build_object('full_name','Новый номер','group_id',tx(2),'birth_date',null,'status','active'),
  jsonb_build_object('jersey_number',23),tx(2),false),tx(37),'R2 deliberate jersey edit remains supported');
select is((select jersey_number from player_profiles where player_id=tx(37)),23,'R2 deliberate jersey edit records the requested number');
reset role;
select ok(to_regprocedure('public.player_transfer_group(uuid,uuid,date,boolean)') is null,'R2 no unguarded old overload is available');
select ok(to_regprocedure('public.player_save(uuid,uuid,jsonb,jsonb)') is not null,'R2 original pre-deployment profile RPC is untouched');
select * from finish();
rollback;
