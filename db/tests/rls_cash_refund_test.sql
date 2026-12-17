-- pgTAP: #719, этап 2a, выдача возвратов (0286). Условия: docs/acceptance/cash-handover-719-stage2a-2026-12-12.md (А1-А19).
begin;
create extension if not exists pgtap;
select plan(81);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0286_cash_refund_issue.sql

create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('c719r:' || k)::uuid $$;

set local session_replication_role = replica;
insert into clubs (id, name) values (pg_temp.id('clubA'), 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.id('a1'), 972901, 'Админ 1', true, pg_temp.id('clubA')),
  (pg_temp.id('a2'), 972902, 'Админ 2', true, pg_temp.id('clubA')),
  (pg_temp.id('a3'), 972903, 'Админ 3', true, pg_temp.id('clubA')),
  (pg_temp.id('coach'), 972904, 'Тренер', false, pg_temp.id('clubA')),
  (pg_temp.id('parent'), 972905, 'Родитель', false, pg_temp.id('clubA')),
  (pg_temp.id('owner'), 972906, 'Дима', false, pg_temp.id('clubA')),
  (pg_temp.id('owner2'), 972907, 'Второй владелец', false, pg_temp.id('clubA'));
insert into owner_private.grants (id, user_id, role, club_id, note) values
  (pg_temp.id('g1'), pg_temp.id('owner'), 'owner', pg_temp.id('clubA'), 'тест'),
  (pg_temp.id('g2'), pg_temp.id('owner2'), 'owner', pg_temp.id('clubA'), 'тест');
insert into owner_private.cash_receivers (club_id, user_id) values (pg_temp.id('clubA'), pg_temp.id('owner'));
insert into players (id, club_id, full_name, status) select pg_temp.id('p' || n), pg_temp.id('clubA'), 'Игрок ' || n, 'active' from generate_series(1, 7) n;
insert into camps (id, club_id, name, starts_on, ends_on) values (pg_temp.id('camp'), pg_temp.id('clubA'), 'Сбор', '2026-11-10', '2026-11-20');
insert into camp_participants (id, camp_id, player_id, amount) values
  (pg_temp.id('cpA'), pg_temp.id('camp'), pg_temp.id('p1'), 250), (pg_temp.id('cpC'), pg_temp.id('camp'), pg_temp.id('p2'), 250);
insert into matches (id, club_id, played_on, team) values (pg_temp.id('m'), pg_temp.id('clubA'), '2026-11-08', 'U9');
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values (pg_temp.id('t'), pg_temp.id('clubA'), 'U9', 'cup', 'Турнир', 40, '2026-11-09');
-- платежи a1: pay1 (возврат A, 50), pay2 свободный, pay3 (возврат B, перевод), pay4 (отрицательная строка без привязки, C), pay5 (возврат без способа, C)
insert into payments (id, player_id, amount, paid_on, method, recorded_by, cancels) values
  (pg_temp.id('pay1'), pg_temp.id('p1'), 100, '2026-11-05', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('r_pay1'), pg_temp.id('p1'), -50, '2026-11-06', 'Наличные', pg_temp.id('a1'), pg_temp.id('pay1')),
  (pg_temp.id('pay2'), pg_temp.id('p2'), 60, '2026-11-05', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('pay3'), pg_temp.id('p3'), 80, '2026-11-05', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('r_pay3'), pg_temp.id('p3'), -80, '2026-11-06', 'Перевод', pg_temp.id('a1'), pg_temp.id('pay3')),
  (pg_temp.id('pay4'), pg_temp.id('p4'), 40, '2026-11-05', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('neg4'), pg_temp.id('p4'), -10, '2026-11-06', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('pay5'), pg_temp.id('p5'), 50, '2026-11-05', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('r_pay5'), pg_temp.id('p5'), -50, '2026-11-06', null, pg_temp.id('a1'), pg_temp.id('pay5')),
  (pg_temp.id('pay6'), pg_temp.id('p6'), 40, '2026-11-05', 'Наличные', pg_temp.id('a3'), null),
  (pg_temp.id('r_pay6'), pg_temp.id('p6'), -100, '2026-11-06', 'Наличные', pg_temp.id('a3'), pg_temp.id('pay6')),
  (pg_temp.id('pay7'), pg_temp.id('p7'), 30, '2026-11-05', 'Наличные', pg_temp.id('a3'), null);
-- сбор: cA (возврат A по участнику), cC (возврат без способа, C)
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method, recorded_by) values
  (pg_temp.id('cA'), pg_temp.id('camp'), pg_temp.id('cpA'), pg_temp.id('p1'), 70, '2026-11-10', 'booking', 'Наличные', pg_temp.id('a1')),
  (pg_temp.id('r_cA'), pg_temp.id('camp'), pg_temp.id('cpA'), pg_temp.id('p1'), -20, '2026-11-12', 'refund', 'Наличные', pg_temp.id('a1')),
  (pg_temp.id('cC'), pg_temp.id('camp'), pg_temp.id('cpC'), pg_temp.id('p2'), 70, '2026-11-10', 'booking', 'Наличные', pg_temp.id('a1')),
  (pg_temp.id('r_cC'), pg_temp.id('camp'), pg_temp.id('cpC'), pg_temp.id('p2'), -10, '2026-11-12', 'refund', null, pg_temp.id('a1'));
insert into match_payments (id, match_id, player_id, amount, paid_on, method, recorded_by, cancels) values
  (pg_temp.id('mm'), pg_temp.id('m'), pg_temp.id('p1'), 30, '2026-11-08', 'Наличные', pg_temp.id('a2'), null),
  (pg_temp.id('r_mm'), pg_temp.id('m'), pg_temp.id('p1'), -80, '2026-11-09', 'Наличные', pg_temp.id('a2'), pg_temp.id('mm'));
insert into tournament_payments (id, tournament_id, player_id, amount, paid_on, method, recorded_by, cancels) values
  (pg_temp.id('tt'), pg_temp.id('t'), pg_temp.id('p1'), 40, '2026-11-09', 'Наличные', pg_temp.id('a2'), null),
  (pg_temp.id('r_tt'), pg_temp.id('t'), pg_temp.id('p1'), -40, '2026-11-10', 'Наличные', pg_temp.id('a2'), pg_temp.id('tt'));
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, cancels, op, recorded_by) values
  (pg_temp.id('svc'), 'equipment', pg_temp.id('ind'), pg_temp.id('p1'), 25, '2026-11-11', 'Наличные', null, 'payment', pg_temp.id('a1')),
  (pg_temp.id('r_svc'), 'equipment', pg_temp.id('ind'), pg_temp.id('p1'), -5, '2026-11-12', 'Наличные', null, 'refund', pg_temp.id('a1'));
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

select as_user(pg_temp.id('owner'));
create temp table income_before on commit drop as select public.owner_income_summary('2026-01-01', '2026-12-31') j;
grant select on income_before to authenticated;
reset role;
create temp table jr_before on commit drop as select (select count(*) from payments) p, (select count(*) from camp_payments) c,
  (select count(*) from match_payments) m, (select count(*) from tournament_payments) t, (select count(*) from service_payments) s;

-- А16/А18: классификация возвратных строк
select is((select string_agg(rtype || ':' || cls || ':' || coalesce(reason, ''), ', ' order by rtype, cls, coalesce(reason, ''), rid)
             from owner_private.cash_returns(pg_temp.id('clubA'))),
  'camp_payments:A:, camp_payments:C:method_missing, match_payments:A:, payments:A:, payments:A:, payments:B:non_cash, payments:C:method_missing, payments:C:unlinked_negative, service_payments:A:, tournament_payments:A:',
  'А18: классы A, B, C по пяти журналам с причинами');
select is((select string_agg(sid::text, ',' order by sid) from owner_private.cash_sources(pg_temp.id('clubA')) where disputed),
  (select string_agg(x::text, ',' order by x) from (values (pg_temp.id('pay1')), (pg_temp.id('pay3')), (pg_temp.id('pay5')), (pg_temp.id('cA')),
     (pg_temp.id('cC')), (pg_temp.id('mm')), (pg_temp.id('tt')), (pg_temp.id('pay6')), (pg_temp.id('svc'))) v(x)),
  'А18: до выдач спорны все источники этапа 1 (отмена или возврат по ним) плюс непривязанный возврат услуги (надмножество)');
select is((select count(*)::int from owner_private.cash_sources(pg_temp.id('clubA')) where not disputed), 3, 'А18: не спорны только pay2, pay4 и pay7');

-- А1/А9: реестр: администратор видит возвраты по своим платежам, получатель все
select as_user(pg_temp.id('a1'));
select is((select jsonb_array_length(public.cash_refund_registry() -> 'returns')), 6, 'А1: администратор 1 видит возвраты по своим платежам (A 3, B 1, C 2)');
select is((select count(*)::int from jsonb_array_elements(public.cash_refund_registry() -> 'returns') e where e ->> 'class' = 'A'), 3, 'А1: из них наличных A три');
select is((public.cash_refund_registry() ->> 'free')::numeric, 495::numeric, 'А3: свободный остаток администратора 1 учитывает и спорные платежи (495)');
select as_user(pg_temp.id('owner'));
select is((select jsonb_array_length(public.cash_refund_registry() -> 'returns')), 10, 'А1: получатель видит все возвраты клуба');
select is((public.cash_refund_registry() ->> 'free')::numeric, 0::numeric, 'А3: у получателя пока нет подтверждённых наличных');
reset role;

-- А9: права ролей
select as_user(pg_temp.id('owner2'));
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 10, null, gen_random_uuid())$$, pg_temp.id('r_pay1')), '42501', null, 'А9: другой Owner не выдает возврат');
select throws_ok($$select public.cash_refund_registry()$$, '42501', null, 'А9: другой Owner не видит реестр');
select as_user(pg_temp.id('coach'));
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 10, null, gen_random_uuid())$$, pg_temp.id('r_pay1')), '42501', null, 'А9: тренер отклонен');
select as_user(pg_temp.id('parent'));
select throws_ok($$select public.cash_refund_registry()$$, '42501', null, 'А9: родитель отклонен');
reset role;
set local role anon;
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 10, null, gen_random_uuid())$$, pg_temp.id('r_pay1')), '42501', null, 'А9: anon отклонен');
reset role;

-- А2/А6/А10: выдача части администратором, автораспределение с приоритетом возвращаемого платежа
select as_user(pg_temp.id('a1'));
create temp table f1 on commit drop as select public.cash_refund_issue('payments', pg_temp.id('r_pay1'), 30, 'выдал родителю', pg_temp.id('k1')) j;
grant select on f1 to authenticated;
select is((select j ->> 'status' from f1), 'issued', 'А2: часть выдана');
select is((select j ->> 'holder_kind' from f1), 'admin', 'А2: держатель администратор');
reset role;
select is((select count(*)::int from owner_private.cash_refund_allocations where funding_id = (select (j ->> 'id')::uuid from f1) and kind = 'source'
            and source_type = 'payments' and source_id = pg_temp.id('pay1') and amount = 30), 1, 'А6: 30 распределено на возвращаемый платеж pay1 (приоритет)');
select as_user(pg_temp.id('a1'));
select is((select (e ->> 'available')::numeric from jsonb_array_elements(public.cash_handover_my_balance() -> 'items') e where e ->> 'id' = pg_temp.id('pay1')::text), 70::numeric, 'А6: по pay1 доступно 70 после распределения');
select is(public.cash_refund_issue('payments', pg_temp.id('r_pay1'), 30, 'выдал родителю', pg_temp.id('k1')) ->> 'id', (select j ->> 'id' from f1), 'А10: тот же ключ и данные возвращают прежнюю часть');
reset role;
select is((select count(*)::int from owner_private.cash_refund_fundings where request_id = pg_temp.id('k1')), 1, 'А10: часть одна');
select is((select count(*)::int from public.audit_log where action = 'cash_refund.issue' and entity_id = (select (j ->> 'id')::uuid from f1)), 1, 'А10: аудит один');
select as_user(pg_temp.id('a1'));
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 31, 'выдал родителю', %L)$$, pg_temp.id('r_pay1'), pg_temp.id('k1')), '22023', 'request id reused', 'А10: тот же ключ с другой суммой отклонен');
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 21, null, gen_random_uuid())$$, pg_temp.id('r_pay1')), '22023', 'amount exceeds unfunded', 'А3: больше невыданного остатка возврата отклонено');
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 10, null, null)$$, pg_temp.id('r_pay1')), '22023', 'request id required', 'А10: без ключа отклонено');
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 0, null, gen_random_uuid())$$, pg_temp.id('r_pay1')), '22023', 'bad amount', 'А3: нулевая сумма отклонена');
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 10, null, gen_random_uuid())$$, pg_temp.id('r_pay3')), '22023', 'return not supported', 'А16: возврат не наличными (B) не финансируется');
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 10, null, gen_random_uuid())$$, pg_temp.id('r_pay5')), '22023', 'return not supported', 'А16: возврат без способа оплаты (C) не финансируется');
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 5, null, gen_random_uuid())$$, pg_temp.id('neg4')), '22023', 'return not supported', 'А16: отрицательная строка без привязки (C) не финансируется');
select throws_ok(format($$select public.cash_refund_issue('camp_payments', %L, 5, null, gen_random_uuid())$$, pg_temp.id('r_cC')), '22023', 'return not supported', 'А16: свободный возврат сбора без способа оплаты не финансируется');
select throws_ok($$select public.cash_refund_issue('payments', gen_random_uuid(), 5, null, gen_random_uuid())$$, '22023', 'not found', 'А16: несуществующий возврат');
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 5, null, gen_random_uuid())$$, pg_temp.id('pay1')), '22023', 'not found', 'А16: положительный платеж не является возвратом');
reset role;

-- А4/А5: резерв ожидающей передачи недоступен; ошибка при нехватке, отмена передачи освобождает
select as_user(pg_temp.id('a3'));
create temp table hr on commit drop as select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay7'), 'amount', 30)), null, pg_temp.id('h3')) j;
grant select on hr to authenticated;
select is((public.cash_refund_registry() ->> 'free')::numeric, 40::numeric, 'А4: резерв 30 вычтен из свободного остатка (70 минус 30)');
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 41, null, gen_random_uuid())$$, pg_temp.id('r_pay6')), '22023', 'insufficient free balance', 'А4: резерв недоступен для возврата');
select is((select j ->> 'status' from hr), 'pending', 'А4: передача сама не отменяется');
select is(public.cash_handover_cancel((select (j ->> 'id')::uuid from hr), pg_temp.id('c3')) ->> 'status', 'cancelled', 'А19: отмена с ключом');
select is(public.cash_refund_issue('payments', pg_temp.id('r_pay6'), 41, null, pg_temp.id('k3')) ->> 'amount', '41.00', 'А4: после отмены передачи деньги доступны');
select throws_ok(format($$select public.cash_handover_cancel(%L, null)$$, (select j ->> 'id' from hr)), '22023', 'request id required', 'А19: отмена без ключа отклонена');
reset role;

-- А5: смешанный возврат: часть администратора 30 (уже выдана), часть получателя 20
select as_user(pg_temp.id('a1'));
create temp table h1 on commit drop as select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay2'), 'amount', 50)), null, pg_temp.id('h1')) j;
grant select on h1 to authenticated;
select as_user(pg_temp.id('owner'));
select is(public.cash_handover_decide((select (j ->> 'id')::uuid from h1), true, null, null, pg_temp.id('d1')) ->> 'status', 'confirmed', 'А5: получатель подтвердил передачу 50, это его остаток');
select is((public.cash_refund_registry() ->> 'free')::numeric, 50::numeric, 'А3: свободный остаток получателя 50');
select throws_ok(format($$select public.cash_refund_issue('match_payments', %L, 60, null, gen_random_uuid())$$, pg_temp.id('r_mm')), '22023', 'insufficient free balance', 'А3: больше остатка получателя отклонено');
create temp table f2 on commit drop as select public.cash_refund_issue('payments', pg_temp.id('r_pay1'), 20, 'из денег Димы', pg_temp.id('k2')) j;
grant select on f2 to authenticated;
select is((select j ->> 'holder_kind' from f2), 'receiver', 'А5: вторая часть смешанного возврата выдана получателем');
select is((public.cash_refund_registry() ->> 'free')::numeric, 30::numeric, 'А3: остаток получателя 30');
select is((public.cash_refund_registry() ->> 'open_obligation')::numeric, 20::numeric, 'А5: обязательство Дима и клуб 20 только на часть Димы');
reset role;
select is((select count(*)::int from owner_private.cash_refund_allocations where funding_id = (select (j ->> 'id')::uuid from f2) and kind = 'item' and amount = 20), 1, 'А6: часть получателя распределена на позицию подтверждённой передачи');
select is((select coalesce(sum(a.amount), 0) from owner_private.cash_refund_allocations a join owner_private.cash_refund_fundings f on f.id = a.funding_id where f.status = 'issued' and f.refund_id = pg_temp.id('r_pay1')), 50::numeric, 'А6: сумма распределений равна сумме частей (30 + 20)');
select is((select count(*)::int from owner_private.cash_returns(pg_temp.id('clubA')) where rid = pg_temp.id('r_pay1') and unfunded = 0), 1, 'А5: возврат полностью профинансирован двумя частями');
select is((select disputed from owner_private.cash_sources(pg_temp.id('clubA')) where sid = pg_temp.id('pay1')), false, 'А14: после полного финансирования pay1 больше не спорный');
select is((select disputed from owner_private.cash_sources(pg_temp.id('clubA')) where sid = pg_temp.id('pay3')), true, 'А14: pay3 (возврат не наличными) остается спорным');
select is((select disputed from owner_private.cash_sources(pg_temp.id('clubA')) where sid = pg_temp.id('pay5')), true, 'А14: pay5 (возврат без способа) остается спорным');
select is((select disputed from owner_private.cash_sources(pg_temp.id('clubA')) where sid = pg_temp.id('pay6')), true, 'А14: pay6 с частично выданным возвратом остается спорным');
select as_user(pg_temp.id('a1'));
select is(public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay1'), 'amount', 70)), null, pg_temp.id('h2')) ->> 'status', 'pending', 'А14: после полного финансирования остаток pay1 (70) можно передать, create и cash_state согласованы');
select throws_ok(format($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', %L, 'amount', 10)), null, gen_random_uuid())$$, pg_temp.id('pay3')), '22023', 'payment disputed', 'А14: pay3 в передачу не входит');
select throws_ok(format($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', %L, 'amount', 10)), null, gen_random_uuid())$$, pg_temp.id('pay6')), '42501', null, 'А14: чужой платеж и так не входит');
reset role;

-- А7: отмена частей
select as_user(pg_temp.id('a2'));
select throws_ok(format($$select public.cash_refund_void(%L, 'чужая', gen_random_uuid())$$, (select j ->> 'id' from f1)), '42501', 'forbidden', 'А7: чужую часть администратор не отменяет');
select as_user(pg_temp.id('a1'));
select throws_ok(format($$select public.cash_refund_void(%L, '  ', gen_random_uuid())$$, (select j ->> 'id' from f1)), '22023', 'reason required', 'А7: отмена без причины отклонена');
create temp table v1 on commit drop as select public.cash_refund_void((select (j ->> 'id')::uuid from f1), 'ошибся суммой', pg_temp.id('kv1')) j;
grant select on v1 to authenticated;
select is((select j ->> 'status' from v1), 'voided', 'А7: часть администратора отменена');
select is(public.cash_refund_void((select (j ->> 'id')::uuid from f1), 'ошибся суммой', pg_temp.id('kv1')) ->> 'status', 'voided', 'А10: повтор отмены с тем же ключом возвращает прежний результат');
select throws_ok(format($$select public.cash_refund_void(%L, 'другая причина', %L)$$, (select j ->> 'id' from f1), pg_temp.id('kv1')), '22023', 'request id reused', 'А10: тот же ключ с другой причиной отклонен');
select throws_ok(format($$select public.cash_refund_void(%L, 'снова', gen_random_uuid())$$, (select j ->> 'id' from f1)), '22023', 'already voided', 'А7: повторная отмена другим ключом: already voided');
select throws_ok(format($$select public.cash_refund_issue('payments', %L, 5, null, %L)$$, pg_temp.id('r_pay1'), pg_temp.id('kv1')), '22023', 'request id reused', 'А10: ключ отмены нельзя использовать для выдачи');
reset role;
select is((select count(*)::int from public.audit_log where action = 'cash_refund.void' and entity_id = (select (j ->> 'id')::uuid from f1)), 1, 'А10: аудит отмены один');
select is((select disputed from owner_private.cash_sources(pg_temp.id('clubA')) where sid = pg_temp.id('pay1')), true, 'А14: после отмены части pay1 снова спорный');
select is((select refunded from owner_private.cash_state(pg_temp.id('clubA')) where sid = pg_temp.id('pay1')), 0::numeric, 'А7: распределения отмененной части не учитываются');
-- получатель отменяет свою часть: обязательство закрывается записью void
select as_user(pg_temp.id('owner'));
select is(public.cash_refund_void((select (j ->> 'id')::uuid from f2), 'вернул в кассу', pg_temp.id('kv2')) ->> 'status', 'voided', 'А7: получатель отменил свою часть');
select is((public.cash_refund_registry() ->> 'open_obligation')::numeric, 0::numeric, 'А7: запись void закрыла обязательство');
select is((public.cash_refund_registry() ->> 'free')::numeric, 50::numeric, 'А7: остаток получателя восстановлен');
create temp table f3 on commit drop as select public.cash_refund_issue('payments', pg_temp.id('r_pay1'), 20, null, pg_temp.id('k4')) j;
grant select on f3 to authenticated;
reset role;
insert into owner_private.cash_settlement_entries (club_id, kind, amount, recorded_by, comment) values (pg_temp.id('clubA'), 'repayment', 20, pg_temp.id('owner'), 'тест: погашение');
select as_user(pg_temp.id('owner'));
select throws_ok(format($$select public.cash_refund_void(%L, 'после погашения', gen_random_uuid())$$, (select j ->> 'id' from f3)), '22023', 'obligation settled', 'А7: часть, по которой обязательство погашено, не отменяется');
reset role;

-- А8: таблицы закрыты и неизменяемы
select as_user(pg_temp.id('a1'));
select throws_ok($$insert into owner_private.cash_refund_fundings (club_id, refund_type, refund_id, holder_kind, holder_id, amount, registered_by, request_id, fingerprint)
  values (gen_random_uuid(), 'payments', gen_random_uuid(), 'admin', gen_random_uuid(), 1, gen_random_uuid(), gen_random_uuid(), 'x')$$, '42501', null, 'А8: прямая вставка от authenticated отклонена');
select throws_ok($$select count(*) from owner_private.cash_settlement_entries$$, '42501', null, 'А8: журнал обязательства закрыт для authenticated');
reset role;
select throws_ok($$update owner_private.cash_refund_fundings set amount = 1$$, '42501', 'funding is immutable', 'А8: сумма части не меняется');
select throws_ok($$delete from owner_private.cash_refund_fundings$$, '42501', 'cash history is immutable', 'А8: части не удаляются');
select throws_ok($$update owner_private.cash_refund_allocations set amount = 1$$, '42501', 'history record is immutable', 'А8: распределения не меняются');
select throws_ok($$delete from owner_private.cash_refund_allocations$$, '42501', 'cash history is immutable', 'А8: распределения не удаляются');
select throws_ok($$update owner_private.cash_settlement_entries set amount = 1$$, '42501', 'history record is immutable', 'А8: обязательство не меняется');
select throws_ok($$delete from owner_private.cash_settlement_entries$$, '42501', 'cash history is immutable', 'А8: записи обязательства не удаляются');
select throws_ok($$truncate owner_private.cash_refund_fundings cascade$$, '42501', 'cash history is immutable', 'А8: очистка частей запрещена');

-- А13: доходы и журналы платежей не изменились
select as_user(pg_temp.id('owner'));
select is(public.owner_income_summary('2026-01-01', '2026-12-31'), (select j from income_before), 'А13: Owner income не изменился после возвратов и передач');
reset role;
select is(row((select count(*) from payments), (select count(*) from camp_payments), (select count(*) from match_payments), (select count(*) from tournament_payments), (select count(*) from service_payments)),
          row((select p from jr_before), (select c from jr_before), (select m from jr_before), (select t from jr_before), (select s from jr_before)), 'А13: журналы платежей не менялись');

-- А19: сигнатуры и порядок блокировок
select is(to_regprocedure('public.cash_handover_cancel(uuid)') is null, true, 'А19: старая cash_handover_cancel(uuid) удалена');
select is(to_regprocedure('public.cash_handover_cancel(uuid,uuid)') is not null, true, 'А19: новая cash_handover_cancel(uuid, uuid) есть');
select is((select count(*)::int from (select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and (p.proname like 'cash\_handover\_%' or p.proname like 'cash\_refund\_%') group by p.proname having count(*) > 1) q), 0, 'А19: у каждой cash_handover_* и cash_refund_* ровно одна перегрузка');
select is((select coalesce(string_agg(n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', '), '')
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where ((n.nspname = 'public' and (p.proname like 'cash\_handover\_%' or p.proname like 'cash\_refund\_%')) or (n.nspname = 'owner_private' and p.proname like 'cash\_%'))
    and lower(p.prosrc) like '%for update%' and lower(p.prosrc) like '%pg_advisory_xact_lock%'
    and position('for update' in lower(p.prosrc)) < length(substring(lower(p.prosrc) from '^.*pg_advisory_xact_lock'))),
  '', 'А17: во всех cash_* RPC все advisory-блокировки идут раньше первого FOR UPDATE');

select * from finish();
rollback;
