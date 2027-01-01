-- pgTAP (0401): перевод игрока и уже созданный абонемент следующего месяца. Только синтетические данные.
-- Условия: docs/PLAYER_GROUP_TRANSFER_ACCEPTANCE.md, T15-T17.
begin;
create extension if not exists pgtap;
select plan(24);

create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0401-' || lpad(to_hex(n), 12, '0'))::uuid $$;
create function mon(k int) returns date language sql stable as $$ select (date_trunc('month', tbilisi_day(now())) + make_interval(months => k))::date $$;
create function grp(p int, k int) returns uuid language sql stable as $$ select s.group_id from subscriptions s where s.player_id = tx(p) and s.month = mon(k) $$;
create function look(p int, g int) returns jsonb language sql as $$ select player_transfer_group(tx(p), tx(g), null, false) $$;
create function confirm(p int, g int) returns jsonb language sql as $$ select player_transfer_group(tx(p), tx(g), null, true, look(p, g) -> 'expectation') $$;
create function as_admin() returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', tx(10), 'role', 'authenticated')::text, true);
end $$;

insert into clubs (id, name) values (tx(1), 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values (tx(10), 74010, 'Админ', true, tx(1));
insert into groups (id, club_id, name) values (tx(2), tx(1), 'U9-A'), (tx(3), tx(1), 'U9-B');
-- долг за следующий месяц открыт с 1-го числа: иначе debtors(mon(1)) отказывает до 22-го и проверка зависит от дня запуска
insert into club_settings (club_id, key, value) values (tx(1), 'payments.nextMonthDay', '1');
insert into prices (club_id, group_id, kind, amount, valid_from) values (tx(1), tx(2), 'subscription', 165, '2026-09-01'), (tx(1), tx(3), 'subscription', 200, '2026-09-01');
-- 31: нет платежей; 32: следующий месяц оплачен частично; 33: оплата следующего месяца сторнирована; 34: оплачен только текущий;
-- 35: следующего месяца нет; 36: предпросмотр устаревает из-за новой строки
insert into players (id, club_id, group_id, full_name, status) select tx(n), tx(1), tx(2), 'Синтетик ' || n, 'active' from generate_series(31, 36) n;
insert into subscriptions (player_id, group_id, month, amount_due)
  select tx(n), tx(2), mon(k), 165 from generate_series(31, 34) n, generate_series(-1, 1) k;
insert into subscriptions (player_id, group_id, month, amount_due) values (tx(35), tx(2), mon(0), 165), (tx(36), tx(2), mon(0), 165);
insert into payments (id, player_id, amount, paid_on, for_month, method) values
  (tx(132), tx(32), 50, tbilisi_day(now()), mon(1), 'Наличные'),
  (tx(133), tx(33), 165, tbilisi_day(now()), mon(1), 'Наличные'),
  (tx(134), tx(34), 165, tbilisi_day(now()), mon(0), 'Перевод');
insert into payments (player_id, amount, paid_on, for_month, method, cancels) values (tx(33), -165, tbilisi_day(now()), mon(1), 'Наличные', tx(133));
create temp table pay0 as select md5(string_agg(p::text, '' order by p.id)) h from payments p;
grant select on pay0 to public;

select as_admin();
-- T15: без платежей строка следующего месяца переходит вместе с текущей
select is(look(31, 3) ->> 'next_month_row', 'moves', 'T15: предпросмотр: следующий месяц переходит');
select is((look(31, 3) ->> 'next_month')::date, mon(1), 'T15: предпросмотр называет следующий месяц');
select is(grp(31, 1), tx(2), 'T15: предпросмотр ничего не меняет');
select is((select group_name from debtors(mon(1)) d where d.player_id = tx(31)), 'U9-A', 'T15: до перевода долг за следующий месяц в прежней группе');
select is(confirm(31, 3) ->> 'next_month_group_id', tx(3)::text, 'T15: применение вернуло новую группу следующего месяца');
select is(array[grp(31, -1), grp(31, 0), grp(31, 1)], array[tx(2), tx(3), tx(3)], 'T15: прошлый месяц в прежней группе, текущий и следующий в новой');
select is((select tariff from debtors(mon(1)) d where d.player_id = tx(31)), 200::numeric, 'T15: долг за следующий месяц по цене новой группы');
select is((select amount_due from subscriptions where player_id = tx(31) and month = mon(1)), 165::numeric, 'T15: amount_due не меняется, как и у текущего месяца');

-- T16: любая операция за следующий месяц оставляет строку на месте, решение по каждому месяцу свое
select is(look(32, 3) ->> 'next_month_row', 'stays', 'T16: частичная оплата: следующий месяц остается');
select is((look(32, 3) ->> 'next_paid')::numeric, 50::numeric, 'T16: сумма операций следующего месяца');
select is(confirm(32, 3) ->> 'month_row', 'moves', 'T16: текущий месяц без оплаты при этом переходит');
select is(array[grp(32, 0), grp(32, 1)], array[tx(3), tx(2)], 'T16: частично оплаченный следующий месяц остался в прежней группе');
select is(confirm(33, 3) ->> 'next_month_row', 'stays', 'T16: полностью сторнированная оплата тоже оставляет строку');
select is(grp(33, 1), tx(2), 'T16: строка со сторно на месте');
select is(confirm(34, 3) ->> 'month_row', 'stays', 'T16: оплаченный текущий месяц остается');
select is(array[grp(34, 0), grp(34, 1)], array[tx(2), tx(3)], 'T16: а неоплаченный следующий переходит');
select is((select md5(string_agg(p::text, '' order by p.id)) from payments p), (select h from pay0), 'T16: платежи не изменились');

-- T17: нет строки — нечего переносить; изменение следующего месяца после предпросмотра делает его устаревшим
select is(look(35, 3) ->> 'next_month_row', 'none', 'T17: строки следующего месяца нет');
select lives_ok($$select confirm(35, 3)$$, 'T17: перевод без строки следующего месяца проходит');
select is((select count(*)::int from subscriptions where player_id = tx(35)), 1, 'T17: новая строка не создается');
create temp table snap as select look(36, 3) -> 'expectation' e;
reset role;
insert into subscriptions (player_id, group_id, month, amount_due) values (tx(36), tx(2), mon(1), 165);
grant select on snap to public;
select as_admin();
select throws_ok($$select player_transfer_group(tx(36), tx(3), null, true, (select e from snap))$$, '40001', 'PLAYER_TRANSFER_PREVIEW_STALE', 'T17: строка появилась после предпросмотра: нужен новый');
select is(grp(36, 0), tx(2), 'T17: отказ ничего не изменил');
insert into payments (player_id, amount, paid_on, for_month, method) values (tx(36), 10, tbilisi_day(now()), mon(1), 'Наличные');
select is(confirm(36, 3) ->> 'next_month_row', 'stays', 'T17: новый предпросмотр учитывает оплату');
select is(array[grp(36, 0), grp(36, 1)], array[tx(3), tx(2)], 'T17: итог по каждому месяцу верный');
select * from finish();
rollback;
