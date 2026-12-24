-- 0442 (#1322): способ оплаты у всех видов платежей. Условия С2-С9: docs/PAYMENT_METHOD_ALL_ACCEPTANCE.md. Данные вымышлены, в конце откат.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('1322/' || k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(k), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.chg(src text, k text, n text default 'Перевод', o text default 'Наличные') returns jsonb language sql volatile as $$ select public.payment_method_change(src, pg_temp.id(k), n, o) $$;

insert into clubs (id, name) values (pg_temp.id('club'), 'Тест'), (pg_temp.id('other'), 'Чужой');
insert into users (id, telegram_id, display_name, is_admin, club_id) values (pg_temp.id('admin'), 99132201, 'Админ', true, pg_temp.id('club')), (pg_temp.id('admin2'), 99132202, 'Чужой', true, pg_temp.id('other')),
  (pg_temp.id('local'), 99132203, 'Локальный', false, pg_temp.id('club')), (pg_temp.id('parent'), 99132204, 'Родитель', false, pg_temp.id('club'));
insert into groups (id, club_id, name, location) values (pg_temp.id('g'), pg_temp.id('club'), 'Т-1322', 'Филиал');
insert into location_admins (user_id, location) values (pg_temp.id('local'), 'Филиал');
insert into players (id, club_id, full_name, status, group_id) values (pg_temp.id('p'), pg_temp.id('club'), 'Игрок', 'active', pg_temp.id('g')), (pg_temp.id('p2'), pg_temp.id('club'), 'Второй', 'active', pg_temp.id('g'));
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.id('p'), pg_temp.id('parent'), 'v', now());
set local session_replication_role = replica; -- фикстура: только строки журналов и их основания, без побочных пересчетов
insert into payments (id, player_id, amount, paid_on, method, recorded_by) values (pg_temp.id('sub'), pg_temp.id('p'), 100, '2026-12-01', 'Наличные', pg_temp.id('admin'));
insert into camps (id, club_id, name, starts_on, ends_on) values (pg_temp.id('camp'), pg_temp.id('club'), 'Сбор', '2027-01-10', '2027-01-15');
insert into camp_participants (id, camp_id, player_id, guest_name) values (pg_temp.id('cp'), pg_temp.id('camp'), pg_temp.id('p'), null), (pg_temp.id('cpg'), pg_temp.id('camp'), null, 'Гость'), (pg_temp.id('cpr'), pg_temp.id('camp'), pg_temp.id('p2'), null);
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method, recorded_by) values
  (pg_temp.id('camp1'), pg_temp.id('camp'), pg_temp.id('cp'), pg_temp.id('p'), 300, '2026-12-01', 'booking', 'Наличные', pg_temp.id('admin')),
  (pg_temp.id('camp2'), pg_temp.id('camp'), pg_temp.id('cp'), pg_temp.id('p'), 500, '2026-12-02', 'payment', 'Наличные', pg_temp.id('admin')),
  (pg_temp.id('campg'), pg_temp.id('camp'), pg_temp.id('cpg'), null, 500, '2026-12-02', 'payment', 'Наличные', pg_temp.id('admin')),
  (pg_temp.id('campr'), pg_temp.id('camp'), pg_temp.id('cpr'), pg_temp.id('p2'), 500, '2026-12-02', 'payment', 'Наличные', pg_temp.id('admin')),
  (pg_temp.id('campr-'), pg_temp.id('camp'), pg_temp.id('cpr'), pg_temp.id('p2'), -50, '2026-12-03', 'refund', 'Наличные', pg_temp.id('admin'));
insert into matches (id, club_id, played_on, team, opponent, kind) values (pg_temp.id('m'), pg_temp.id('club'), '2026-12-05', 'U9', 'Соперник', 'friendly');
insert into match_fees (match_id, player_id, amount) values (pg_temp.id('m'), pg_temp.id('p'), 25);
insert into match_payments (id, match_id, player_id, amount, paid_on, method, recorded_by) values (pg_temp.id('match'), pg_temp.id('m'), pg_temp.id('p'), 25, '2026-12-05', 'Наличные', pg_temp.id('admin'));
insert into tournaments (id, club_id, team, kind, name, fee) values (pg_temp.id('t'), pg_temp.id('club'), 'U9', 'championship', 'Ч', 200);
insert into tournament_fees (tournament_id, player_id, amount) values (pg_temp.id('t'), pg_temp.id('p'), 200);
insert into tournament_payments (id, tournament_id, player_id, amount, paid_on, method, recorded_by) values
  (pg_temp.id('tour'), pg_temp.id('t'), pg_temp.id('p'), 80, '2026-12-05', 'Наличные', pg_temp.id('admin')), (pg_temp.id('tour2'), pg_temp.id('t'), pg_temp.id('p'), 20, '2026-12-06', null, pg_temp.id('admin'));
insert into sessions (id, group_id, starts_at) values (pg_temp.id('s'), pg_temp.id('g'), '2026-12-07 18:00+04');
insert into own_visits (session_id, player_id, amount, paid, paid_amount, method) values (pg_temp.id('s'), pg_temp.id('p'), 30, true, 30, 'Наличные');
insert into session_guests (session_id, player_id, amount, paid, paid_amount, method) values (pg_temp.id('s'), pg_temp.id('p'), 30, true, 30, 'Наличные');
insert into extra_sessions (id, club_id, starts_on, place, amount) values (pg_temp.id('x'), pg_temp.id('club'), '2026-12-08', 'Филиал', 40);
insert into extra_bookings (session_id, player_id, paid, paid_amount, method) values (pg_temp.id('x'), pg_temp.id('p'), true, 40, 'Наличные');
insert into equipment_orders (id, club_id, player_id, total, paid) values (pg_temp.id('o1'), pg_temp.id('club'), pg_temp.id('p'), 150, 90), (pg_temp.id('oR'), pg_temp.id('club'), pg_temp.id('p'), 150, 80);
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, op, cancels, recorded_by) values
  (pg_temp.id('own'), 'own_visit', pg_temp.id('s'), pg_temp.id('p'), 30, '2026-12-07', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('visit'), 'visit', pg_temp.id('s'), pg_temp.id('p'), 30, '2026-12-07', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('extra'), 'extra', pg_temp.id('x'), pg_temp.id('p'), 40, '2026-12-08', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('ind'), 'individual', pg_temp.id('i'), pg_temp.id('p'), 60, '2026-12-08', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('event'), 'event', pg_temp.id('e'), pg_temp.id('p'), 70, '2026-12-08', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('eq'), 'equipment', pg_temp.id('o1'), pg_temp.id('p'), 90, '2026-12-08', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('eqx'), 'equipment', pg_temp.id('oR'), pg_temp.id('p'), 90, '2026-12-08', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('eqx-'), 'equipment', pg_temp.id('oR'), pg_temp.id('p'), -10, '2026-12-09', 'Перевод', 'refund', null, pg_temp.id('admin')),
  (pg_temp.id('open'), 'equipment', pg_temp.id('o0'), pg_temp.id('p'), 90, '2026-12-08', 'Наличные', 'opening_balance', null, null),
  (pg_temp.id('hand'), 'individual', pg_temp.id('i2'), pg_temp.id('p'), 60, '2026-12-08', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('alloc'), 'individual', pg_temp.id('i3'), pg_temp.id('p'), 60, '2026-12-08', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('held'), 'individual', pg_temp.id('i4'), pg_temp.id('p'), 60, '2026-12-08', 'Наличные', 'payment', null, null),
  (pg_temp.id('rev'), 'individual', pg_temp.id('i5'), pg_temp.id('p'), 60, '2026-12-08', 'Наличные', 'payment', null, pg_temp.id('admin')),
  (pg_temp.id('rev-'), 'individual', pg_temp.id('i5'), pg_temp.id('p'), -60, '2026-12-09', 'Наличные', 'reversal', pg_temp.id('rev'), pg_temp.id('admin'));
insert into owner_private.cash_handover_items (handover_id, source_type, source_id, declared) values (pg_temp.id('h'), 'service_payments', pg_temp.id('hand'), 60);
insert into owner_private.cash_refund_allocations (funding_id, kind, source_type, source_id, amount) values (pg_temp.id('f'), 'source', 'service_payments', pg_temp.id('alloc'), 10);
insert into owner_private.cash_holder_assignments (source_type, source_id, club_id, holder_id, assigned_by, reason) values ('service_payments', pg_temp.id('held'), pg_temp.id('club'), pg_temp.id('admin'), pg_temp.id('admin'), 'тест');
set local session_replication_role = origin;
-- Снимок всего, кроме способа
create view pg_temp.money as
  select 'camp' s, to_jsonb(x) - 'method' j from camp_payments x union all select 'match', to_jsonb(x) - 'method' from match_payments x
  union all select 'tour', to_jsonb(x) - 'method' from tournament_payments x union all select 'serv', to_jsonb(x) - 'method' from service_payments x union all select 'sub', to_jsonb(x) - 'method' from payments x;
create temp table before_ as select md5(string_agg(s || j::text, '|' order by s, j->>'id')) h from pg_temp.money;
grant select on before_ to public;

-- С4: права и клуб
select pg_temp.actor('admin2');
select throws_ok(format('select pg_temp.chg(%L, %L)', s, k), 'P0002', 'payment not found', 'С4. чужой клуб: ' || s)
  from (values ('camp_payments', 'camp1'), ('match_payments', 'match'), ('tournament_payments', 'tour'), ('service_payments', 'own'), ('payments', 'sub')) v(s, k);
select throws_ok($$select pg_temp.chg('service_payments', 'own')$$, 'P0002', 'payment not found', '[public.payment_method_change(text,uuid,text,text)] cross-club');
select pg_temp.actor('local');
select throws_ok($$select pg_temp.chg('service_payments', 'own')$$, '42501', 'forbidden', 'С4. закрыто: local');
select pg_temp.actor('parent');
select throws_ok($$select pg_temp.chg('service_payments', 'own')$$, '42501', 'forbidden', 'С4. закрыто: parent');
select throws_ok($$select 1 from public.payment_method_source('service_payments', pg_temp.id('own'))$$, '42501', null, 'внутренняя функция клиенту закрыта');

-- С1, С2, С8: каждый вид
select pg_temp.actor('admin');
create temp table service_payments (junk int); create temp table own_visits (junk int); create temp table camps (junk int);
select is(pg_temp.chg('service_payments', 'own'), jsonb_build_object('id', pg_temp.id('own'), 'changed', true), '[public.payment_method_change(text,uuid,text,text)] direct');
drop table pg_temp.service_payments, pg_temp.own_visits, pg_temp.camps;
select is((pg_temp.chg(s, k)->>'changed')::boolean, true, 'С1. исправлено: ' || k)
  from (values ('service_payments', 'visit'), ('service_payments', 'extra'), ('service_payments', 'ind'), ('service_payments', 'event'), ('service_payments', 'eq'), ('camp_payments', 'camp2'), ('match_payments', 'match'), ('tournament_payments', 'tour'), ('payments', 'sub')) v(s, k);
reset role;
select is((select string_agg(m, ',') from (select method m from service_payments where id in (pg_temp.id('own'), pg_temp.id('visit'), pg_temp.id('extra'), pg_temp.id('ind'), pg_temp.id('event'), pg_temp.id('eq'))
  union select method from camp_payments where id = pg_temp.id('camp2') union select method from match_payments where id = pg_temp.id('match') union select method from tournament_payments where id = pg_temp.id('tour') union select method from payments where id = pg_temp.id('sub')) z),
  'Перевод', 'С1. у всех исправленных проводок новый способ');
select is((select method from camp_payments where id = pg_temp.id('camp1')), 'Наличные', 'С1. другой частичный платеж того же сбора не тронут');
select is((select array[(select method from own_visits where session_id = pg_temp.id('s')), (select method from session_guests where session_id = pg_temp.id('s')), (select method from extra_bookings where session_id = pg_temp.id('x'))]),
  array['Перевод', 'Перевод', 'Перевод'], 'С8. способ в записи на занятие изменился вместе с проводкой');
select is((select md5(string_agg(s || j::text, '|' order by s, j->>'id')) from pg_temp.money), (select h from before_), 'С2. кроме способа не изменилось ничего');
select is((select count(*)::int from audit_log where action = 'payment_correct' and actor_id = pg_temp.id('admin') and before->>'method' = 'Наличные' and after->>'method' = 'Перевод'
  and entity_id in (select pg_temp.id(k) from unnest(array['own', 'visit', 'extra', 'ind', 'event', 'eq', 'camp2', 'match', 'tour', 'sub']) k)), 10, 'С3. журнал: старый и новый способ, автор, по одной записи');
select ok(not exists (select 1 from owner_private.cash_sources(pg_temp.id('club')) c where c.sid in (pg_temp.id('own'), pg_temp.id('camp2'), pg_temp.id('match'), pg_temp.id('tour'))), 'С2. перевод больше не числится наличными к передаче');
select pg_temp.actor('admin');
select is((pg_temp.chg('camp_payments', 'camp2', 'Наличные', 'Перевод')->>'changed')::boolean, true, 'С1. обратное направление');
reset role;
select ok(exists (select 1 from owner_private.cash_sources(pg_temp.id('club')) c where c.sid = pg_temp.id('camp2')), 'С2. наличные снова числятся за принявшим');

-- С5, С6: отказы
select pg_temp.actor('admin');
select throws_ok(format('select pg_temp.chg(%L, %L)', s, k), c, e, 'С5. ' || e || ': ' || k) from (values
  ('camp_payments', 'campg', '22023', 'guest payment'), ('camp_payments', 'campr', '55000', 'payment refunded'), ('camp_payments', 'campr-', '22023', 'not a payment'),
  ('service_payments', 'eqx', '55000', 'payment refunded'), ('service_payments', 'open', '22023', 'not a payment'), ('service_payments', 'hand', '55000', 'payment cash handover'),
  ('service_payments', 'alloc', '55000', 'payment cash refund allocation'), ('service_payments', 'held', '55000', 'payment cash holder assigned'),
  ('service_payments', 'rev', '22023', 'payment cancelled'), ('service_payments', 'rev-', '22023', 'not a payment'),
  ('service_payments', 'own', '40001', 'payment changed'), ('tournament_payments', 'tour2', '40001', 'payment changed'), ('match_payments', 'nobody', 'P0002', 'payment not found')) v(s, k, c, e);
select throws_ok($$select pg_temp.chg('service_payments', 'own', 'Карта', 'Перевод')$$, '22023', 'bad method', 'неизвестный способ');
select throws_ok($$select pg_temp.chg('users', 'own')$$, '22023', 'bad source', 'неизвестный источник');
select is((pg_temp.chg('service_payments', 'own', 'Перевод', 'Перевод')->>'changed')::boolean, false, '[public.payment_method_change(text,uuid,text,text)] legacy');
create temp table audit_log (junk int);
select throws_ok($$select pg_temp.chg('service_payments', 'own', 'Наличные', 'Перевод')$$, '55000', 'payment history audit shadowed', 'подмена журнала отклонена');
drop table pg_temp.audit_log;

-- С7: отмена после правки берет новый способ, отмена со старым отклоняется
select lives_ok($$select public.own_visit_set_paid(pg_temp.id('s'), pg_temp.id('p'), false)$$, 'С7. штатная отмена после правки проходит');
reset role;
select is((select method from service_payments where cancels = pg_temp.id('own')), 'Перевод', 'С7. отмена записана с исправленным способом');
select throws_ok($$insert into service_payments (kind, ref_id, player_id, amount, paid_on, method, op, cancels) values ('extra', pg_temp.id('x'), pg_temp.id('p'), -40, '2026-12-09', 'Наличные', 'reversal', pg_temp.id('extra'))$$, '40001', 'payment changed', '[public.service_payments] constraint');
select throws_ok($$insert into match_payments (match_id, player_id, amount, paid_on, method, cancels) values (pg_temp.id('m'), pg_temp.id('p'), -25, '2026-12-09', 'Наличные', pg_temp.id('match'))$$, '40001', 'payment changed', '[public.match_payments] constraint');
select throws_ok($$insert into tournament_payments (tournament_id, player_id, amount, paid_on, method, cancels) values (pg_temp.id('t'), pg_temp.id('p'), -80, '2026-12-09', 'Наличные', pg_temp.id('tour'))$$, '40001', 'payment changed', '[public.tournament_payments] constraint');
select throws_ok($$insert into camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind, method, legacy_ref) values (pg_temp.id('camp'), pg_temp.id('cp'), pg_temp.id('p'), -500, '2026-12-09', 'refund', 'Перевод', 'cancel:' || pg_temp.id('camp2'))$$, '40001', 'payment changed', '[public.camp_payments] constraint');
select pg_temp.actor('admin');
select lives_ok($$select public.match_cancel_payment(pg_temp.id('match'))$$, '[public.match_cancel_payment(uuid)] direct');
select lives_ok($$select public.event_cancel_payment(pg_temp.id('tour'))$$, '[public.event_cancel_payment(uuid)] direct');
select throws_ok($$select public.match_cancel_payment(pg_temp.id('match'))$$, '22023', 'not cancellable', '[public.match_cancel_payment(uuid)] legacy');
select throws_ok($$select public.event_cancel_payment(pg_temp.id('tour'))$$, '22023', 'not cancellable', '[public.event_cancel_payment(uuid)] legacy');
select is((select method from public.match_payments where cancels = pg_temp.id('match')), 'Перевод', 'С10. отмена взноса матча записана со способом оплаты');
select is((select method from public.tournament_payments where cancels = pg_temp.id('tour')), 'Перевод', 'С10. отмена взноса события записана со способом оплаты');
select lives_ok($$select public.eq_reverse_payment(pg_temp.id('eq'), 'ошибка')$$, 'С7. отмена оплаты экипировки работает');
select lives_ok($$select public.camp_cancel_payment(pg_temp.id('camp2'))$$, 'С7. отмена оплаты сбора работает');
select throws_ok($$select pg_temp.chg('camp_payments', 'camp2')$$, '22023', 'payment cancelled', 'С5. после отмены способ не меняется');
select is((pg_temp.chg('camp_payments', 'camp1')->>'changed')::boolean, true, 'С5. отмена одного платежа не мешает исправить другой');

-- С9: журнал сборов
select throws_ok(format('update %s set method = method', t), '42501', null, format('[public.%s] rls', t)) from unnest(array['camp_payments', 'service_payments']) t;
reset role;
select throws_ok($$update camp_payments set amount = 1 where id = pg_temp.id('camp1')$$, 'P0001', 'immutable', '[public.camp_payments] preserve-camp_payments_immutable');
select throws_ok($$update camp_payments set method = 'Перевод', comment = 'x' where id = pg_temp.id('campg')$$, 'P0001', 'immutable', 'С9. способ вместе с другим полем не правится');
select throws_ok($$update camp_payments set method = null where id = pg_temp.id('campg')$$, 'P0001', 'immutable', 'С9. способ нельзя стереть');
select throws_ok($$delete from camp_payments where id = pg_temp.id('campg')$$, 'P0001', 'immutable', 'С9. удаление запрещено');
select pg_temp.actor('admin2');
select throws_ok($$select public.match_cancel_payment(pg_temp.id('match'))$$, '42501', 'forbidden', '[public.match_cancel_payment(uuid)] cross-club');
select throws_ok($$select public.event_cancel_payment(pg_temp.id('tour2'))$$, '42501', 'forbidden', '[public.event_cancel_payment(uuid)] cross-club');
select is((select count(*)::int from public.match_payments where id = pg_temp.id('match')), 0, '[public.match_payments] rls');
select is((select count(*)::int from public.tournament_payments where id = pg_temp.id('tour')), 0, '[public.tournament_payments] rls');
reset role;
select is((select method from service_payments where cancels = pg_temp.id('eq')), 'Перевод', 'С7. отмена экипировки с исправленным способом');
select * from finish();
rollback;
