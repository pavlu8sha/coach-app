-- pgTAP: закрытие без оплаты доп. тренировки и визита за плату (0341, Issue #723). Условия: docs/SERVICE_WAIVE_723_ACCEPTANCE.md.
-- Номера «З…» — номера условий приёмки. Фикстуры вымышленные. Тесты написаны до миграции: на master без 0341 они красные.
begin;
create extension if not exists pgtap;
select plan(87);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00007230c001', 'Клуб'), ('00000000-0000-0000-0000-00007230c002', 'Другой клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-00007230a001', 972301, 'Админ', true, '00000000-0000-0000-0000-00007230c001'),
  ('00000000-0000-0000-0000-00007230a002', 972302, 'Админ другого клуба', true, '00000000-0000-0000-0000-00007230c002'),
  ('00000000-0000-0000-0000-00007230a003', 972303, 'Админ Исани', false, '00000000-0000-0000-0000-00007230c001'),
  ('00000000-0000-0000-0000-00007230a004', 972304, 'Админ Чиовани', false, '00000000-0000-0000-0000-00007230c001'),
  ('00000000-0000-0000-0000-00007230a005', 972305, 'Тренер', false, '00000000-0000-0000-0000-00007230c001'),
  ('00000000-0000-0000-0000-00007230a006', 972306, 'Родитель', false, null),
  ('00000000-0000-0000-0000-00007230a008', 972308, 'Владелец', false, '00000000-0000-0000-0000-00007230c001');
insert into location_admins (user_id, location) values
  ('00000000-0000-0000-0000-00007230a003', 'Исани'), ('00000000-0000-0000-0000-00007230a004', 'Чиовани');
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-00007230e001', '00000000-0000-0000-0000-00007230c001', 'U9-723', 'Исани');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-00007230a005', '00000000-0000-0000-0000-00007230e001');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-00007230d001', '00000000-0000-0000-0000-00007230c001', '00000000-0000-0000-0000-00007230e001', 'Аня', 'active'),
  ('00000000-0000-0000-0000-00007230d002', '00000000-0000-0000-0000-00007230c001', '00000000-0000-0000-0000-00007230e001', 'Боря', 'active'),
  ('00000000-0000-0000-0000-00007230d003', '00000000-0000-0000-0000-00007230c001', '00000000-0000-0000-0000-00007230e001', 'Вера', 'active'),
  ('00000000-0000-0000-0000-00007230d004', '00000000-0000-0000-0000-00007230c001', '00000000-0000-0000-0000-00007230e001', 'Гоша', 'active'),
  ('00000000-0000-0000-0000-00007230d005', '00000000-0000-0000-0000-00007230c001', '00000000-0000-0000-0000-00007230e001', 'Даша', 'active'),
  ('00000000-0000-0000-0000-00007230d006', '00000000-0000-0000-0000-00007230c001', '00000000-0000-0000-0000-00007230e001', 'Егор', 'active'),
  ('00000000-0000-0000-0000-00007230d009', '00000000-0000-0000-0000-00007230c002', null, 'Чужой', 'active');
update players set created_at = timestamptz '2026-01-01 12:00+04' where id::text like '00000000-0000-0000-0000-00007230d%';
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-00007230d001', '00000000-0000-0000-0000-00007230a006', 'test', now()),
  ('00000000-0000-0000-0000-00007230d002', '00000000-0000-0000-0000-00007230a006', 'test', now()),
  ('00000000-0000-0000-0000-00007230d003', '00000000-0000-0000-0000-00007230a006', 'test', now());
insert into club_settings (club_id, key, value) values ('00000000-0000-0000-0000-00007230c001', 'parent_debt_enabled', 'true');
insert into owner_private.grants (user_id, role, club_id, note) values
  ('00000000-0000-0000-0000-00007230a008', 'owner', '00000000-0000-0000-0000-00007230c001', 'тест 723');

-- Доп. тренировки: X1 прошедшая 30 ₾, X0 бесплатная, XF и XG будущие, X2 другого клуба
insert into extra_sessions (id, club_id, starts_on, amount, place) values
  ('00000000-0000-0000-0000-00007230f001', '00000000-0000-0000-0000-00007230c001', '2026-11-10', 30, 'Исани'),
  ('00000000-0000-0000-0000-00007230f000', '00000000-0000-0000-0000-00007230c001', '2026-11-11', 0, 'Исани'),
  ('00000000-0000-0000-0000-00007230f00f', '00000000-0000-0000-0000-00007230c001', tbilisi_day(now()) + 10, 30, 'Исани'),
  ('00000000-0000-0000-0000-00007230f00a', '00000000-0000-0000-0000-00007230c001', tbilisi_day(now()) + 11, 30, 'Исани'),
  ('00000000-0000-0000-0000-00007230f002', '00000000-0000-0000-0000-00007230c002', '2026-11-10', 30, 'Исани');
insert into extra_bookings (session_id, player_id) values
  ('00000000-0000-0000-0000-00007230f001', '00000000-0000-0000-0000-00007230d001'),
  ('00000000-0000-0000-0000-00007230f001', '00000000-0000-0000-0000-00007230d002'),
  ('00000000-0000-0000-0000-00007230f001', '00000000-0000-0000-0000-00007230d003'),
  ('00000000-0000-0000-0000-00007230f001', '00000000-0000-0000-0000-00007230d004'),
  ('00000000-0000-0000-0000-00007230f000', '00000000-0000-0000-0000-00007230d001'),
  ('00000000-0000-0000-0000-00007230f00f', '00000000-0000-0000-0000-00007230d001'),
  ('00000000-0000-0000-0000-00007230f00f', '00000000-0000-0000-0000-00007230d002'),
  ('00000000-0000-0000-0000-00007230f00a', '00000000-0000-0000-0000-00007230d001'),
  ('00000000-0000-0000-0000-00007230f00a', '00000000-0000-0000-0000-00007230d002'),
  ('00000000-0000-0000-0000-00007230f002', '00000000-0000-0000-0000-00007230d009');
-- Визиты за плату: тренировка группы 10.11
insert into sessions (id, group_id, starts_at, kind, source_key, class) values
  ('00000000-0000-0000-0000-000072305001', '00000000-0000-0000-0000-00007230e001', '2026-11-10 15:00+04', 'training', 'ATT|2026-11-10', 'regular');
insert into own_visits (session_id, player_id, amount) values
  ('00000000-0000-0000-0000-000072305001', '00000000-0000-0000-0000-00007230d001', 20),
  ('00000000-0000-0000-0000-000072305001', '00000000-0000-0000-0000-00007230d002', 20),
  ('00000000-0000-0000-0000-000072305001', '00000000-0000-0000-0000-00007230d003', 20),
  ('00000000-0000-0000-0000-000072305001', '00000000-0000-0000-0000-00007230d005', 0),
  ('00000000-0000-0000-0000-000072305001', '00000000-0000-0000-0000-00007230d009', 20);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create temp table snap (k text primary key, v jsonb);
grant all on snap to authenticated;
create temp table ids (k text primary key, id uuid);
insert into ids values
  ('X1', '00000000-0000-0000-0000-00007230f001'), ('X0', '00000000-0000-0000-0000-00007230f000'), ('XF', '00000000-0000-0000-0000-00007230f00f'),
  ('XG', '00000000-0000-0000-0000-00007230f00a'), ('X2', '00000000-0000-0000-0000-00007230f002'), ('S1', '00000000-0000-0000-0000-000072305001'),
  ('d1', '00000000-0000-0000-0000-00007230d001'), ('d2', '00000000-0000-0000-0000-00007230d002'), ('d3', '00000000-0000-0000-0000-00007230d003'),
  ('d4', '00000000-0000-0000-0000-00007230d004'), ('d5', '00000000-0000-0000-0000-00007230d005'), ('d6', '00000000-0000-0000-0000-00007230d006'),
  ('d9', '00000000-0000-0000-0000-00007230d009');
grant select on ids to authenticated, anon;
create or replace function pg_temp.i(k text) returns uuid language sql stable as $$ select id from ids where ids.k = $1 $$;

-- З17: права и настройки функций
select ok(not has_function_privilege('anon', 'public.extra_waive(uuid,uuid,text,text)', 'execute'), 'З17: anon не вызывает extra_waive');
select ok(not has_function_privilege('anon', 'public.own_visit_waive(uuid,uuid,text,text)', 'execute'), 'З17: anon не вызывает own_visit_waive');
select ok(has_function_privilege('authenticated', 'public.extra_waive(uuid,uuid,text,text)', 'execute') and has_function_privilege('authenticated', 'public.own_visit_waive(uuid,uuid,text,text)', 'execute'), 'З17: authenticated вызывает обе функции (права проверяются внутри)');
select ok(not has_function_privilege('authenticated', 'public.service_waive_args_ok(text,text)', 'execute'), 'З17: служебная проверка аргументов недоступна authenticated');
select is((select count(*)::int from pg_proc where oid in ('public.extra_waive(uuid,uuid,text,text)'::regprocedure, 'public.own_visit_waive(uuid,uuid,text,text)'::regprocedure,
             'public.extra_set_paid(uuid,uuid,boolean,text,numeric,date)'::regprocedure, 'public.own_visit_set_paid(uuid,uuid,boolean,text,numeric,date)'::regprocedure)
             and prosecdef and proconfig = array['search_path=public, pg_temp']), 4, 'З17: security definer и search_path = public, pg_temp');
select ok(not has_function_privilege('anon', 'public.parent_dues_with_payment_status()', 'execute') and has_function_privilege('authenticated', 'public.parent_dues_with_payment_status()', 'execute'), 'З17: пересозданная parent_dues_with_payment_status: authenticated да, anon нет');

-- З4: права
set local role anon;
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'club_free')$$, '42501', null, 'З4: аноним не закрывает доп. тренировку');
reset role;
select as_user('00000000-0000-0000-0000-00007230a005');
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'club_free')$$, '42501', 'forbidden', 'З4: тренер не закрывает доп. тренировку');
select throws_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d1'), 'club_free')$$, '42501', 'forbidden', 'З4: тренер не закрывает визит');
select as_user('00000000-0000-0000-0000-00007230a006');
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'club_free')$$, '42501', 'forbidden', 'З4: родитель не закрывает доп. тренировку');
select throws_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d1'), 'club_free')$$, '42501', 'forbidden', 'З4: родитель не закрывает визит');
select as_user('00000000-0000-0000-0000-00007230a004');
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'club_free')$$, '42501', 'forbidden', 'З4: админ другой локации не закрывает');
select as_user('00000000-0000-0000-0000-00007230a003');
select throws_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d1'), 'club_free')$$, '42501', 'forbidden', 'З4: визит закрывает только администратор (не админ локации)');
select as_user('00000000-0000-0000-0000-00007230a002');
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'club_free')$$, '42501', 'forbidden', 'З4: админ другого клуба не закрывает доп. тренировку');
select throws_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d1'), 'club_free')$$, '42501', 'forbidden', 'З4: админ другого клуба не закрывает визит');
select as_user('00000000-0000-0000-0000-00007230a001');
select throws_ok($$select extra_waive(pg_temp.i('X2'), pg_temp.i('d9'), 'club_free')$$, '42501', 'forbidden', 'З4: запись чужого клуба: forbidden');
select throws_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d9'), 'club_free')$$, '42501', 'forbidden', 'З4: визит игрока чужого клуба: forbidden');
reset role;
select is((select count(*)::int from extra_bookings where waived_reason is not null) + (select count(*)::int from own_visits where waived_reason is not null), 0, 'З4: после отказов закрытых записей нет');

-- З3: основание и причина
select as_user('00000000-0000-0000-0000-00007230a001');
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'discount', 'x')$$, '22023', 'bad reason', 'З3: чужое основание отклоняется');
select throws_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d1'), null)$$, '22023', 'bad reason', 'З3: без основания отклоняется');
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'individual', '   ')$$, '22023', 'comment required', 'З3: индивидуальное освобождение без причины отклоняется');
select throws_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d1'), 'individual')$$, '22023', 'comment required', 'З3: индивидуальное освобождение визита без причины отклоняется');
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'club_free', repeat('я', 501))$$, '22023', 'comment too long', 'З3: причина длиннее 500 знаков отклоняется');

-- З7: что закрыть нельзя
select throws_ok($$select extra_waive(pg_temp.i('X0'), pg_temp.i('d1'), 'club_free')$$, '22023', 'nothing to waive', 'З7: бесплатную тренировку закрывать нечего');
select throws_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d5'), 'club_free')$$, '22023', 'nothing to waive', 'З7: визит с суммой 0 закрывать нечего');
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d5'), 'club_free')$$, 'P0002', 'booking not found', 'З7: нет записи');
select throws_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d6'), 'club_free')$$, 'P0002', 'visit not found', 'З7: нет визита');
select lives_ok($$select extra_set_paid(pg_temp.i('X1'), pg_temp.i('d4'), true, 'Наличные', 30)$$, 'З7: d4 оплатил деньгами');
select throws_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d4'), 'club_free')$$, '22023', 'already paid', 'З7: оплаченную деньгами запись закрыть без оплаты нельзя');

-- снимки денег до закрытий (З5)
insert into snap select 'day', cash_day_service(tbilisi_day(now()));
insert into snap select 'report', cash_report(tbilisi_day(now()) - 30, tbilisi_day(now()));
reset role;
insert into snap select 'sp', to_jsonb((select count(*) from service_payments));
select as_user('00000000-0000-0000-0000-00007230a008');
insert into snap select 'owner', owner_income_summary('2026-01-01', tbilisi_day(now()));

-- З1: закрытие доп. тренировки (админ локации, без причины; админ, индивидуальное с причиной)
select as_user('00000000-0000-0000-0000-00007230a003');
select lives_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'club_free')$$, 'З1: админ локации закрывает по решению клуба');
select as_user('00000000-0000-0000-0000-00007230a001');
select lives_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d2'), 'individual', '  Многодетная семья  ')$$, 'З1: админ закрывает индивидуальным освобождением');
reset role;
select is((select row(paid, paid_amount, method, waived_reason, waived_comment, waived_by)::text from extra_bookings where session_id = pg_temp.i('X1') and player_id = pg_temp.i('d1')),
          row(true, 0::numeric(10,2), null::text, 'club_free', null::text, '00000000-0000-0000-0000-00007230a003'::uuid)::text, 'З1: закрыто: paid, 0, без способа, основание, автор');
select ok((select waived_at is not null from extra_bookings where session_id = pg_temp.i('X1') and player_id = pg_temp.i('d1')), 'З1: время закрытия записано');
select is((select waived_reason || '|' || waived_comment from extra_bookings where session_id = pg_temp.i('X1') and player_id = pg_temp.i('d2')), 'individual|Многодетная семья', 'З3: причина сохранена без пробелов по краям');

-- З2: закрытие визита
select as_user('00000000-0000-0000-0000-00007230a001');
select lives_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d1'), 'club_free')$$, 'З2: визит закрыт по решению клуба');
select lives_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d2'), 'individual', 'Травма')$$, 'З2: визит закрыт индивидуальным освобождением');
reset role;
select is((select row(paid, paid_amount, method, waived_reason, waived_comment, waived_by)::text from own_visits where session_id = pg_temp.i('S1') and player_id = pg_temp.i('d2')),
          row(true, 0::numeric(10,2), null::text, 'individual', 'Травма', '00000000-0000-0000-0000-00007230a001'::uuid)::text, 'З2: визит закрыт: paid, 0, основание, причина, автор');
select is((select count(*)::int from audit_log where action = 'service_waive'), 4, 'З1/З2: четыре закрытия в журнале действий');
select is((select after ->> 'reason' from audit_log where action = 'service_waive' and entity = 'own_visits' and after ->> 'player_id' = '00000000-0000-0000-0000-00007230d002'), 'individual', 'З1/З2: в журнале основание');

-- З5: денег нет
select is((select count(*)::int from service_payments where ref_id in (pg_temp.i('X1'), pg_temp.i('S1')) and player_id in (pg_temp.i('d1'), pg_temp.i('d2'))), 0, 'З5: в журнале платежей нет строк по закрытым записям');
select is(to_jsonb((select count(*) from service_payments)), (select v from snap where k = 'sp'), 'З5: журнал платежей не изменился');
select as_user('00000000-0000-0000-0000-00007230a001');
select is(cash_day_service(tbilisi_day(now())), (select v from snap where k = 'day'), 'З5: касса дня не изменилась');
select is(cash_report(tbilisi_day(now()) - 30, tbilisi_day(now())), (select v from snap where k = 'report'), 'З5: кассовый отчёт не изменился');
select as_user('00000000-0000-0000-0000-00007230a008');
select is(owner_income_summary('2026-01-01', tbilisi_day(now())), (select v from snap where k = 'owner'), 'З5: доходы владельца и «отметки без денег» не изменились');

-- З6: повтор ничего не меняет
select as_user('00000000-0000-0000-0000-00007230a001');
select lives_ok($$select extra_waive(pg_temp.i('X1'), pg_temp.i('d1'), 'individual', 'другая причина')$$, 'З6: повтор с другим основанием без ошибки');
select lives_ok($$select own_visit_waive(pg_temp.i('S1'), pg_temp.i('d1'), 'club_free')$$, 'З6: повтор закрытия визита без ошибки');
select lives_ok($$select extra_set_paid(pg_temp.i('X1'), pg_temp.i('d1'), true, 'Наличные', 30)$$, 'З6: оплата закрытой записи ничего не делает');
reset role;
select is((select waived_reason || '|' || coalesce(waived_comment, '-') || '|' || waived_by::text || '|' || paid_amount::text from extra_bookings where session_id = pg_temp.i('X1') and player_id = pg_temp.i('d1')),
          'club_free|-|00000000-0000-0000-0000-00007230a003|0.00', 'З6: основание, автор и сумма прежние');
select is((select count(*)::int from audit_log where action = 'service_waive'), 4, 'З6: дубля в журнале нет');
select is((select count(*)::int from service_payments where ref_id = pg_temp.i('X1') and player_id = pg_temp.i('d1')), 0, 'З6: платежа не появилось');

-- З8: оплата нулём при ненулевой цене отклоняется
select as_user('00000000-0000-0000-0000-00007230a001');
select throws_ok($$select extra_set_paid(pg_temp.i('X1'), pg_temp.i('d3'), true, 'Наличные', 0)$$, '22023', 'bad amount', 'З8: доп. тренировка: ноль при цене 30 отклоняется');
select throws_ok($$select own_visit_set_paid(pg_temp.i('S1'), pg_temp.i('d3'), true, 'Наличные', 0)$$, '22023', 'bad amount', 'З8: визит: ноль при сумме 20 отклоняется');
reset role;
select is((select paid from extra_bookings where session_id = pg_temp.i('X1') and player_id = pg_temp.i('d3')), false, 'З8: запись осталась неоплаченной');
select as_user('00000000-0000-0000-0000-00007230a001');
select lives_ok($$select extra_set_paid(pg_temp.i('X0'), pg_temp.i('d1'), true, 'Наличные', 0)$$, 'З8: при цене 0 оплата нулём как раньше');
select lives_ok($$select own_visit_set_paid(pg_temp.i('S1'), pg_temp.i('d5'), true, 'Наличные', 0)$$, 'З8: визит с суммой 0: оплата нулём как раньше');
select lives_ok($$select own_visit_set_paid(pg_temp.i('S1'), pg_temp.i('d3'), true, 'Перевод', 20)$$, 'З8: положительная оплата визита');
reset role;
select is((select sum(amount) from service_payments where kind = 'own_visit' and ref_id = pg_temp.i('S1') and player_id = pg_temp.i('d3')), 20::numeric, 'З8: положительная оплата в журнале платежей');

-- З10: долг родителя и «Все долги»
select as_user('00000000-0000-0000-0000-00007230a006');
select is((select array[due, paid, debt] from parent_dues() where kind = 'extra' and player_id = pg_temp.i('d1') and on_date = '2026-11-10'), array[30, 0, 0]::numeric[], 'З10: parent_dues: закрытая доп. тренировка без долга и без оплаты');
select is((select debt from parent_dues() where kind = 'extra' and player_id = pg_temp.i('d3') and on_date = '2026-11-10'), 30::numeric, 'З10: незакрытая запись остаётся долгом');
select is((select debt from parent_dues() where kind = 'own_visit' and player_id = pg_temp.i('d1')), 0::numeric, 'З10: parent_dues: закрытый визит без долга');
select is((select array[debt, confirmed_paid, historical_paid, waived] from parent_dues_with_payment_status() where kind = 'extra' and player_id = pg_temp.i('d1') and on_date = '2026-11-10'),
          array[0, 0, 0, 30]::numeric[], 'З10: со статусом: долг 0, денег 0, историческая 0, закрыто 30');
select is((select array[debt, confirmed_paid, waived] from parent_dues_with_payment_status() where kind = 'own_visit' and player_id = pg_temp.i('d2')),
          array[0, 0, 20]::numeric[], 'З10: со статусом: визит закрыт на 20');
select is((select waived from parent_dues_with_payment_status() where kind = 'own_visit' and player_id = pg_temp.i('d3')), 0::numeric, 'З10: оплаченный визит не закрыт');
select as_user('00000000-0000-0000-0000-00007230a001');
select is((select count(*)::int from club_dues() where player_id in (pg_temp.i('d1'), pg_temp.i('d2')) and kind in ('extra', 'own_visit')), 0, 'З10: «Все долги» не показывают закрытые записи');
select is((select count(*)::int from club_dues() where player_id = pg_temp.i('d3') and kind = 'extra'), 1, 'З10: «Все долги» показывают незакрытую');

-- З11: итог месяца «за визит»
select is((select array[(r ->> 'waived')::numeric, (r ->> 'paid')::numeric] from (select player_visit_month(pg_temp.i('d1'), '2026-11-01') r) x), array[20, 0]::numeric[], 'З11: закрыто 20, оплачено 0');

-- З9: снятие закрытия
select as_user('00000000-0000-0000-0000-00007230a003');
select lives_ok($$select extra_set_paid(pg_temp.i('X1'), pg_temp.i('d2'), false)$$, 'З9: админ локации снимает закрытие доп. тренировки');
select as_user('00000000-0000-0000-0000-00007230a005');
select throws_ok($$select own_visit_set_paid(pg_temp.i('S1'), pg_temp.i('d2'), false)$$, '42501', 'forbidden', 'З9: тренер не снимает закрытие визита');
select as_user('00000000-0000-0000-0000-00007230a001');
select lives_ok($$select own_visit_set_paid(pg_temp.i('S1'), pg_temp.i('d2'), false)$$, 'З9: администратор снимает закрытие визита');
reset role;
select is((select row(paid, paid_amount, waived_reason, waived_comment, waived_by, waived_at)::text from extra_bookings where session_id = pg_temp.i('X1') and player_id = pg_temp.i('d2')),
          row(false, null::numeric, null::text, null::text, null::uuid, null::timestamptz)::text, 'З9: запись снова неоплачена, поля закрытия пусты');
select is((select count(*)::int from service_payments where ref_id in (pg_temp.i('X1'), pg_temp.i('S1')) and player_id = pg_temp.i('d2')), 0, 'З9: сторно не пишется');
select is((select count(*)::int from audit_log where action = 'service_waive_undo'), 2, 'З9: снятие записано в журнал действий');
select as_user('00000000-0000-0000-0000-00007230a006');
select is((select debt from parent_dues() where kind = 'extra' and player_id = pg_temp.i('d2') and on_date = '2026-11-10'), 30::numeric, 'З9: после снятия долг вернулся');

-- З13: табло записи родителя
select as_user('00000000-0000-0000-0000-00007230a001');
select lives_ok($$select extra_waive(pg_temp.i('XF'), pg_temp.i('d1'), 'club_free')$$, 'З13: будущая тренировка закрыта без оплаты');
select as_user('00000000-0000-0000-0000-00007230a006');
select is((select string_agg((m ->> 'name') || ':' || (m ->> 'waived'), ',' order by m ->> 'name') from booking_board() b, jsonb_array_elements(b.mine) m where b.session_id = pg_temp.i('XF')),
          'Аня:true,Боря:false', 'З13: табло отдаёт waived у своих записей');

-- З12: отмена записи родителем и отмена тренировки
select lives_ok($$select booking_cancel('extra', pg_temp.i('XF'), pg_temp.i('d1'))$$, 'З12: родитель отменяет закрытую без оплаты запись');
reset role;
select is((select status || '|' || amount::text from booking_cancellations where session_id = pg_temp.i('XF') and player_id = pg_temp.i('d1')), 'cancelled|0.00', 'З12: в отменах cancelled и 0, а не «ждёт решения»');
select as_user('00000000-0000-0000-0000-00007230a001');
select lives_ok($$select extra_waive(pg_temp.i('XG'), pg_temp.i('d1'), 'individual', 'Освобождение')$$, 'З12: вторая будущая: d1 закрыт без оплаты');
select lives_ok($$select extra_set_paid(pg_temp.i('XG'), pg_temp.i('d2'), true, 'Перевод', 30)$$, 'З12: вторая будущая: d2 оплатил деньгами');
select lives_ok($$select extra_cancel_session(pg_temp.i('XG'), 'дождь')$$, 'З12: администратор отменяет тренировку');
reset role;
select is((select string_agg(player_id::text || ':' || status || ':' || amount::text, ',' order by player_id) from booking_cancellations where session_id = pg_temp.i('XG')),
          '00000000-0000-0000-0000-00007230d001:cancelled:0.00,00000000-0000-0000-0000-00007230d002:awaiting:30.00', 'З12: закрытая уходит cancelled/0, оплаченная ждёт решения по деньгам');

-- Ограничение базы: закрытие только согласованное
select throws_ok($$update extra_bookings set waived_reason = 'club_free', waived_at = now() where session_id = pg_temp.i('X1') and player_id = pg_temp.i('d3')$$, '23514', null, 'Хранение: закрытие у неоплаченной записи запрещено ограничением');
select throws_ok($$update own_visits set waived_reason = 'individual', waived_at = now(), paid = true, paid_amount = 0 where session_id = pg_temp.i('S1') and player_id = pg_temp.i('d2')$$, '23514', null, 'Хранение: индивидуальное без причины запрещено ограничением');
select throws_ok($$update own_visits set paid_amount = 20, method = 'Наличные' where session_id = pg_temp.i('S1') and player_id = pg_temp.i('d1')$$, '23514', null, 'Хранение: деньги у закрытой записи запрещены ограничением');

-- З16: прежние записи «оплачено 0» без основания допустимы и миграцией не трогаются
select lives_ok($$insert into extra_bookings (session_id, player_id, paid, paid_amount, method) values (pg_temp.i('X1'), pg_temp.i('d6'), true, 0, 'Наличные')$$, 'З16: старая запись «оплачено 0» без основания допустима');
select is((select waived_reason from extra_bookings where session_id = pg_temp.i('X1') and player_id = pg_temp.i('d6')), null, 'З16: у старой записи основания нет');

-- Прямой доступ: визит за плату нельзя менять в обход функций
select as_user('00000000-0000-0000-0000-00007230a001');
select throws_ok($$update own_visits set waived_reason = null where session_id = pg_temp.i('S1')$$, '42501', null, 'З17: прямой UPDATE own_visits от authenticated запрещён');
reset role;

select * from finish();
rollback;
