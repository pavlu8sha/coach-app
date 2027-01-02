-- pgTAP: #1325 (0491), гостевые оплаты сборов в кассе, возвратах, поступлениях владельца и правке способа.
-- Условия: docs/acceptance/camp-guest-cash-0491.md (Г1–Г11; применение поверх себя и откат: migration_0491_camp_guest_cash.sh). Данные вымышлены, в конце откат.
begin;
create extension if not exists pgtap;
select no_plan();

create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('1325/' || k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(k), 'role', 'authenticated')::text, true);
end $$;
create temp table ids (k text primary key, v uuid); grant all on ids to public;
create function pg_temp.v(x text) returns uuid language sql stable as $$ select v from ids where k = x $$;
create function pg_temp.pay(name text, guest text, amt numeric, m text, kind text default 'payment') returns void language sql volatile as $$
  insert into ids select name, (public.camp_pay(pg_temp.v(guest), amt, kind, '2026-12-10', m, null, gen_random_uuid())->>'id')::uuid $$;
create function pg_temp.bal(x text) returns jsonb language sql volatile as $$
  select i from jsonb_array_elements(public.cash_handover_my_balance()->'items') i where i->>'id' = pg_temp.v(x)::text $$;
create function pg_temp.chg(x text, n text default 'Перевод', o text default 'Наличные') returns jsonb language sql volatile as $$ select public.payment_method_change('camp_payments', pg_temp.v(x), n, o) $$;

insert into clubs (id, name) values (pg_temp.id('A'), 'Клуб А'), (pg_temp.id('B'), 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.id('admin'), 99132501, 'Админ', true, pg_temp.id('A')), (pg_temp.id('admin2'), 99132502, 'Второй админ', true, pg_temp.id('A')),
  (pg_temp.id('owner'), 99132503, 'Дима', false, pg_temp.id('A')), (pg_temp.id('local'), 99132504, 'Локальный', false, pg_temp.id('A')),
  (pg_temp.id('coach'), 99132505, 'Тренер', false, pg_temp.id('A')),
  (pg_temp.id('adminB'), 99132506, 'Чужой админ', true, pg_temp.id('B')), (pg_temp.id('ownerB'), 99132507, 'Чужой владелец', false, pg_temp.id('B'));
insert into location_admins (user_id, location) values (pg_temp.id('local'), 'Сурами');
insert into owner_private.grants (id, user_id, role, club_id, note) values (pg_temp.id('gA'), pg_temp.id('owner'), 'owner', pg_temp.id('A'), 'т'), (pg_temp.id('gB'), pg_temp.id('ownerB'), 'owner', pg_temp.id('B'), 'т');
insert into owner_private.cash_receivers (club_id, user_id) values (pg_temp.id('A'), pg_temp.id('owner')), (pg_temp.id('B'), pg_temp.id('ownerB'));
insert into groups (id, club_id, name, location) values (pg_temp.id('g'), pg_temp.id('A'), 'U9', 'Исани');
insert into players (id, club_id, full_name, status, group_id) values (pg_temp.id('p'), pg_temp.id('A'), 'Игрок Клуба', 'active', pg_temp.id('g'));
insert into camps (id, club_id, name, location, starts_on, ends_on) values (pg_temp.id('camp'), pg_temp.id('A'), 'Зимний сбор', 'Сурами', '2027-01-10', '2027-01-15');
insert into camp_tariffs (id, camp_id, name, price) values (pg_temp.id('tar'), pg_temp.id('camp'), 'Полный', 2000);

select pg_temp.actor('admin');
insert into ids select n, public.camp_register_guest(pg_temp.id('camp'), nm, null, pg_temp.id('tar'), null, null, null)
  from (values ('g1', 'Гость Первый'), ('g2', 'Гость Второй'), ('g3', 'Гость Старый')) v(n, nm);
insert into ids select 'cp', public.camp_register(pg_temp.id('camp'), pg_temp.id('p'), pg_temp.id('tar'), null, null, null);
select pg_temp.pay('book', 'g1', 300, 'Наличные', 'booking');
select pg_temp.pay('cash', 'g1', 500, 'Наличные');
select pg_temp.pay('card', 'g1', 200, 'Перевод');
select pg_temp.pay('two', 'g2', 400, 'Наличные');
select pg_temp.pay('kid', 'cp', 100, 'Наличные');
reset role;
-- оплата без автора, как после импорта
select set_config('request.jwt.claims', '{}', true);
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method) values (pg_temp.id('old'), pg_temp.id('camp'), pg_temp.v('g3'), null, 70, '2026-12-09', 'payment', 'Наличные');
insert into ids values ('old', pg_temp.id('old'));
create temp table money_before as select md5(string_agg(to_jsonb(x)::text, '|' order by x.id)) h from camp_payments x; grant select on money_before to public;

-- Г1, Г2, Г4
select pg_temp.actor('admin');
select is(pg_temp.bal('cash') - 'id' - 'paid_on', jsonb_build_object('type', 'camp_payments', 'player_name', 'Гость Первый', 'guest', true, 'kind', 'payment', 'amount', 500.00, 'confirmed', 0, 'reserved', 0, 'available', 500.00, 'disputed', false),
  '[public.cash_handover_my_balance()] direct');
select is(pg_temp.bal('kid')->>'player_name' || ' ' || (pg_temp.bal('kid')->>'guest'), 'Игрок Клуба false', '[public.cash_handover_my_balance()] legacy');
select is(pg_temp.bal('card'), null, 'Г4: перевод гостя к передаче не предлагается');
select is((public.cash_handover_my_balance()->'totals'->>'unhanded')::numeric, 1300::numeric, 'Г1: на руках 300 + 500 + 400 гостей и 100 игрока');
select pg_temp.actor('admin2');
select is(public.cash_handover_my_balance()->'items', '[]'::jsonb, 'Г10: касса другого администратора не видна');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'camp_payments', 'id', pg_temp.v('cash'), 'amount', 10)), null, gen_random_uuid())$$, '42501', 'not your payment', 'Г10: чужую наличную оплату передать нельзя');
select pg_temp.actor('adminB');
select is(public.cash_handover_my_balance()->'items', '[]'::jsonb, '[public.cash_handover_my_balance()] cross-club');
select pg_temp.actor('coach');
select throws_ok($$select public.cash_handover_my_balance()$$, '42501', null, 'Г10: тренеру касса закрыта');

-- Г3, Г9: получатель наличных
select pg_temp.actor('owner');
select is(public.cash_handover_owner_overview(null)->'unattributed', jsonb_build_array(jsonb_build_object('type', 'camp_payments', 'id', pg_temp.v('old'), 'player_name', 'Гость Старый', 'guest', true, 'kind', 'payment', 'paid_on', '2026-12-09', 'amount', 70.00, 'location', null)),
  '[public.cash_handover_owner_overview(text)] direct');
select is((public.cash_handover_owner_overview(null)->'holders'->0->>'unhanded')::numeric, 1300::numeric, '[public.cash_handover_owner_overview(text)] legacy');
select is((public.cash_handover_owner_overview('Сурами')->'holders')::text || (public.cash_handover_owner_overview('Сурами')->'unattributed')::text, '[][]', 'Г3: место сбора не считается филиалом гостя');
select is((public.cash_handover_owner_overview('Исани')->'holders'->0->>'unhanded')::numeric, 100::numeric, 'Г3: по филиалу виден только игрок');
select pg_temp.actor('ownerB');
select is((public.cash_handover_owner_overview(null)->'holders')::text || (public.cash_handover_owner_overview(null)->'unattributed')::text, '[][]', '[public.cash_handover_owner_overview(text)] cross-club');

-- Г7
select pg_temp.actor('admin');
create function pg_temp.rep() returns jsonb language sql volatile as $$ select public.cash_report('2026-12-01', '2026-12-31') $$;
select is((select jsonb_build_object('player', r->>'player', 'guest', r->'guest', 'amount', (r->>'amount')::numeric::int, 'method', r->>'method', 'location', r->>'location', 'staff', r->>'staff') from jsonb_array_elements(pg_temp.rep()->'rows') r where r->>'id' = pg_temp.v('cash')::text),
  '{"player": "Гость Первый", "guest": true, "amount": 500, "method": "Наличные", "location": "Сурами", "staff": "Админ"}'::jsonb, '[public.cash_report(date,date,text,uuid,text)] direct');
select is((select sum((r->>'amount')::numeric) from jsonb_array_elements(pg_temp.rep()->'rows') r), (pg_temp.rep()->>'total')::numeric, 'Г7: сумма строк равна итогу');
select is((pg_temp.rep()->>'total')::numeric, 1570::numeric, '[public.cash_report(date,date,text,uuid,text)] legacy');
select pg_temp.actor('adminB');
select is((pg_temp.rep()->>'total') || (pg_temp.rep()->'rows')::text, '0[]', '[public.cash_report(date,date,text,uuid,text)] cross-club');
select pg_temp.actor('local');
select is((pg_temp.rep()->>'total')::numeric, 0::numeric, 'Г10: локальный администратор по-прежнему видит только свои записи');
select pg_temp.actor('coach');
select throws_ok($$select pg_temp.rep()$$, '42501', 'forbidden', 'Г10: тренеру отчет закрыт');
-- подмена таблицы временной не меняет отчет: search_path пуст
select pg_temp.actor('admin');
create temp table camp_payments (junk int);
select is((pg_temp.rep()->>'total')::numeric, 1570::numeric, 'временная таблица не подменяет журнал сборов');
drop table pg_temp.camp_payments;

-- Г6
create function pg_temp.sums() returns jsonb language sql volatile as $$
  with s as (select public.owner_income_summary('2026-12-01', '2026-12-31') a, public.owner_income_list('2026-12-01', '2026-12-31', null, 500, 0) l, public.owner_income_breakdown('2026-12-01', '2026-12-31', null, null) b, public.owner_direction_report('2026-12-01', '2026-12-31') d)
  select jsonb_build_array((select sum((x->>'total_sum')::numeric)::int from jsonb_array_elements(a->'sources') x), (select sum((x->>'amount')::numeric)::int from jsonb_array_elements(l->'rows') x),
    (select sum((x->>'total_sum')::numeric)::int from jsonb_array_elements(b->'by_location') x), (select sum((x->>'total_sum')::numeric)::int from jsonb_array_elements(b->'by_group') x),
    (select sum((x->>'total_sum')::numeric)::int from jsonb_array_elements(b->'by_method') x), (select sum((x->>'total_sum')::numeric)::int from jsonb_array_elements(b->'by_week') x),
    (d->>'received_total')::numeric::int, (select sum((x->>'received')::numeric)::int from jsonb_array_elements(d->'items') x), (select sum((x->>'received')::numeric)::int from jsonb_array_elements(d->'branches') x)) from s $$;
select pg_temp.actor('owner');
select is(pg_temp.sums(), '[1570, 1570, 1570, 1570, 1570, 1570, 1570, 1570, 1570]'::jsonb, 'Г6: сводка, список, каждый разрез и направления равны отчету оплат');
select is((select x->>'player_name' || ' ' || coalesce(x->>'player_id', 'без игрока') from jsonb_array_elements(public.owner_income_list('2026-12-01', '2026-12-31', null, 500, 0)->'rows') x where x->>'source_id' = pg_temp.v('cash')::text), 'Гость Первый без игрока', 'Г2, Г6: в списке поступлений имя гостя');
select is((select jsonb_object_agg(coalesce(x->>'location', '-'), (x->>'total_sum')::numeric::int) from jsonb_array_elements(public.owner_income_breakdown('2026-12-01', '2026-12-31', null, null)->'by_location') x), '{"-": 1470, "Исани": 100}'::jsonb, 'Г3: филиал гостей не определен, игрок в своем филиале');
select pg_temp.actor('ownerB');
select is(public.owner_income_list('2026-12-01', '2026-12-31', null, 500, 0)->'rows', '[]'::jsonb, 'Г10: чужой владелец гостей не видит');

-- Г8, Г9, Г10: способ
select pg_temp.actor('adminB');
select throws_ok($$select pg_temp.chg('cash')$$, 'P0002', 'payment not found', '[public.payment_method_change(text,uuid,text,text)] cross-club');
select pg_temp.actor('local');
select throws_ok($$select pg_temp.chg('cash')$$, '42501', 'forbidden', 'Г8: локальному администратору способ закрыт');
select pg_temp.actor('admin');
select is(pg_temp.chg('cash'), jsonb_build_object('id', pg_temp.v('cash'), 'changed', true), '[public.payment_method_change(text,uuid,text,text)] direct');
select is(pg_temp.bal('cash'), null, 'Г8: после правки на «Перевод» оплаты нет среди наличных');
select is(pg_temp.chg('cash', 'Наличные', 'Перевод')->>'changed', 'true', 'Г8: обратное направление');
select is(pg_temp.bal('cash')->>'available', '500.00', 'Г8: наличные снова на руках у принявшего');
select is(pg_temp.chg('kid', 'Наличные', 'Наличные')->>'changed', 'false', '[public.payment_method_change(text,uuid,text,text)] legacy');
select throws_ok($$select pg_temp.chg('old')$$, '55000', 'guest payment unconfirmed', 'Г9: неизвестно, кто принял: способ не меняется');
select pg_temp.actor('owner');
select lives_ok($$select public.cash_handover_assign('camp_payments', pg_temp.v('old'), pg_temp.id('admin2'), 'сверено по расписке')$$, 'Г9: получатель назначает ответственного после сверки');
select pg_temp.actor('admin2');
select is(pg_temp.bal('old')->>'available', '70.00', 'Г9: после назначения оплата у ответственного');
select throws_ok($$select pg_temp.chg('old')$$, '55000', 'guest payment unconfirmed', 'Г9: и после назначения способ не меняется');
reset role;
select is((select count(*)::int from audit_log where action = 'payment_correct' and actor_id = pg_temp.id('admin') and entity_id = pg_temp.v('cash')), 2, 'Г8: обе правки в истории');
select is((select md5(string_agg(to_jsonb(x)::text, '|' order by x.id)) from camp_payments x), (select h from money_before), 'Г11: после правки туда и обратно журнал прежний');

-- Г1, Г5: передача и возвраты
select pg_temp.actor('admin');
insert into ids select 'h', (public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'camp_payments', 'id', pg_temp.v('book'), 'amount', 300)), null, pg_temp.id('req'))->>'id')::uuid;
select is((public.cash_handover_list(null)->0->'items'->0) - 'id', jsonb_build_object('type', 'camp_payments', 'source_id', pg_temp.v('book'), 'declared', 300.00, 'confirmed', null, 'player_name', 'Гость Первый', 'guest', true, 'paid_on', '2026-12-10', 'kind', 'booking'), 'Г1, Г2: гость в составе передачи');
select throws_ok($$select pg_temp.chg('book')$$, '55000', 'payment cash handover', 'Г8: оплата в передаче, способ не меняется');
select pg_temp.actor('owner');
select is(public.cash_handover_decide(pg_temp.v('h'), true, (select jsonb_agg(jsonb_build_object('item_id', i->>'id', 'amount', 300)) from jsonb_array_elements(public.cash_handover_list('pending')->0->'items') i), null, pg_temp.id('dec'))->>'confirmed_total', '300.00', 'Г1: получатель подтвердил передачу');
select pg_temp.actor('admin');
select is(pg_temp.bal('book'), null, 'Г1: переданное больше не на руках');
-- возврат второму гостю
insert into ids select 'ret', (public.camp_refund(pg_temp.v('g2'), 150, '2026-12-11', null, gen_random_uuid(), 'Наличные')->>'id')::uuid;
select is(pg_temp.bal('two')->>'disputed', 'true', 'Г5: до выдачи возврата оплата спорная');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'camp_payments', 'id', pg_temp.v('two'), 'amount', 250)), null, gen_random_uuid())$$, '22023', 'payment disputed', 'Г5: спорная оплата в передачу не входит');
select throws_ok($$select pg_temp.chg('two')$$, '55000', 'payment refunded', 'Г8: по оплате был возврат, способ не меняется');
select is((public.cash_refund_registry()->'returns'->0) - 'funded', jsonb_build_object('type', 'camp_payments', 'id', pg_temp.v('ret'), 'player_name', 'Гость Второй', 'guest', true, 'amount', 150.00, 'unfunded', 150.00, 'class', 'A', 'reason', null, 'paid_on', '2026-12-11'), '[public.cash_refund_registry()] direct');
select lives_ok($$select public.cash_refund_issue('camp_payments', pg_temp.v('ret'), 100, null, pg_temp.id('iss'))$$, 'Г5: часть возврата выдана из наличных администратора');
select is(pg_temp.bal('two')->>'available', '300.00', 'Г5: выдача уменьшила остаток по той же оплате гостя');
select is((public.cash_refund_registry()->'returns'->0->>'unfunded')::numeric, 50::numeric, '[public.cash_refund_registry()] legacy');
select pg_temp.actor('owner');
select lives_ok($$select public.cash_refund_issue('camp_payments', pg_temp.v('ret'), 50, null, pg_temp.id('iss2'))$$, 'Г5: остаток возврата выдал получатель');
select is((select e->>'player_name' || ' ' || (e->>'guest') || ' ' || (e->>'amount') from jsonb_array_elements(public.cash_settlement_overview()->'entries') e), 'Гость Второй true 50.00', '[public.cash_settlement_overview()] direct');
select is((public.cash_settlement_overview()->>'open')::numeric, 50::numeric, '[public.cash_settlement_overview()] legacy');
select is(public.cash_refund_registry()->'returns', '[]'::jsonb, 'Г5: выданный возврат ушел из списка ожидающих');
select pg_temp.actor('admin');
select is(pg_temp.bal('two')->>'disputed', 'false', 'Г5: после полной выдачи оплата не спорная');
select lives_ok($$select public.camp_cancel_payment(pg_temp.v('cash'))$$, 'Г5: отмена оплаты гостя');
select throws_ok($$select pg_temp.chg('cash')$$, '22023', 'payment cancelled', 'Г8: отмененная оплата не правится');
select is((select r->>'player_name' || ' ' || (r->>'amount') from jsonb_array_elements(public.cash_refund_registry()->'returns') r), 'Гость Первый 500.00', 'Г5: отмена видна в реестре возвратов');
select pg_temp.actor('adminB');
select is((public.cash_refund_registry()->'returns')::text || (public.cash_refund_registry()->'fundings')::text, '[][]', '[public.cash_refund_registry()] cross-club');
select pg_temp.actor('ownerB');
select is(public.cash_settlement_overview()->'entries', '[]'::jsonb, '[public.cash_settlement_overview()] cross-club');

-- Г6: после возврата и отмены итоги снова совпадают. Отмена записывается текущим днем, поэтому период шире.
select pg_temp.actor('admin');
select is((public.cash_report('2026-12-01', current_date + 1)->>'total')::numeric, 920::numeric, 'Г6: отчет оплат 1570 - 150 - 500');
select is((select sum((r->>'amount')::numeric) from jsonb_array_elements(public.cash_report('2026-12-01', current_date + 1)->'rows') r), 920::numeric, 'Г7: строки вместе с возвратом и отменой равны итогу');
select pg_temp.actor('owner');
select is((select sum((x->>'total_sum')::numeric) from jsonb_array_elements(public.owner_income_summary('2026-12-01', current_date + 1)->'sources') x), 920::numeric, 'Г6: поступления владельца совпадают с отчетом');

-- Г5, сквозной: оплата гостя уже передана и подтверждена, затем возврат выдает тот, у кого деньги
select pg_temp.actor('admin');
insert into ids select 'g4', public.camp_register_guest(pg_temp.id('camp'), 'Гость Переданный', null, pg_temp.id('tar'), null, null, null);
-- повтор гостевого запроса: одна проводка, тот же ответ; чужие данные под тем же ключом отклоняются
insert into ids select 'gone', (public.camp_pay(pg_temp.v('g4'), 250, 'payment', '2026-12-12', 'Наличные', null, pg_temp.id('rp'))->>'id')::uuid;
select is((public.camp_pay(pg_temp.v('g4'), 250, 'payment', '2026-12-12', 'Наличные', null, pg_temp.id('rp'))->>'id')::uuid, pg_temp.v('gone'), 'Повтор: та же оплата гостя по тому же запросу');
select throws_ok($$select public.camp_pay(pg_temp.v('g4'), 260, 'payment', '2026-12-12', 'Наличные', null, pg_temp.id('rp'))$$, '22023', 'request id reused', 'Повтор: другая сумма под тем же запросом отклонена');
select is((select count(*) from jsonb_array_elements(public.cash_handover_my_balance()->'items') i where i->>'player_name' = 'Гость Переданный'), 1::bigint, 'Повтор: в наличных одна строка гостя');
insert into ids select 'h4', (public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'camp_payments', 'id', pg_temp.v('gone'), 'amount', 250)), null, pg_temp.id('rh'))->>'id')::uuid;
select is((public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'camp_payments', 'id', pg_temp.v('gone'), 'amount', 250)), null, pg_temp.id('rh'))->>'id')::uuid, pg_temp.v('h4'), 'Повтор: та же передача гостевой оплаты');
select pg_temp.actor('owner');
select lives_ok($$select public.cash_handover_decide(pg_temp.v('h4'), true, (select jsonb_agg(jsonb_build_object('item_id', i->>'id', 'amount', 250)) from jsonb_array_elements(public.cash_handover_list('pending')) h, jsonb_array_elements(h->'items') i where h->>'id' = pg_temp.v('h4')::text), null, pg_temp.id('rd'))$$, 'Г5, сквозной: получатель подтвердил оплату гостя');
select pg_temp.actor('admin');
insert into ids select 'ret4', (public.camp_refund(pg_temp.v('g4'), 100, '2026-12-13', null, pg_temp.id('rr'), 'Наличные')->>'id')::uuid;
select is((public.camp_refund(pg_temp.v('g4'), 100, '2026-12-13', null, pg_temp.id('rr'), 'Наличные')->>'id')::uuid, pg_temp.v('ret4'), 'Повтор: тот же возврат гостю');
create temp table adm_before as select public.cash_handover_my_balance()->'totals'->>'unhanded' u, public.cash_refund_registry()->>'free' f;
select pg_temp.actor('owner');
create temp table own_before as select (public.cash_refund_registry()->>'free')::numeric f, (public.cash_settlement_overview()->>'open')::numeric o;
select lives_ok($$select public.cash_refund_issue('camp_payments', pg_temp.v('ret4'), 100, null, pg_temp.id('ri'))$$, 'Г5, сквозной: возврат выдал фактический держатель (получатель)');
select lives_ok($$select public.cash_refund_issue('camp_payments', pg_temp.v('ret4'), 100, null, pg_temp.id('ri'))$$, 'Повтор: та же выдача не падает');
select is((select (public.cash_refund_registry()->>'free')::numeric - f from own_before), -100::numeric, 'Г5, сквозной: у получателя стало ровно на 100 меньше, повтор не списал второй раз');
select is((select (public.cash_settlement_overview()->>'open')::numeric - o from own_before), 100::numeric, 'Г5, сквозной: обязательство перед получателем выросло ровно на 100');
select is((select string_agg(e->>'player_name' || ' ' || (e->>'guest'), ', ') from jsonb_array_elements(public.cash_settlement_overview()->'entries') e where (e->>'amount')::numeric = 100), 'Гость Переданный true', 'Г5, сквозной: в расчетах одна запись с именем гостя');
select pg_temp.actor('admin');
select is((select (public.cash_handover_my_balance()->'totals'->>'unhanded') || '/' || (public.cash_refund_registry()->>'free')), (select u || '/' || f from adm_before), 'Г5, сквозной: наличные администратора выдача не изменила');
select is(pg_temp.bal('gone'), null, 'Г5, сквозной: переданная оплата на руки администратору не вернулась');
select throws_ok($$select pg_temp.chg('gone')$$, '55000', null, 'Г8: переданная и частично возвращенная оплата способ не меняет');

-- Г10: права
reset role;
select is((select string_agg(r || ':' || f, ', ') from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['owner_private.camp_guest_name(uuid)', 'owner_private.cash_sources(uuid)', 'owner_private.income_rows(uuid[],date,date)', 'owner_private.income_dims(uuid[],date,date)']) f where has_function_privilege(r, f, 'execute')), null, 'Г10: служебные функции закрыты');
select is((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('cash_report', 'cash_handover_my_balance', 'cash_handover_owner_overview', 'cash_refund_registry', 'cash_settlement_overview', 'payment_method_change')
  and not (p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute'))), null, 'Г10: открытые функции доступны только вошедшим, search_path пуст');
select * from finish();
rollback;
