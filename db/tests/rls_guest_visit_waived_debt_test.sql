-- pgTAP: гостевое доп. посещение, закрытое без оплаты (0221), не долг у родителя (0406). Условия: docs/GUEST_VISIT_WAIVED_DEBT_ACCEPTANCE.md.
-- Номера «Г…» — номера условий приёмки. Фикстуры вымышленные. Тест написан до миграции: на master без 0406 он красный.
begin;
create extension if not exists pgtap;
select plan(29);

insert into clubs (id, name) values ('00000000-0000-0000-0000-0000406c0001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-0000406a0001', 940601, 'Админ', true, '00000000-0000-0000-0000-0000406c0001'),
  ('00000000-0000-0000-0000-0000406a0002', 940602, 'Родитель', false, null);
insert into groups (id, club_id, name, location) values
  ('00000000-0000-0000-0000-0000406e0001', '00000000-0000-0000-0000-0000406c0001', 'U11-406', 'Исани'),
  ('00000000-0000-0000-0000-0000406e0002', '00000000-0000-0000-0000-0000406c0001', 'U10-406', 'Исани');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-0000406d0001', '00000000-0000-0000-0000-0000406c0001', '00000000-0000-0000-0000-0000406e0002', 'Тимофей', 'active');
update players set created_at = timestamptz '2026-01-01 12:00+04' where id = '00000000-0000-0000-0000-0000406d0001';
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  ('00000000-0000-0000-0000-0000406d0001', '00000000-0000-0000-0000-0000406a0002', 'test', now());
insert into club_settings (club_id, key, value) values ('00000000-0000-0000-0000-0000406c0001', 'parent_debt_enabled', 'true');
-- шесть занятий U11 в прошлом: по одному визиту Тимофея на каждый случай
insert into sessions (id, group_id, starts_at, kind, source_key, class) values
  ('00000000-0000-0000-0000-0000406f0001', '00000000-0000-0000-0000-0000406e0001', '2026-11-02 15:00+04', 'training', 'ATT|2026-11-02', 'regular'),
  ('00000000-0000-0000-0000-0000406f0002', '00000000-0000-0000-0000-0000406e0001', '2026-11-03 15:00+04', 'training', 'ATT|2026-11-03', 'regular'),
  ('00000000-0000-0000-0000-0000406f0003', '00000000-0000-0000-0000-0000406e0001', '2026-11-04 15:00+04', 'training', 'ATT|2026-11-04', 'regular'),
  ('00000000-0000-0000-0000-0000406f0004', '00000000-0000-0000-0000-0000406e0001', '2026-11-05 15:00+04', 'training', 'ATT|2026-11-05', 'regular'),
  ('00000000-0000-0000-0000-0000406f0005', '00000000-0000-0000-0000-0000406e0001', '2026-11-06 15:00+04', 'training', 'ATT|2026-11-06', 'regular'),
  ('00000000-0000-0000-0000-0000406f0006', '00000000-0000-0000-0000-0000406e0001', '2026-11-09 15:00+04', 'training', 'ATT|2026-11-09', 'regular');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create or replace function visit_row(sid uuid) returns text language sql stable as $$
  select coalesce((select d.due::numeric(12,2)::text || '|' || d.paid::numeric(12,2)::text || '|' || d.debt::numeric(12,2)::text from parent_dues() d
                    where d.kind = 'visit' and d.on_date = (select tbilisi_day(starts_at) from sessions where id = sid)), 'нет строки') $$ security definer set search_path = public, pg_temp;
create or replace function visit_row2(sid uuid) returns text language sql stable as $$
  select coalesce((select d.due::numeric(12,2)::text || '|' || d.paid::numeric(12,2)::text || '|' || d.debt::numeric(12,2)::text || '|' || coalesce(d.confirmed_paid, 0)::numeric(12,2)::text || '|' || coalesce(d.historical_paid, 0)::numeric(12,2)::text || '|' || coalesce(d.waived, 0)::numeric(12,2)::text
                     from parent_dues_with_payment_status() d
                    where d.kind = 'visit' and d.on_date = (select tbilisi_day(starts_at) from sessions where id = sid)), 'нет строки') $$ security definer set search_path = public, pg_temp;
grant execute on function visit_row(uuid), visit_row2(uuid) to authenticated;

select as_user('00000000-0000-0000-0000-0000406a0001');
select session_guest_add(('00000000-0000-0000-0000-0000406f000' || n)::uuid, '00000000-0000-0000-0000-0000406d0001') from generate_series(1, 6) n;
reset role;
create temp table snap (k text primary key, v text);
grant all on snap to authenticated;
insert into snap select 'tables', md5((select string_agg(x::text, ',') from (select * from session_guests order by session_id) x) || (select count(*)::text from service_payments));

-- Г3: неоплаченный гость (занятие 1)
select as_user('00000000-0000-0000-0000-0000406a0002');
select is(visit_row('00000000-0000-0000-0000-0000406f0001'), '15.00|0.00|15.00', 'Г3: неоплаченный гость, долг 15');
select is(visit_row2('00000000-0000-0000-0000-0000406f0001'), '15.00|0.00|15.00|0.00|0.00|0.00', 'Г3: parent_dues_with_payment_status: долг 15, waived 0');
reset role;

-- Г1, Г2: закрытие без оплаты кнопкой «Без оплаты» (занятие 2)
select as_user('00000000-0000-0000-0000-0000406a0001');
select session_guest_discount('00000000-0000-0000-0000-0000406f0002', '00000000-0000-0000-0000-0000406d0001', 0, 'тренерский обмен');
select as_user('00000000-0000-0000-0000-0000406a0002');
select is(visit_row('00000000-0000-0000-0000-0000406f0002'), '15.00|0.00|0.00', 'Г1: закрыт без оплаты, долг 0 (parent_dues)');
select is(visit_row2('00000000-0000-0000-0000-0000406f0002'), '15.00|0.00|0.00|0.00|0.00|15.00', 'Г1/Г2: долг 0, подтверждённых и исторических оплат нет, waived 15');
select is((select coalesce(sum(debt), 0) from parent_dues() where kind = 'visit' and on_date in ('2026-11-02', '2026-11-03')), 15.00::numeric, 'Г1: из двух первых визитов долг только по неоплаченному');
select is((select coalesce(sum(debt), 0) from parent_dues_with_payment_status() where kind = 'visit' and on_date in ('2026-11-02', '2026-11-03')), 15.00::numeric, 'Г1: то же в parent_dues_with_payment_status');
reset role;

-- Г4: скидка до ненулевой суммы (занятие 3), затем оплата
select as_user('00000000-0000-0000-0000-0000406a0001');
select session_guest_discount('00000000-0000-0000-0000-0000406f0003', '00000000-0000-0000-0000-0000406d0001', 10, 'договорённость');
select as_user('00000000-0000-0000-0000-0000406a0002');
select is(visit_row('00000000-0000-0000-0000-0000406f0003'), '10.00|0.00|10.00', 'Г4: скидка до 10, долг 10');
select is(visit_row2('00000000-0000-0000-0000-0000406f0003'), '10.00|0.00|10.00|0.00|0.00|0.00', 'Г4: waived 0');
select as_user('00000000-0000-0000-0000-0000406a0001');
select session_guest_set_paid('00000000-0000-0000-0000-0000406f0003', '00000000-0000-0000-0000-0000406d0001', true, 'Наличные', null, '2026-11-04');
select as_user('00000000-0000-0000-0000-0000406a0002');
select is(visit_row('00000000-0000-0000-0000-0000406f0003'), '10.00|10.00|0.00', 'Г4: оплачено 10, долг 0');
select is((select coalesce(waived, 0)::numeric(12,2)::text from parent_dues_with_payment_status() where kind = 'visit' and on_date = '2026-11-04'), '0.00', 'Г4: у оплаченной скидки waived 0');
reset role;

-- Г5: полностью оплаченный (занятие 4) и частично оплаченный (занятие 5)
select as_user('00000000-0000-0000-0000-0000406a0001');
select session_guest_set_paid('00000000-0000-0000-0000-0000406f0004', '00000000-0000-0000-0000-0000406d0001', true, 'Перевод', null, '2026-11-05');
reset role;
update session_guests set paid = true, paid_amount = 5, method = 'Наличные'
 where session_id = '00000000-0000-0000-0000-0000406f0005' and player_id = '00000000-0000-0000-0000-0000406d0001';
select as_user('00000000-0000-0000-0000-0000406a0002');
select is(visit_row('00000000-0000-0000-0000-0000406f0004'), '15.00|15.00|0.00', 'Г5: полностью оплачен, долг 0');
select is((select coalesce(waived, 0)::numeric(12,2)::text from parent_dues_with_payment_status() where kind = 'visit' and on_date = '2026-11-05'), '0.00', 'Г5: у оплаченного waived 0');
select is(visit_row('00000000-0000-0000-0000-0000406f0005'), '15.00|5.00|10.00', 'Г5: частично оплачен, долг равен остатку 10');
select is((select coalesce(waived, 0)::numeric(12,2)::text from parent_dues_with_payment_status() where kind = 'visit' and on_date = '2026-11-06'), '0.00', 'Г5: у частично оплаченного waived 0');
reset role;

-- Г6: «Вернуть в долг» (занятие 2)
select as_user('00000000-0000-0000-0000-0000406a0001');
select session_guest_set_paid('00000000-0000-0000-0000-0000406f0002', '00000000-0000-0000-0000-0000406d0001', false);
select as_user('00000000-0000-0000-0000-0000406a0002');
select is(visit_row('00000000-0000-0000-0000-0000406f0002'), '15.00|0.00|15.00', 'Г6: после «Вернуть в долг» долг снова 15');
select is(visit_row2('00000000-0000-0000-0000-0000406f0002'), '15.00|0.00|15.00|0.00|0.00|0.00', 'Г6: waived снова 0');
reset role;

-- Г8: админский список долгов не содержит закрытый без оплаты визит (занятие 6)
select as_user('00000000-0000-0000-0000-0000406a0001');
select session_guest_discount('00000000-0000-0000-0000-0000406f0006', '00000000-0000-0000-0000-0000406d0001', 0, 'тренерский обмен');
select is((select count(*)::int from club_dues() where kind = 'visit' and ref_id = '00000000-0000-0000-0000-0000406f0006'), 0, 'Г8: club_dues не содержит закрытый без оплаты визит');
select is((select count(*)::int from club_dues() where kind = 'visit' and ref_id = '00000000-0000-0000-0000-0000406f0001'), 1, 'Г8: club_dues содержит неоплаченный визит');
select as_user('00000000-0000-0000-0000-0000406a0002');
select is(visit_row('00000000-0000-0000-0000-0000406f0006'), '15.00|0.00|0.00', 'Г1: второй закрытый без оплаты визит, долг 0');
select is((select sum(debt) from parent_dues() where kind = 'visit'), 40.00::numeric, 'Итого долг по визитам: 15 (занятие 1) + 15 (возврат, занятие 2) + 10 (остаток, занятие 5)');
select is((select sum(debt) from parent_dues_with_payment_status() where kind = 'visit'), 40.00::numeric, 'Итого то же в parent_dues_with_payment_status');
reset role;

-- Г7: права и свойства функций
select ok(not has_function_privilege('anon', 'parent_dues()', 'execute'), 'Г7: anon без execute parent_dues');
select ok(has_function_privilege('authenticated', 'parent_dues()', 'execute'), 'Г7: authenticated с execute parent_dues');
select ok(not has_function_privilege('anon', 'parent_dues_with_payment_status()', 'execute'), 'Г7: anon без execute parent_dues_with_payment_status');
select ok(has_function_privilege('authenticated', 'parent_dues_with_payment_status()', 'execute'), 'Г7: authenticated с execute parent_dues_with_payment_status');
select is((select count(*)::int from pg_proc p where p.oid in ('parent_dues()'::regprocedure, 'parent_dues_with_payment_status()'::regprocedure)
            and p.prosecdef and p.proconfig = array['search_path=public, pg_temp']), 2, 'Г7: security definer и search_path прежние');
select is((select count(*)::int from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where p.oid in ('parent_dues()'::regprocedure, 'parent_dues_with_payment_status()'::regprocedure)
              and a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner and a.grantee::regrole::text <> 'authenticated'), 0, 'Г7: других получателей execute нет');
select is((select count(*)::int from pg_proc where proname in ('parent_dues', 'parent_dues_with_payment_status') and pronamespace = 'public'::regnamespace), 2, 'Г7: перегрузок не появилось');
reset role;

-- Г9: данные миграция не трогает (только функции): суммы визитов сохранились
select is((select string_agg(session_id::text || ':' || amount || ':' || coalesce(paid_amount::text, '-'), ',' order by session_id) from session_guests),
          '00000000-0000-0000-0000-0000406f0001:15.00:-,00000000-0000-0000-0000-0000406f0002:15.00:-,00000000-0000-0000-0000-0000406f0003:10.00:10.00,00000000-0000-0000-0000-0000406f0004:15.00:15.00,00000000-0000-0000-0000-0000406f0005:15.00:5.00,00000000-0000-0000-0000-0000406f0006:15.00:0.00',
          'Г9: суммы визитов не менялись, закрытие без оплаты хранится как paid_amount 0');

select * from finish();
rollback;
