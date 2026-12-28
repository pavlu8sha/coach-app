-- 0479 (#1228): возврат за мероприятие. Условия В1–В10: docs/acceptance/club-event-refunds-0479.md. Данные вымышленные, все откатывается.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('0479/' || k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(k), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.today() returns date language sql stable as $$ select public.tbilisi_day((select public.club_tz()), now()) $$;
create function pg_temp.pay(p text, a numeric, m text, k text, e text default 'event') returns uuid language sql as $$
  select (public.club_event_pay(pg_temp.id(e), pg_temp.id(p), a, m, pg_temp.today() - 3, pg_temp.id(k)) ->> 'payment_id')::uuid $$;
-- Возврат по платежу, записанному с ключом src
create function pg_temp.refund(src text, a numeric, k text, m text default 'Перевод', d date default null, why text default 'Болезнь', mine boolean default false, p text default 'kid', e text default 'event') returns uuid language sql as $$
  select public.club_event_record_refund(pg_temp.id(e), pg_temp.id(p), (select id from public.service_payments where request_id = pg_temp.id(src)), a, m, coalesce(d, pg_temp.today() - 1), why, pg_temp.id(k), mine) $$;
create function pg_temp.src(k text, p text default 'kid', e text default 'event') returns jsonb language sql stable as $$
  select x from jsonb_array_elements(public.club_event_refund_sources(pg_temp.id(e), pg_temp.id(p)) -> 'payments') x
   where x ->> 'payment_id' = (select id::text from public.service_payments where request_id = pg_temp.id(k)) $$;
create function pg_temp.part(p text) returns jsonb language sql stable as $$
  select x from jsonb_array_elements(public.club_event_participants_list(pg_temp.id('event'))) x where x ->> 'player_id' = pg_temp.id(p)::text $$;

insert into clubs (id, name) values (pg_temp.id('club'), 'Клуб А'), (pg_temp.id('other'), 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.id('staff'), 99047901, 'Анна', true, pg_temp.id('club')), (pg_temp.id('staff2'), 99047902, 'Борис', true, pg_temp.id('club')),
  (pg_temp.id('parent'), 99047903, 'Родитель', false, pg_temp.id('club')), (pg_temp.id('foreign'), 99047904, 'Чужой админ', true, pg_temp.id('other')),
  (pg_temp.id('owner'), 99047905, 'Получатель', false, pg_temp.id('club')), (pg_temp.id('local'), 99047906, 'Локальный админ', false, pg_temp.id('club')),
  (pg_temp.id('coach'), 99047907, 'Тренер', false, pg_temp.id('club'));
insert into location_admins (user_id, location) values (pg_temp.id('local'), 'Isani');
insert into groups (id, club_id, name) values (pg_temp.id('group'), pg_temp.id('club'), 'U9');
insert into coach_groups (user_id, group_id) values (pg_temp.id('coach'), pg_temp.id('group'));
insert into club_settings (club_id, key, scope, value) values (pg_temp.id('club'), 'parent_debt_enabled', '', 'true');
insert into players (id, club_id, full_name, status, group_id) values (pg_temp.id('kid'), pg_temp.id('club'), 'Игрок 1', 'active', pg_temp.id('group')),
  (pg_temp.id('kid2'), pg_temp.id('club'), 'Игрок 2', 'active', pg_temp.id('group'));
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) select pg_temp.id(k), pg_temp.id('parent'), 'v', now() from unnest(array['kid', 'kid2']) k;
insert into owner_private.grants (user_id, role, club_id, note) values (pg_temp.id('owner'), 'owner', pg_temp.id('club'), 'тест');
insert into owner_private.cash_receivers (club_id, user_id) values (pg_temp.id('club'), pg_temp.id('owner'));
insert into club_events (id, club_id, name, starts_on, base_price, status) values (pg_temp.id('event'), pg_temp.id('club'), 'Поход', current_date, 135, 'active'),
  (pg_temp.id('event2'), pg_temp.id('club'), 'Кино', current_date, 55, 'active');
insert into club_event_participants (id, event_id, player_id) values (pg_temp.id('reg'), pg_temp.id('event'), pg_temp.id('kid')),
  (pg_temp.id('reg2'), pg_temp.id('event'), pg_temp.id('kid2')), (pg_temp.id('reg3'), pg_temp.id('event2'), pg_temp.id('kid'));

select pg_temp.actor('staff');
select pg_temp.pay('kid', 135, 'Перевод', 'bank'), pg_temp.pay('kid', 30, 'Наличные', 'cash'), pg_temp.pay('kid2', 100, 'Перевод', 'bank2');
select club_event_participant_cancel(pg_temp.id('reg'));
select is((select count(*)::int from service_payments where op = 'refund' and ref_id = pg_temp.id('event')), 0, 'В1: отмена записи сама возврата не создает');

-- Временные таблицы с теми же именами не уводят функции
create temp table club_events (junk int); create temp table club_event_participants (junk int); create temp table service_payments (junk int); create temp table users (junk int); create temp table audit_log (junk int);
select ok(public.club_event_record_refund(pg_temp.id('event'), pg_temp.id('kid'), (select id from public.service_payments where request_id = pg_temp.id('bank')), 40, 'Перевод', pg_temp.today() - 1, 'Болезнь', pg_temp.id('r1')) is not null,
  '[public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)] direct');
select is((public.club_event_refund_sources(pg_temp.id('event'), pg_temp.id('kid')) ->> 'refunded')::numeric, 40::numeric, '[public.club_event_refund_sources(uuid,uuid)] direct');
drop table pg_temp.club_events, pg_temp.club_event_participants, pg_temp.service_payments, pg_temp.users, pg_temp.audit_log;

-- В1, В2, В3
select ok((select amount = -40 and op = 'refund' and kind = 'event' and paid_on = pg_temp.today() - 1 and method = 'Перевод' and note = 'Болезнь' and recorded_by = pg_temp.id('staff')
                  and cancels = (select id from service_payments where request_id = pg_temp.id('bank')) from service_payments where request_id = pg_temp.id('r1')), 'В1: строка возврата хранит сумму, дату, способ, причину, автора и исходный платеж');
select is(pg_temp.refund('bank', 40, 'r1'), (select id from service_payments where request_id = pg_temp.id('r1')), 'В3: повтор возвращает ту же запись');
select throws_ok($$ select pg_temp.refund('bank', 41, 'r1') $$, '22023', 'request id reused', 'В3: тот же ключ с другой суммой');
select throws_ok($$ select pg_temp.refund('bank', 40, 'r1', 'Перевод', null, 'Другая причина') $$, '22023', 'request id reused', 'В3: тот же ключ с другой причиной');
select throws_ok($$ select pg_temp.refund('bank', 40, 'bank') $$, '22023', 'request id reused', 'В3: ключ самого платежа занят');
select throws_ok($$ select pg_temp.refund('bank', 95.01, 'over') $$, '22023', 'refund exceeds remainder', 'В2: больше остатка нельзя, хотя есть второй платеж');
select is(pg_temp.src('bank') - 'payment_id' - 'refunds', jsonb_build_object('paid_on', pg_temp.today() - 3, 'method', 'Перевод', 'amount', 135.00, 'refunded', 40.00, 'remaining', 95.00, 'available', 95.00, 'blocked', null), 'контракт: платеж с остатком');
select is((pg_temp.src('bank') -> 'refunds' -> 0) - 'refund_id', jsonb_build_object('amount', 40.00, 'paid_on', pg_temp.today() - 1, 'method', 'Перевод', 'reason', 'Болезнь', 'recorded_by_name', 'Анна'), 'контракт: возврат внутри платежа');
select is(club_event_refund_sources(pg_temp.id('event'), pg_temp.id('kid')) - 'payments', '{"price":135,"gross":165,"refunded":40,"counted":125,"debt":0,"participant_status":"cancelled"}'::jsonb, 'контракт: итоги участника');
select throws_ok(format($$ select pg_temp.refund('bank', %s, 'bad') $$, a), '22023', 'bad amount', 'сумма ' || a) from unnest(array['0', '-1', '1.001', 'null', '''NaN''', '''Infinity''', '100000000']) a;
select throws_ok($$ select pg_temp.refund('bank', 1, 'bad', 'Перевод', pg_temp.today() + 1) $$, '22023', 'bad refund date', 'дата в будущем');
select throws_ok($$ select pg_temp.refund('bank', 1, 'bad', 'Перевод', pg_temp.today() - 4) $$, '22023', 'bad refund date', 'дата раньше платежа');
select throws_ok($$ select club_event_record_refund(pg_temp.id('event'), pg_temp.id('kid'), (select id from service_payments where request_id = pg_temp.id('bank')), 1, 'Перевод', null, 'Болезнь', pg_temp.id('bad')) $$, '22023', 'bad refund date', 'дата обязательна');
select throws_ok($$ select pg_temp.refund('bank', 1, 'bad', 'Перевод', null, '  аб ') $$, '22023', 'refund reason required', 'причина короче 3 символов');
select throws_ok($$ select pg_temp.refund('bank', 1, 'bad', 'Перевод', null, repeat('я', 201)) $$, '22023', 'refund reason required', 'причина длиннее 200 символов');
select throws_ok($$ select club_event_record_refund(pg_temp.id('event'), pg_temp.id('kid'), (select id from service_payments where request_id = pg_temp.id('bank')), 1, 'Перевод', pg_temp.today(), 'Болезнь', null) $$, '22023', 'request id required', 'ключ обязателен');
select throws_ok($$ select pg_temp.refund('bank2', 1, 'bad') $$, '22023', 'refund source unavailable', 'платеж другого участника');
select throws_ok($$ select pg_temp.refund('r1', 1, 'bad') $$, '22023', 'refund source unavailable', 'возврат нельзя вернуть');
select throws_ok($$ select pg_temp.refund('bank', 1, 'bad', 'Перевод', null, 'Болезнь', false, 'kid2', 'event2') $$, 'P0002', 'participant not found', 'игрок не в мероприятии');
select throws_ok($$ select pg_temp.refund('bank', 1, 'bad', 'Перевод', null, 'Болезнь', false, 'kid', 'none') $$, 'P0002', 'event not found', 'нет мероприятия');
select throws_ok($$ select pg_temp.refund('bank', 1, 'bad', 'Наличные', null, 'Болезнь', true) $$, '22023', 'refund method mismatch', 'В5: перевод не возвращается наличными');
select throws_ok($$ select pg_temp.refund('cash', 1, 'bad') $$, '22023', 'refund method mismatch', 'В5: наличные не возвращаются переводом');
select lives_ok($$ select pg_temp.refund('bank', 95, 'r2') $$, 'В1: второй частичный возврат до нуля');
select throws_ok($$ select pg_temp.refund('bank', 0.01, 'over2') $$, '22023', 'refund exceeds remainder', 'В2: остаток исчерпан');
select is(pg_temp.refund('bank', 40, 'r1'), (select id from service_payments where request_id = pg_temp.id('r1')), 'В3: повтор проходит и при нулевом остатке');
select is(pg_temp.src('bank') ->> 'blocked', 'refunded', 'контракт: возвращено полностью');
select ok((select amount = 135 and paid_on = pg_temp.today() - 3 and op = 'payment' from service_payments where request_id = pg_temp.id('bank')) and pg_temp.part('kid') ->> 'status' = 'cancelled', 'В1: исходный платеж и статус записи не изменились');
select is((select count(*)::int from service_payments where op = 'refund' and ref_id = pg_temp.id('event')), 2, 'отказы строк не оставили');

-- В4: отмененная запись
select is(pg_temp.part('kid') - array['id','player_id','full_name','group_id','group_name','player_status','status','base_price','individual_price','not_in_group'],
  '{"price":135,"counted":30,"gross":165,"refunded":135,"debt":0,"overpay":0,"obligation_cancelled":true,"pay_state":"debt"}'::jsonb, 'В4: отмененная запись без долга');
select ok((club_event_get(pg_temp.id('event')) -> 'finance') @> '{"counted":130,"debt":35,"overpay":0}', 'В4: итоги мероприятия за вычетом возвратов');
select is((select pg_temp.part('kid2') ->> 'debt'), '35.00', 'у соседа долг прежний');
select ok(club_event_pay(pg_temp.id('event'), pg_temp.id('kid'), 135, 'Перевод', pg_temp.today() - 3, pg_temp.id('bank')) @> '{"applied":false,"counted":30,"debt":0}', '[public.club_event_pay(uuid,uuid,numeric,text,date,uuid)] direct');
select ok(club_event_participant_set_price(pg_temp.id('reg'), 30, 'Закрыть запись') @> '{"applied":true,"price":30,"counted":30,"overpay":0}', '[public.club_event_participant_set_price(uuid,numeric,text)] direct');
select throws_ok($$ select club_event_participant_set_price(pg_temp.id('reg'), 29, 'Ниже засчитанного') $$, '22023', 'price below counted', '[public.club_event_participant_set_price(uuid,numeric,text)] legacy');
select club_event_participant_set_price(pg_temp.id('reg'), null, 'Вернуть общую цену');

-- В4: действующая запись, одинаковый долг везде
select lives_ok($$ select pg_temp.refund('bank2', 10, 'r3', 'Перевод', null, 'Скидка', false, 'kid2') $$, 'возврат действующему участнику');
select is(pg_temp.part('kid2') ->> 'debt', '45.00', '[public.club_event_participants_list(uuid,text)] direct');
select is(club_event_participants_list(pg_temp.id('event'), 'active') -> 0 ->> 'counted', '90.00', '[public.club_event_participants_list(uuid,text)] legacy');
select is((club_event_get(pg_temp.id('event')) -> 'finance' ->> 'debt')::numeric, 45::numeric, '[public.club_event_get(uuid)] direct');
select is(club_event_get(pg_temp.id('event')) -> 'finance', '{"counted":120,"debt":45,"overpay":0}'::jsonb, '[public.club_event_get(uuid)] legacy');
select is((select debt from club_dues() where kind = 'club_event' and player_id = pg_temp.id('kid2')), 45::numeric, '[public.club_dues()] direct');
select is((select paid from club_dues() where kind = 'club_event' and player_id = pg_temp.id('kid2')), 90::numeric, '[public.club_dues()] legacy');
select ok(club_event_pay(pg_temp.id('event'), pg_temp.id('kid2'), 5, 'Перевод', pg_temp.today(), pg_temp.id('more')) @> '{"applied":true,"counted":95,"debt":40,"overpay_added":0}', '[public.club_event_pay(uuid,uuid,numeric,text,date,uuid)] legacy');
select pg_temp.actor('parent');
select is((select debt from parent_dues() where kind = 'club_event' and player_id = pg_temp.id('kid2')), 40::numeric, '[public.parent_dues()] direct');
select is((select paid from parent_dues() where kind = 'club_event' and player_id = pg_temp.id('kid2')), 95::numeric, '[public.parent_dues()] legacy');
select is((select debt from parent_dues_with_payment_status() where kind = 'club_event' and player_id = pg_temp.id('kid2')), 40::numeric, '[public.parent_dues_with_payment_status()] direct');
select is((select paid from parent_dues_with_payment_status() where kind = 'club_event' and player_id = pg_temp.id('kid2')), 95::numeric, '[public.parent_dues_with_payment_status()] legacy');
select is((select count(*)::int from parent_dues() where kind = 'club_event' and player_id = pg_temp.id('kid') and title = 'Поход'), 0, 'В4: у отмененной записи родитель долга не видит');
select is((select array_agg((v ->> 'amount')::numeric order by (v ->> 'amount')::numeric) from jsonb_array_elements(parent_payment_history(pg_temp.id('kid'), 0, 50) -> 'rows') v where v ->> 'kind' = 'event'), array[-95, -40, 30, 135]::numeric[], 'В6: родитель видит платежи и возвраты раздельно, по одному разу');

-- В4: мероприятие отменено, затем открыто снова, запись восстановлена
select pg_temp.actor('staff');
select club_event_set_status(pg_temp.id('event'), 'cancelled');
select is(pg_temp.part('kid2') ->> 'debt', '0', 'В4: отмененное мероприятие долга не дает');
select lives_ok($$ select pg_temp.refund('bank2', 5, 'r4', 'Перевод', null, 'Отмена', false, 'kid2') $$, 'возврат после отмены мероприятия');
select club_event_set_status(pg_temp.id('event'), 'active');
select club_event_participant_restore(pg_temp.id('reg'));
select is(pg_temp.part('kid') ->> 'debt', '105.00', 'В4: после восстановления долг равен цене минус засчитанное');
select club_event_participant_cancel(pg_temp.id('reg'));

-- В6: каждый отчет содержит возврат один раз (165 + 105 платежей, 150 возвратов)
select is((select sum((v ->> 'amount')::numeric) from jsonb_array_elements(cash_report(pg_temp.today() - 5, pg_temp.today()) -> 'rows') v where v ->> 'kind' = 'Мероприятие'), 120::numeric, 'В6: отчет кассы');
select is((select array_agg((v ->> 'amount')::numeric order by (v ->> 'amount')::numeric) from jsonb_array_elements(cash_day_service(pg_temp.today() - 1)) v where v ->> 'what' = 'Мероприятие'), array[-95, -40, -10, -5]::numeric[], 'В6: касса дня возврата');
reset role;
select is((select sum(amount) from owner_private.income_rows(array[pg_temp.id('club')], pg_temp.today() - 5, pg_temp.today())), 120::numeric, 'В6: доходы');
select is((select sum(amount) from owner_private.income_dims(array[pg_temp.id('club')], pg_temp.today() - 5, pg_temp.today())), 120::numeric, 'В6: разрезы доходов');
select pg_temp.actor('owner');
select is((owner_event_budget('event', pg_temp.id('event')) ->> 'fact_income')::numeric, 120::numeric, 'В6: бюджет мероприятия');

-- В7: права
reset role;
select set_config('t.bank2', (select id::text from service_payments where request_id = pg_temp.id('bank2')), true);
create function pg_temp.club_a() returns text language sql stable as $$
  select md5(string_agg(x, '|' order by x)) from (select to_jsonb(t)::text x from public.service_payments t where ref_id = pg_temp.id('event') union all select to_jsonb(t)::text from public.club_event_participants t where event_id = pg_temp.id('event') union all select to_jsonb(t)::text from public.club_event_price_log t where event_id = pg_temp.id('event')) s $$;
select set_config('t.before', pg_temp.club_a(), true);
insert into users (id, telegram_id, display_name, is_admin, club_id) values (pg_temp.id('parentB'), 99047908, 'Родитель Б', false, pg_temp.id('other'));
insert into club_settings (club_id, key, scope, value) values (pg_temp.id('other'), 'parent_debt_enabled', '', 'true');
insert into players (id, club_id, full_name, status) values (pg_temp.id('kidB'), pg_temp.id('other'), 'Игрок Б', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.id('kidB'), pg_temp.id('parentB'), 'v', now());
insert into club_events (id, club_id, name, starts_on, base_price, status) values (pg_temp.id('eventB'), pg_temp.id('other'), 'Поход Б', current_date, 20.00, 'active');
insert into club_event_participants (event_id, player_id) values (pg_temp.id('eventB'), pg_temp.id('kidB'));
select pg_temp.actor('owner');
select throws_ok($$ select club_event_refund_sources(pg_temp.id('event'), pg_temp.id('kid')) $$, '42501', 'forbidden', 'В7: владелец без прав администратора не читает');
do $$ declare a text; begin
  foreach a in array array['parent', 'coach', 'local', 'foreign'] loop
    perform pg_temp.actor(a);
    begin perform public.club_event_refund_sources(pg_temp.id('event'), pg_temp.id('kid')); raise exception 'доступ есть'; exception when insufficient_privilege then null; end;
    begin perform public.club_event_record_refund(pg_temp.id('event'), pg_temp.id('kid2'), gen_random_uuid(), 1, 'Перевод', pg_temp.today(), 'Болезнь', gen_random_uuid()); raise exception 'доступ есть'; exception when insufficient_privilege then null; end;
  end loop;
end $$;
select pass('В7: родитель, тренер, локальный админ и админ другого клуба получают 42501');
select pg_temp.actor('foreign');
select is((select count(*)::int from service_payments where ref_id = pg_temp.id('event')), 0, '[public.service_payments] rls');
-- Администратор другого клуба: отказ или только свои строки, данные клуба А прежние (сверка ниже)
select throws_ok($$ select club_event_record_refund(pg_temp.id('event'), pg_temp.id('kid2'), current_setting('t.bank2')::uuid, 1, 'Перевод', pg_temp.today(), 'Болезнь', pg_temp.id('x')) $$, '42501', 'forbidden', '[public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)] cross-club');
select throws_ok($$ select club_event_refund_sources(pg_temp.id('event'), pg_temp.id('kid2')) $$, '42501', 'forbidden', '[public.club_event_refund_sources(uuid,uuid)] cross-club');
select throws_ok($$ select club_event_pay(pg_temp.id('event'), pg_temp.id('kid2'), 1, 'Перевод', pg_temp.today(), pg_temp.id('x')) $$, '42501', 'forbidden', '[public.club_event_pay(uuid,uuid,numeric,text,date,uuid)] cross-club');
select throws_ok($$ select club_event_participant_set_price(pg_temp.id('reg2'), 500, 'Чужая цена') $$, '42501', 'forbidden', '[public.club_event_participant_set_price(uuid,numeric,text)] cross-club');
select throws_ok($$ select club_event_get(pg_temp.id('event')) $$, '42501', 'forbidden', '[public.club_event_get(uuid)] cross-club');
select throws_ok($$ select club_event_participants_list(pg_temp.id('event')) $$, '42501', 'forbidden', '[public.club_event_participants_list(uuid,text)] cross-club');
select throws_ok($$ select payment_method_change('service_payments', current_setting('t.bank2')::uuid, 'Наличные', 'Перевод') $$, 'P0002', 'payment not found', '[public.payment_method_change(text,uuid,text,text)] cross-club');
select is((select array_agg(player_id || ':' || debt) from club_dues()), array[pg_temp.id('kidB') || ':20.00'], '[public.club_dues()] cross-club');
select pg_temp.actor('parentB');
select is((select array_agg(player_id || ':' || debt) from parent_dues()), array[pg_temp.id('kidB') || ':20.00'], '[public.parent_dues()] cross-club');
select is((select array_agg(player_id || ':' || debt) from parent_dues_with_payment_status()), array[pg_temp.id('kidB') || ':20.00'], '[public.parent_dues_with_payment_status()] cross-club');
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$ select club_event_refund_sources(pg_temp.id('event'), pg_temp.id('kid')) $$, '42501', 'not authenticated', 'В7: без входа отказ');
select pg_temp.actor('staff');
select throws_ok($$ insert into service_payments (kind, ref_id, player_id, amount, op) values ('event', pg_temp.id('event'), pg_temp.id('kid'), -1, 'refund') $$, '42501', null, 'В7: прямой INSERT закрыт');
select throws_ok($$ update service_payments set amount = -1 where op = 'refund' $$, '42501', null, 'В7: прямой UPDATE закрыт');
select throws_ok($$ delete from service_payments where op = 'refund' $$, '42501', null, 'В7: прямой DELETE закрыт');
reset role;
select is((select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('club_event_refund_sources', 'club_event_record_refund', 'club_event_refund_state', 'service_payments_event_refund_guard')
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') <> (p.proname in ('club_event_refund_sources', 'club_event_record_refund')))), null, 'В7: права функций');

select is(pg_temp.club_a(), current_setting('t.before'), 'В7: после попыток другого клуба данные клуба А прежние');

-- В8: триггер держит правила и без функции (роль базы, администратор в сессии)
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('staff'))::text, true);
create function pg_temp.raw(a numeric, m text default 'Перевод', d date default null, why text default 'Болезнь', src text default 'bank2', p text default 'kid2') returns void language sql as $$
  insert into public.service_payments (kind, ref_id, player_id, op, amount, cancels, paid_on, method, note, request_id)
  values ('event', pg_temp.id('event'), pg_temp.id(p), 'refund', a, (select id from public.service_payments where request_id = pg_temp.id(src)), coalesce(d, pg_temp.today()), m, why, gen_random_uuid()) $$;
select throws_ok($$ select pg_temp.raw(-85.01) $$, '22023', 'refund exceeds remainder', 'В8: остаток');
select throws_ok($$ select pg_temp.raw(-1, 'Наличные') $$, '22023', 'refund method mismatch', 'В8: способ');
select throws_ok($$ select pg_temp.raw(-1, 'Перевод', pg_temp.today() + 1) $$, '22023', 'bad refund date', 'В8: дата');
select throws_ok($$ select pg_temp.raw(-1, 'Перевод', null, ' ') $$, '22023', 'refund reason required', 'В8: причина');
select throws_ok($$ select pg_temp.raw(-1, 'Перевод', null, 'Болезнь', 'bank2', 'kid') $$, '22023', 'refund source unavailable', 'В8: чужой платеж');
select throws_ok($$ select pg_temp.raw(1) $$, '22023', 'bad amount', 'В8: знак суммы');
select throws_ok($$ insert into service_payments (kind, ref_id, player_id, op, amount, cancels, paid_on, method, request_id) select kind, ref_id, player_id, 'reversal', -amount, id, paid_on, method, gen_random_uuid() from service_payments where request_id = pg_temp.id('bank2') $$, null, null, 'В8: отмены платежа мероприятия по-прежнему нет');
select throws_ok($$ insert into service_payments (kind, ref_id, player_id, op, amount, paid_on, method, request_id) values ('event', pg_temp.id('event'), pg_temp.id('kid'), 'payment', 1, pg_temp.today(), 'Перевод', gen_random_uuid()) $$, '55000', 'participant cancelled', '[public.service_payments] preserve-service_payments_event_guard');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('foreign'))::text, true);
select throws_ok($$ select pg_temp.raw(-1) $$, '42501', 'forbidden', 'В8: чужой клуб');

-- В9: способ
select pg_temp.actor('staff');
select throws_ok($$ select payment_method_change('service_payments', (select id from service_payments where request_id = pg_temp.id('bank2')), 'Наличные', 'Перевод') $$, '55000', 'payment refunded', '[public.payment_method_change(text,uuid,text,text)] direct');
select is(payment_method_change('service_payments', (select id from service_payments where request_id = pg_temp.id('more')), 'Наличные', 'Перевод') ->> 'changed', 'true', '[public.payment_method_change(text,uuid,text,text)] legacy');
select payment_method_change('service_payments', (select id from service_payments where request_id = pg_temp.id('more')), 'Перевод', 'Наличные');

-- В5: наличные сотрудника
select ok(pg_temp.src('cash') @> '{"remaining":30,"available":30,"blocked":null}', 'В5: свои наличные доступны');
select throws_ok($$ select pg_temp.refund('cash', 1, 'bad', 'Наличные') $$, '22023', 'cash issuer confirmation required', 'В5: нужно подтверждение выдачи');
select pg_temp.actor('staff2');
select pg_temp.pay('kid', 55, 'Наличные', 'cash2', 'event2');
select ok(pg_temp.src('cash') @> '{"remaining":30,"available":0,"blocked":"cash_not_yours"}', 'В5: чужие наличные недоступны, хотя свои есть');
select throws_ok($$ select pg_temp.refund('cash', 1, 'bad', 'Наличные', null, 'Болезнь', true) $$, '55000', 'cash issuer unavailable', 'В5: запись за другого отклонена');
select pg_temp.actor('staff');
select set_config('t.h', cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'service_payments', 'id', (select id from service_payments where request_id = pg_temp.id('cash')), 'amount', 20)), null, pg_temp.id('h')) ->> 'id', true);
select ok(pg_temp.src('cash') @> '{"remaining":30,"available":10,"blocked":null}', 'В5: резерв передачи уменьшает доступное');
select throws_ok($$ select pg_temp.refund('cash', 11, 'bad', 'Наличные', null, 'Болезнь', true) $$, '22023', 'insufficient free balance', 'В5: больше свободного нельзя');
select is((select count(*)::int from service_payments where cancels = (select id from service_payments where request_id = pg_temp.id('cash'))), 0, 'В5: при отказе строки возврата нет');
select lives_ok($$ select pg_temp.refund('cash', 10, 'c1', 'Наличные', null, 'Болезнь', true) $$, 'В5: возврат своих наличных');
select is(pg_temp.refund('cash', 10, 'c1', 'Наличные', null, 'Болезнь', true), (select id from service_payments where request_id = pg_temp.id('c1')), 'В5: повтор без второй выдачи');
select ok(pg_temp.src('cash') @> '{"remaining":20,"available":0,"blocked":"cash_no_balance"}', 'В5: свободных наличных больше нет');
reset role;
select is((select array_agg(holder_kind || ':' || amount) from owner_private.cash_refund_fundings where refund_id = (select id from service_payments where request_id = pg_temp.id('c1')) and status = 'issued'), array['admin:10.00'], 'В5: одна выдача сотрудника');
select is(owner_private.cash_admin_free(pg_temp.id('club'), pg_temp.id('staff')), 0::numeric, 'В5: остаток сотрудника верный');
select ok((select not disputed from owner_private.cash_sources(pg_temp.id('club')) where sid = (select id from service_payments where request_id = pg_temp.id('cash'))), 'В5: платеж не спорный');

-- В5: наличные у получателя
select pg_temp.actor('owner');
select is(cash_handover_decide(current_setting('t.h')::uuid, true, null, null, pg_temp.id('d')) ->> 'status', 'confirmed', 'передача подтверждена');
select throws_ok($$ select pg_temp.refund('cash', 20, 'bad', 'Наличные', null, 'Болезнь', true) $$, '42501', 'forbidden', 'В5: получатель без прав администратора');
reset role; update users set is_admin = true where id = pg_temp.id('owner'); select pg_temp.actor('owner');
select ok(pg_temp.src('cash') @> '{"remaining":20,"available":20,"blocked":null}', 'В5: получатель-администратор может вернуть из переданных');
select lives_ok($$ select pg_temp.refund('cash', 20, 'c2', 'Наличные', null, 'Болезнь', true) $$, 'В5: возврат получателя');
reset role;
select is(owner_private.cash_settlement_open(pg_temp.id('club')), 20::numeric, 'В5: обязательство клуба на сумму получателя');
select is(owner_private.cash_admin_free(pg_temp.id('club'), pg_temp.id('staff')), 0::numeric, 'В5: остаток сотрудника второй раз не уменьшен');

-- Отозванная выдача: платеж спорный, новый возврат недоступен
select pg_temp.actor('staff2');
select lives_ok($$ select pg_temp.refund('cash2', 5, 'c3', 'Наличные', null, 'Болезнь', true, 'kid', 'event2') $$, 'возврат второго сотрудника');
reset role;
select set_config('t.f', (select id::text from owner_private.cash_refund_fundings where refund_id = (select id from service_payments where request_id = pg_temp.id('c3'))), true);
select pg_temp.actor('staff2');
select cash_refund_void(current_setting('t.f')::uuid, 'Ошибка выдачи', pg_temp.id('v'));
select ok(pg_temp.src('cash2', 'kid', 'event2') @> '{"remaining":50,"available":0,"blocked":"cash_disputed"}', 'В5: после отзыва выдачи платеж спорный');
select throws_ok($$ select pg_temp.refund('cash2', 5, 'bad', 'Наличные', null, 'Болезнь', true, 'kid', 'event2') $$, '55000', 'cash issuer unavailable', 'В5: по спорному платежу отказ');
select lives_ok($$ select cash_refund_issue('service_payments', (select id from service_payments where request_id = pg_temp.id('c3')), 5, null, pg_temp.id('again')) $$, 'В5: выдачу можно записать снова');
select ok(pg_temp.src('cash2', 'kid', 'event2') @> '{"available":50,"blocked":null}', 'В5: спор снят');

-- Платеж без способа (старые данные)
reset role;
alter table service_payments disable trigger service_payments_event_guard;
insert into service_payments (kind, ref_id, player_id, op, amount, paid_on, method, request_id) values ('event', pg_temp.id('event2'), pg_temp.id('kid'), 'payment', 7, pg_temp.today(), null, pg_temp.id('nomethod'));
alter table service_payments enable trigger service_payments_event_guard;
select pg_temp.actor('staff');
select ok(pg_temp.src('nomethod', 'kid', 'event2') @> '{"available":0,"blocked":"method_unknown"}', 'платеж без способа не возвращается');

-- В10: одна отмена на платеж у других видов; возврат экипировки без ссылки на платеж
reset role;
insert into service_payments (id, kind, ref_id, player_id, op, amount, paid_on, method) values (pg_temp.id('vis'), 'visit', pg_temp.id('s'), pg_temp.id('kid'), 'payment', 15, pg_temp.today(), 'Перевод');
insert into service_payments (kind, ref_id, player_id, op, amount, cancels, paid_on, method) values ('visit', pg_temp.id('s'), pg_temp.id('kid'), 'reversal', -15, pg_temp.id('vis'), pg_temp.today(), 'Перевод');
select throws_ok($$ insert into service_payments (kind, ref_id, player_id, op, amount, cancels, paid_on, method) values ('visit', pg_temp.id('s'), pg_temp.id('kid'), 'reversal', -15, pg_temp.id('vis'), pg_temp.today(), 'Перевод') $$, '23505', null, '[public.service_payments] constraint');
select throws_ok($$ insert into service_payments (kind, ref_id, player_id, op, amount, cancels, paid_on, method) values ('visit', pg_temp.id('s'), pg_temp.id('kid'), 'refund', -1, pg_temp.id('vis'), pg_temp.today(), 'Перевод') $$, '23514', null, 'В10: возврат у занятий по-прежнему не заводится');

select is((select count(*)::int from audit_log where action = 'club_event.refund' and actor_id in (pg_temp.id('staff'), pg_temp.id('staff2'), pg_temp.id('owner'))), 7, 'журнал: одна запись на возврат, повторы не пишутся');
select * from finish();
rollback;
