-- pgTAP: #719, этап 1, передача наличных владельцу (0284). Условия: docs/acceptance/cash-handover-719-2026-12-12.md (Н1–Н14).
begin;
create extension if not exists pgtap;
select plan(101);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0286_cash_refund_issue.sql

create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('c719:' || k)::uuid $$;

-- Н9: прав нет ни у кого, кроме authenticated на RPC (при привилегиях по умолчанию Supabase)
select is((select coalesce(string_agg(x, ', ' order by x), '') from (
    select 'table:' || c.relname || ':' || r || ':' || pr from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr
     where n.nspname = 'owner_private' and c.relname like 'cash\_%' and has_table_privilege(r, c.oid, pr)
    union all
    select 'owner_private.' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'authenticated', 'service_role']) r
     where n.nspname = 'owner_private' and p.proname like 'cash\_%' and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'public.' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(array['anon', 'service_role']) r
     where n.nspname = 'public' and (p.proname like 'cash\_handover\_%' or p.proname like 'cash\_refund\_%') and has_function_privilege(r, p.oid, 'execute')
    union all
    select 'public.' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where n.nspname = 'public' and (p.proname like 'cash\_handover\_%' or p.proname like 'cash\_refund\_%') and a.grantee = 0
    union all
    select 'public.' || p.proname || ':noauth' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and (p.proname like 'cash\_handover\_%' or p.proname like 'cash\_refund\_%') and not has_function_privilege('authenticated', p.oid, 'execute')
  ) q(x)), '', 'Н9: при привилегиях по умолчанию Supabase прав нет, кроме authenticated на RPC');
\i db/migrations/0286_cash_refund_issue.sql
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where ((n.nspname = 'owner_private' and p.proname like 'cash\_%') or (n.nspname = 'public' and (p.proname like 'cash\_handover\_%' or p.proname like 'cash\_refund\_%')))
    and p.prosecdef and p.proconfig = array['search_path=""']), (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname = 'owner_private' and p.proname like 'cash\_%' and p.proname not in ('cash_history_guard', 'cash_refund_guard')) or (n.nspname = 'public' and (p.proname like 'cash\_handover\_%' or p.proname like 'cash\_refund\_%'))),
  'Н9: все функции SECURITY DEFINER с пустым search_path; повторный запуск миграции безопасен');

-- Данные (без пользовательских триггеров, как после импорта; recorded_by задан явно)
set local session_replication_role = replica;
insert into clubs (id, name) values (pg_temp.id('clubA'), 'Клуб А'), (pg_temp.id('clubB'), 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.id('a1'), 971901, 'Админ 1', true, pg_temp.id('clubA')),
  (pg_temp.id('a2'), 971902, 'Админ 2', true, pg_temp.id('clubA')),
  (pg_temp.id('la'), 971903, 'Локальный админ', false, pg_temp.id('clubA')),
  (pg_temp.id('coach'), 971904, 'Тренер', false, pg_temp.id('clubA')),
  (pg_temp.id('parent'), 971905, 'Родитель', false, pg_temp.id('clubA')),
  (pg_temp.id('owner'), 971906, 'Дима', false, pg_temp.id('clubA')),
  (pg_temp.id('ownerB'), 971907, 'Владелец Б', false, pg_temp.id('clubB')),
  (pg_temp.id('b1'), 971908, 'Админ клуба Б', true, pg_temp.id('clubB')),
  (pg_temp.id('owner2'), 971909, 'Второй владелец', false, pg_temp.id('clubA')),
  (pg_temp.id('owner3'), 971910, 'Владелец без назначения', false, pg_temp.id('clubB'));
insert into location_admins (user_id, location) values (pg_temp.id('la'), 'Isani');
insert into owner_private.grants (id, user_id, role, club_id, note) values
  (pg_temp.id('g1'), pg_temp.id('owner'), 'owner', pg_temp.id('clubA'), 'тест'),
  (pg_temp.id('g2'), pg_temp.id('ownerB'), 'owner', pg_temp.id('clubB'), 'тест'),
  (pg_temp.id('g3'), pg_temp.id('owner2'), 'owner', pg_temp.id('clubA'), 'тест'),
  (pg_temp.id('g4'), pg_temp.id('owner3'), 'owner', pg_temp.id('clubB'), 'тест');
-- получатель наличных клуба А: только Дима; в клубе Б получатель не назначен
insert into owner_private.cash_receivers (club_id, user_id) values (pg_temp.id('clubA'), pg_temp.id('owner'));
insert into groups (id, club_id, name, location) values (pg_temp.id('grp'), pg_temp.id('clubA'), 'U9', 'Isani');
insert into players (id, club_id, full_name, status, group_id) values
  (pg_temp.id('p1'), pg_temp.id('clubA'), 'Игрок 1', 'active', pg_temp.id('grp')),
  (pg_temp.id('p2'), pg_temp.id('clubA'), 'Игрок 2', 'active', null),
  (pg_temp.id('p3'), pg_temp.id('clubB'), 'Игрок Б', 'active', null);
insert into camps (id, club_id, name, starts_on, ends_on) values (pg_temp.id('camp'), pg_temp.id('clubA'), 'Сбор', '2026-11-10', '2026-11-20');
insert into camp_participants (id, camp_id, player_id, amount) values (pg_temp.id('cpart'), pg_temp.id('camp'), pg_temp.id('p1'), 250),
  (pg_temp.id('cpart2'), pg_temp.id('camp'), pg_temp.id('p2'), 250);
insert into matches (id, club_id, played_on, team) values (pg_temp.id('m'), pg_temp.id('clubA'), '2026-11-08', 'U9');
insert into tournaments (id, club_id, team, kind, name, fee, starts_on) values (pg_temp.id('t'), pg_temp.id('clubA'), 'U9', 'cup', 'Турнир', 40, '2026-11-09');
insert into match_fees (id, match_id, player_id, amount, paid) values (pg_temp.id('mf'), pg_temp.id('m'), pg_temp.id('p1'), 30, true);
insert into tournament_fees (tournament_id, player_id, amount, paid) values (pg_temp.id('t'), pg_temp.id('p1'), 40, true);
-- Н1: по одному наличному платежу в каждом журнале + неподходящие
insert into payments (id, player_id, amount, paid_on, method, recorded_by, cancels) values
  (pg_temp.id('pay1'), pg_temp.id('p1'), 100, '2026-11-05', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('pay2'), pg_temp.id('p2'), 60, '2026-11-05', 'Наличные', pg_temp.id('a2'), null),
  (pg_temp.id('pay3'), pg_temp.id('p1'), 90, '2026-11-05', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('pay3r'), pg_temp.id('p1'), -90, '2026-11-06', 'Наличные', pg_temp.id('a1'), pg_temp.id('pay3')),
  (pg_temp.id('payT'), pg_temp.id('p1'), 500, '2026-11-05', 'Перевод', pg_temp.id('a1'), null),
  (pg_temp.id('payN'), pg_temp.id('p2'), 70, '2026-11-05', 'Наличные', null, null),
  (pg_temp.id('payB'), pg_temp.id('p3'), 55, '2026-11-05', 'Наличные', pg_temp.id('b1'), null);
insert into camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method, recorded_by) values
  (pg_temp.id('camp1'), pg_temp.id('camp'), pg_temp.id('cpart'), pg_temp.id('p1'), 50, '2026-11-10', 'booking', 'Наличные', pg_temp.id('a1')),
  (pg_temp.id('camp1r'), pg_temp.id('camp'), pg_temp.id('cpart'), pg_temp.id('p1'), -50, '2026-11-15', 'refund', 'Наличные', pg_temp.id('a1')),
  (pg_temp.id('camp2'), pg_temp.id('camp'), pg_temp.id('cpart2'), pg_temp.id('p2'), 12, '2026-11-12', 'refund', 'Наличные', pg_temp.id('la'));
insert into match_payments (id, match_id, player_id, amount, paid_on, method, recorded_by) values
  (pg_temp.id('match1'), pg_temp.id('m'), pg_temp.id('p1'), 30, '2026-11-08', 'Наличные', pg_temp.id('a1')),
  (pg_temp.id('matchI'), pg_temp.id('m'), pg_temp.id('p1'), 11, '2026-11-08', 'import', pg_temp.id('a1'));
insert into tournament_payments (id, tournament_id, player_id, amount, paid_on, method, recorded_by) values
  (pg_temp.id('tour1'), pg_temp.id('t'), pg_temp.id('p1'), 40, '2026-11-09', 'Наличные', pg_temp.id('la'));
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, method, cancels, op, recorded_by) values
  (pg_temp.id('svc1'), 'equipment', pg_temp.id('eq'), pg_temp.id('p1'), 80, '2026-11-11', 'Наличные', null, 'payment', pg_temp.id('a1')),
  (pg_temp.id('svc1r'), 'equipment', pg_temp.id('eq'), pg_temp.id('p1'), -80, '2026-11-14', 'Наличные', pg_temp.id('svc1'), 'reversal', pg_temp.id('a1')),
  (pg_temp.id('svc2'), 'individual', pg_temp.id('ind'), pg_temp.id('p1'), 25, '2026-11-11', 'Наличные', null, 'payment', pg_temp.id('a1')),
  (pg_temp.id('svcN'), 'individual', pg_temp.id('ind2'), pg_temp.id('p2'), 15, '2026-11-11', 'Наличные', null, 'payment', null);
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;

-- сумма доходов до всех действий (Н13)
select as_user(pg_temp.id('owner'));
create temp table income_before on commit drop as select public.owner_income_summary('2026-01-01', '2026-12-31') j;
grant select on income_before to authenticated;
reset role;

-- Н7/Н8 (P1 ревью): подтверждать, отклонять, назначать и смотреть сводку может только назначенный получатель, а не любой Owner
select as_user(pg_temp.id('owner2'));
select throws_ok($$select public.cash_handover_role()$$, '42501', null, 'Н7: другой активный Owner не получатель: роль отказ');
select throws_ok($$select public.cash_handover_owner_overview()$$, '42501', null, 'Н7: другой Owner не видит сводку');
select throws_ok($$select public.cash_handover_list()$$, '42501', null, 'Н7: другой Owner не видит передачи');
select throws_ok($$select public.cash_handover_decide(gen_random_uuid(), true, null, null, gen_random_uuid())$$, '42501', null, 'Н7: другой Owner не подтверждает');
select throws_ok($$select public.cash_handover_decide(gen_random_uuid(), false, null, 'нет', gen_random_uuid())$$, '42501', null, 'Н7: другой Owner не отклоняет');
select throws_ok($$select public.cash_handover_assign('payments', md5('c719:payN')::uuid, md5('c719:a2')::uuid, 'x')$$, '42501', null, 'Н8: другой Owner не назначает ответственного');
select as_user(pg_temp.id('owner3'));
select throws_ok($$select public.cash_handover_owner_overview()$$, '42501', null, 'Н7: пока получатель клуба не назначен, не может никто');
reset role;
delete from owner_private.cash_receivers;
select as_user(pg_temp.id('owner'));
select throws_ok($$select public.cash_handover_owner_overview()$$, '42501', null, 'Н7: без строки получателя даже Дима отклонён (безопасное состояние)');
reset role;
insert into owner_private.cash_receivers (club_id, user_id) values (pg_temp.id('clubA'), pg_temp.id('owner'));

-- Н10: роли
select as_user(pg_temp.id('a1'));
select is(public.cash_handover_role(), 'admin', 'Н10: администратор');
select as_user(pg_temp.id('la'));
select is(public.cash_handover_role(), 'admin', 'Н10: локальный администратор');
select as_user(pg_temp.id('owner'));
select is(public.cash_handover_role(), 'owner', 'Н10: Owner');
select as_user(pg_temp.id('coach'));
select throws_ok($$select public.cash_handover_role()$$, '42501', null, 'Н10: тренер отказ');
select throws_ok($$select public.cash_handover_my_balance()$$, '42501', null, 'Н10: тренер не видит остаток');
select as_user(pg_temp.id('parent'));
select throws_ok($$select public.cash_handover_list()$$, '42501', null, 'Н10: родитель отказ');
reset role;
set local role anon;
select throws_ok($$select public.cash_handover_role()$$, '42501', null, 'Н9: anon не вызывает RPC');
reset role;
select as_user(pg_temp.id('a1'));
select throws_ok($$insert into owner_private.cash_handovers (club_id, sender_id, request_id) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid())$$, '42501', null, 'Н9: прямой INSERT от authenticated отклонён');
select throws_ok($$select count(*) from owner_private.cash_handovers$$, '42501', null, 'Н9: прямое чтение закрыто');
reset role;

-- Н1, Н2, Н14: остаток администратора 1: pay1 100 + match1 30 + svc2 25 = 155; спорные pay3, camp1, svc1; не наличные и import исключены
select as_user(pg_temp.id('a1'));
create temp table bal1 on commit drop as select public.cash_handover_my_balance() j;
grant select on bal1 to authenticated;
select is((select (j -> 'totals' ->> 'available')::numeric from bal1), 155::numeric, 'Н1: доступно 155 (наличные из журналов, без спорных, переводов, import)');
select is((select (j -> 'totals' ->> 'unhanded')::numeric from bal1), 155::numeric, 'Н3: на руках 155');
select is((select (j -> 'totals' ->> 'disputed_count')::int from bal1), 3, 'Н14: три спорных платежа (отмена, возврат сбора, откат услуги)');
select is((select count(*)::int from bal1, jsonb_array_elements(j -> 'items') e where (e ->> 'disputed')::boolean), 3, 'Н14: спорные помечены в списке');
select ok(not exists (select 1 from bal1, jsonb_array_elements(j -> 'items') e where (e ->> 'id')::uuid in (pg_temp.id('payT'), pg_temp.id('payN'), pg_temp.id('matchI'), pg_temp.id('payB'), pg_temp.id('pay2'))),
  'Н1/Н2/Н10: нет переводов, import, платежей без ответственного, чужих и клуба Б');
select as_user(pg_temp.id('la'));
select is((select (public.cash_handover_my_balance() -> 'totals' ->> 'available')::numeric), 52::numeric, 'Н1: локальный админ видит взнос события 40 и сбор 12 с видом вне booking/payment (P2)');
select as_user(pg_temp.id('a2'));
select is((select (public.cash_handover_my_balance() -> 'totals' ->> 'available')::numeric), 60::numeric, 'Н10: администратор 2 видит только свои 60');
reset role;

-- Создание передачи (Н5)
select as_user(pg_temp.id('a1'));
create temp table h1 on commit drop as select public.cash_handover_create(jsonb_build_array(
  jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay1'), 'amount', 40),
  jsonb_build_object('type', 'match_payments', 'id', pg_temp.id('match1'), 'amount', 30)), 'тест', pg_temp.id('r1')) j;
grant select on h1 to authenticated;
select is((select j ->> 'status' from h1), 'pending', 'Н4: создана «Ожидает»');
select is((select (j ->> 'declared_total')::numeric from h1), 70::numeric, 'Н5: итог 70');
select is((select (public.cash_handover_my_balance() -> 'totals' ->> 'available')::numeric), 85::numeric, 'Н3: резерв уменьшает доступное');
select is((select (public.cash_handover_my_balance() -> 'totals' ->> 'unhanded')::numeric), 155::numeric, 'Н3: ожидание не уменьшает подтверждённый остаток');
select is((select (public.cash_handover_my_balance() -> 'totals' ->> 'reserved')::numeric), 70::numeric, 'Н3: резерв 70');
select is((public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay1'), 'amount', 40),
  jsonb_build_object('type', 'match_payments', 'id', pg_temp.id('match1'), 'amount', 30)), 'тест', pg_temp.id('r1')) ->> 'id')::uuid,
  (select (j ->> 'id')::uuid from h1), 'Н11: повтор с тем же ключом возвращает ту же передачу');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:pay1')::uuid, 'amount', 41)), null, md5('c719:r1')::uuid)$$,
  '22023', 'request id reused', 'Н11: тот же ключ с другими данными отклонён');
select is((select count(*)::int from (select 1 from public.cash_handover_list() j, jsonb_array_elements(j)) x), 1, 'Н11: передача одна');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:pay1')::uuid, 'amount', 61)), null, gen_random_uuid())$$,
  '22023', 'amount exceeds available', 'Н5: больше доступного (60 осталось) отклонено');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:pay2')::uuid, 'amount', 10)), null, gen_random_uuid())$$,
  '42501', 'not your payment', 'Н10: чужой платёж отклонён');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:pay3')::uuid, 'amount', 10)), null, gen_random_uuid())$$,
  '22023', 'payment disputed', 'Н14: спорный платёж отклонён');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:payN')::uuid, 'amount', 10)), null, gen_random_uuid())$$,
  '42501', 'not your payment', 'Н2: платёж без ответственного отклонён');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:payT')::uuid, 'amount', 10)), null, gen_random_uuid())$$,
  '42501', 'not your payment', 'Н1: перевод не входит');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:payB')::uuid, 'amount', 10)), null, gen_random_uuid())$$,
  '42501', 'not your payment', 'Н10: платёж клуба Б отклонён');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:pay1')::uuid, 'amount', 0)), null, gen_random_uuid())$$,
  '22023', 'bad items', 'Н5: нулевая сумма отклонена');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:pay1')::uuid, 'amount', 1), jsonb_build_object('type', 'payments', 'id', md5('c719:pay1')::uuid, 'amount', 2)), null, gen_random_uuid())$$,
  '22023', 'bad items', 'Н5: дубль позиции отклонён');
select throws_ok($$select public.cash_handover_create('[]'::jsonb, null, gen_random_uuid())$$, '22023', 'bad items', 'Н5: пустой список отклонён');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:pay1')::uuid, 'amount', 1)), null, null)$$,
  '22023', 'request id required', 'Н11: ключ запроса обязателен');
select as_user(pg_temp.id('owner'));
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:pay1')::uuid, 'amount', 1)), null, gen_random_uuid())$$,
  '42501', null, 'Н7: Owner не создаёт передачу');
select as_user(pg_temp.id('a2'));
select is((select count(*)::int from jsonb_array_elements(public.cash_handover_list())), 0, 'Н10: другой администратор не видит чужую передачу');
select throws_ok(format($$select public.cash_handover_cancel(%L, gen_random_uuid())$$, (select j ->> 'id' from h1)), '22023', 'not found', 'Н6: чужую передачу отменить нельзя');
select throws_ok(format($$select public.cash_handover_decide(%L, true, null, null, gen_random_uuid())$$, (select j ->> 'id' from h1)), '42501', null, 'Н7: администратор не подтверждает');
reset role;

-- Отмена (Н6)
select as_user(pg_temp.id('a1'));
select is(public.cash_handover_cancel((select (j ->> 'id')::uuid from h1), pg_temp.id('c1')) ->> 'status', 'cancelled', 'Н6: автор отменил ожидающую');
select is(public.cash_handover_cancel((select (j ->> 'id')::uuid from h1), pg_temp.id('c1')) ->> 'status', 'cancelled', 'Н6: повторная отмена безопасна');
select is((select (public.cash_handover_my_balance() -> 'totals' ->> 'available')::numeric), 155::numeric, 'Н6: резерв освобождён');
select as_user(pg_temp.id('owner'));
select throws_ok(format($$select public.cash_handover_decide(%L, true, null, null, gen_random_uuid())$$, (select j ->> 'id' from h1)), '22023', 'not pending', 'Н4: отменённую подтвердить нельзя');
reset role;

-- Подтверждение с меньшей фактической суммой (Н7, Н3)
select as_user(pg_temp.id('a1'));
create temp table h2 on commit drop as select public.cash_handover_create(jsonb_build_array(
  jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay1'), 'amount', 100),
  jsonb_build_object('type', 'match_payments', 'id', pg_temp.id('match1'), 'amount', 30)), null, pg_temp.id('r2')) j;
grant select on h2 to authenticated;
select as_user(pg_temp.id('owner'));
select is((select count(*)::int from jsonb_array_elements(public.cash_handover_list('pending'))), 1, 'Н10: Owner видит ожидающую передачу');
select throws_ok(format($$select public.cash_handover_decide(%L, true, %L::jsonb, null, gen_random_uuid())$$, (select j ->> 'id' from h2),
  jsonb_build_array(jsonb_build_object('item_id', (select (e ->> 'id') from h2, jsonb_array_elements(j -> 'items') e where e ->> 'type' = 'payments'), 'amount', 101))::text),
  '22023', 'actual exceeds declared', 'Н7: факт больше заявленного отклонён');
select throws_ok(format($$select public.cash_handover_decide(%L, true, %L::jsonb, null, gen_random_uuid())$$, (select j ->> 'id' from h2),
  (select jsonb_agg(jsonb_build_object('item_id', e ->> 'id', 'amount', 0)) from h2, jsonb_array_elements(j -> 'items') e)::text),
  '22023', 'zero confirmation', 'Н7: нулевое подтверждение отклонено');
select throws_ok(format($$select public.cash_handover_decide(%L, false, null, '  ', gen_random_uuid())$$, (select j ->> 'id' from h2)), '22023', 'comment required', 'Н7: отклонение без комментария отклонено');
create temp table d2 on commit drop as select public.cash_handover_decide((select (j ->> 'id')::uuid from h2), true,
  (select jsonb_agg(jsonb_build_object('item_id', e ->> 'id', 'amount', case when e ->> 'type' = 'payments' then 80 else 30 end)) from h2, jsonb_array_elements(j -> 'items') e), 'принял', pg_temp.id('d2')) j;
grant select on d2 to authenticated;
select is((select j ->> 'status' from d2), 'confirmed', 'Н4: подтверждена');
select is((select (j ->> 'confirmed_total')::numeric from d2), 110::numeric, 'Н7: подтверждено 110 из 130');
-- Н11 (P2 ревью): повтор с тем же ключом и теми же данными возвращает прежний результат, с другими данными отклонён
select is((public.cash_handover_decide((select (j ->> 'id')::uuid from h2), true,
  (select jsonb_agg(jsonb_build_object('item_id', e ->> 'id', 'amount', case when e ->> 'type' = 'payments' then 80 else 30 end)) from h2, jsonb_array_elements(j -> 'items') e), 'принял', pg_temp.id('d2')) ->> 'confirmed_total')::numeric, 110::numeric, 'Н11: повтор с теми же данными и ключом возвращает прежний итог');
reset role;
select is((select count(*)::int from public.audit_log where action = 'cash_handover.confirmed' and entity_id = (select (j ->> 'id')::uuid from h2)), 1, 'Н11: повтор не пишет второй раз в журнал');
select as_user(pg_temp.id('owner'));
select throws_ok(format($$select public.cash_handover_decide(%L, true, null, 'принял', %L)$$, (select j ->> 'id' from h2), pg_temp.id('d2')), '22023', 'request id reused', 'Н11: тот же ключ с другими суммами отклонён');
select throws_ok(format($$select public.cash_handover_decide(%L, true, %L::jsonb, 'другой', %L)$$, (select j ->> 'id' from h2),
  (select jsonb_agg(jsonb_build_object('item_id', e ->> 'id', 'amount', case when e ->> 'type' = 'payments' then 80 else 30 end)) from h2, jsonb_array_elements(j -> 'items') e)::text, pg_temp.id('d2')), '22023', 'request id reused', 'Н11: тот же ключ с другим комментарием отклонён');
select throws_ok(format($$select public.cash_handover_decide(%L, false, null, 'принял', %L)$$, (select j ->> 'id' from h2), pg_temp.id('d2')), '22023', 'request id reused', 'Н11: тот же ключ, но отклонение вместо подтверждения, отклонён');
select throws_ok(format($$select public.cash_handover_decide(%L, true, null, null, null)$$, (select j ->> 'id' from h2)), '22023', 'request id required', 'Н11: без ключа отклонено');
select throws_ok(format($$select public.cash_handover_decide(%L, false, null, 'нет', gen_random_uuid())$$, (select j ->> 'id' from h2)), '22023', 'not pending', 'Н4: подтверждённую отклонить нельзя (другой ключ)');
select as_user(pg_temp.id('a1'));
select throws_ok(format($$select public.cash_handover_cancel(%L, gen_random_uuid())$$, (select j ->> 'id' from h2)), '22023', 'not pending', 'Н6: подтверждённую отменить нельзя');
select is((select (public.cash_handover_my_balance() -> 'totals' ->> 'unhanded')::numeric), 45::numeric, 'Н3/Н8: остаток 155 − 110 = 45, разница осталась у администратора');
select is((select (e ->> 'available')::numeric from jsonb_array_elements(public.cash_handover_my_balance() -> 'items') e where (e ->> 'id')::uuid = pg_temp.id('pay1')), 20::numeric, 'Н7: по платежу осталось 20');
select throws_ok($$select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', md5('c719:pay1')::uuid, 'amount', 21)), null, gen_random_uuid())$$,
  '22023', 'amount exceeds available', 'Н5: после подтверждения нельзя больше 20');
select is(public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay1'), 'amount', 20)), null, pg_temp.id('r3')) ->> 'status', 'pending', 'Н5: остаток 20 можно передать частью');

-- Отклонение (Н7, Н4)
select as_user(pg_temp.id('owner'));
create temp table rj on commit drop as select public.cash_handover_decide(
  (select (x ->> 'id')::uuid from jsonb_array_elements(public.cash_handover_list('pending')) x limit 1), false, null, 'не получил', pg_temp.id('rj')) j;
grant select on rj to authenticated;
select is((select j ->> 'status' from rj), 'rejected', 'Н7: отклонена');
select is(public.cash_handover_decide((select (j ->> 'id')::uuid from rj), false, null, ' не получил ', pg_temp.id('rj')) ->> 'status', 'rejected', 'Н11: повтор отклонения с тем же ключом возвращает прежний результат');
select throws_ok(format($$select public.cash_handover_decide(%L, false, null, 'иначе', %L)$$, (select j ->> 'id' from rj), pg_temp.id('rj')), '22023', 'request id reused', 'Н11: повтор отклонения с другим комментарием отклонён');
select as_user(pg_temp.id('a1'));
select is((select x ->> 'decision_comment' from jsonb_array_elements(public.cash_handover_list('rejected')) x), 'не получил', 'Н7: отправитель видит комментарий');
select is((select (public.cash_handover_my_balance() -> 'totals' ->> 'unhanded')::numeric), 45::numeric, 'Н7: отклонение не меняет остаток');
reset role;

-- Назначение ответственного (Н8)
select as_user(pg_temp.id('a1'));
select throws_ok($$select public.cash_handover_assign('payments', md5('c719:payN')::uuid, md5('c719:a2')::uuid, 'проверено')$$, '42501', null, 'Н8: администратор не назначает');
select as_user(pg_temp.id('owner'));
select throws_ok($$select public.cash_handover_assign('payments', md5('c719:payN')::uuid, md5('c719:a2')::uuid, ' ')$$, '22023', 'reason required', 'Н8: без основания отклонено');
select throws_ok($$select public.cash_handover_assign('payments', md5('c719:pay1')::uuid, md5('c719:a2')::uuid, 'x')$$, '22023', 'already attributed', 'Н8: платёж с recorded_by не переназначается');
select throws_ok($$select public.cash_handover_assign('payments', md5('c719:payB')::uuid, md5('c719:a2')::uuid, 'x')$$, '22023', 'not found', 'Н10: платёж другого клуба недоступен');
select throws_ok($$select public.cash_handover_assign('payments', md5('c719:payN')::uuid, md5('c719:coach')::uuid, 'x')$$, '22023', 'bad holder', 'Н8: ответственный должен быть администратором');
select is((select jsonb_array_length(public.cash_handover_owner_overview() -> 'unattributed')), 2, 'Н2: два платежа без ответственного');
select is((select jsonb_array_length(public.cash_handover_owner_overview('Isani') -> 'unattributed')), 0, 'Н10: фильтр по локации (у платежей без группы локации нет)');
select is(public.cash_handover_assign('payments', pg_temp.id('payN'), pg_temp.id('a2'), 'проверил по журналу')::jsonb ->> 'holder_id', pg_temp.id('a2')::text, 'Н8: назначено');
select throws_ok($$select public.cash_handover_assign('payments', md5('c719:payN')::uuid, md5('c719:a1')::uuid, 'ещё раз')$$, '22023', 'already assigned', 'Н8: повторное назначение отклонено');
reset role;
select is((select recorded_by from payments where id = pg_temp.id('payN')), null, 'Н8: исходный recorded_by не изменён');
select is((select count(*)::int from audit_log where action = 'cash_handover.assign' and entity_id = pg_temp.id('payN')), 1, 'Н8: аудит назначения');
select as_user(pg_temp.id('a2'));
select is((select (public.cash_handover_my_balance() -> 'totals' ->> 'available')::numeric), 130::numeric, 'Н8: назначенный платёж 70 вошёл в остаток администратора 2 (60 + 70)');
select as_user(pg_temp.id('owner'));
select is((select jsonb_array_length(public.cash_handover_owner_overview() -> 'unattributed')), 1, 'Н2: остался один без ответственного');
select is((select count(*)::int from jsonb_array_elements(public.cash_handover_owner_overview() -> 'holders')), 3, 'Н10: остатки по трём ответственным');
select is((select (h ->> 'unhanded')::numeric from jsonb_array_elements(public.cash_handover_owner_overview() -> 'holders') h where (h ->> 'user_id')::uuid = pg_temp.id('a1')), 45::numeric, 'Н10: Owner видит остаток администратора 1');
select is((select public.cash_handover_owner_overview() -> 'locations'), '["Isani"]'::jsonb, 'Н10: список локаций для фильтра');
select is((select jsonb_array_length(public.cash_handover_owner_overview() -> 'admins')), 3, 'Н8: кандидаты в ответственные: два админа и локальный админ клуба');
reset role;

-- Н9: неизменяемость (даже владельцу таблиц)
select throws_ok($$delete from owner_private.cash_handovers$$, '42501', 'cash history is immutable', 'Н9: удаление передач запрещено');
select throws_ok($$truncate owner_private.cash_handover_items$$, '0A000', null, 'Н9: очистка позиций запрещена (на таблицу ссылаются распределения возвратов)');
select throws_ok($$truncate owner_private.cash_handover_items cascade$$, '42501', 'cash history is immutable', 'Н9: очистка позиций каскадом запрещена');
select throws_ok($$update owner_private.cash_handovers set status = 'pending', decided_at = null where status = 'confirmed'$$, '42501', 'handover already decided', 'Н9: решённая передача не меняется');
select throws_ok($$update owner_private.cash_handover_items set declared = 1$$, '42501', 'handover item is immutable', 'Н9: заявленная сумма не меняется');
select throws_ok($$update owner_private.cash_holder_assignments set reason = 'x'$$, '42501', 'assignment is immutable', 'Н9: назначение не меняется');

-- Н13: доход не изменился, журналы платежей не тронуты
select as_user(pg_temp.id('owner'));
select is(public.owner_income_summary('2026-01-01', '2026-12-31'), (select j from income_before), 'Н13: Owner income не изменился после передач');
reset role;
select is((select count(*)::int from payments), 7, 'Н13: журнал платежей не менялся');

-- Н7: получатель с отозванной ролью Owner (в конце: роль не возвращается)
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = pg_temp.id('g1');
select as_user(pg_temp.id('owner'));
select throws_ok($$select public.cash_handover_owner_overview()$$, '42501', null, 'Н7: получатель с отозванной ролью Owner отклонён');
reset role;

select * from finish();
rollback;
