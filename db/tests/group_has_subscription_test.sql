-- pgTAP: #1008, признак «есть абонемент» у группы вместо ее названия.
begin;
create extension if not exists pgtap;
select plan(11);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 8001, 'Админ', true);
insert into groups (id, club_id, name) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9-A'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000c001', 'Индивидуальные / Вратарские');
insert into players (id, club_id, group_id, full_name) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Групповой'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e3', 'Индивидуальный');
insert into prices (club_id, group_id, kind, amount, valid_from) values
  ('00000000-0000-0000-0000-00000000c001', null, 'subscription', 165, '2026-09-01');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create or replace function debt_names() returns text language sql as $$
  select coalesce(string_agg(full_name, ', ' order by full_name), '')
  from debtors(date_trunc('month', (now() at time zone 'Asia/Tbilisi')::date)::date)
$$;

select has_column('public', 'groups', 'has_subscription', 'у группы есть признак has_subscription');
select col_is_null('public', 'groups', 'has_subscription', 'признак может быть пустым: группа не классифицирована');
select col_hasnt_default('public', 'groups', 'has_subscription', 'новая группа не получает признак молча');

-- признак не заполнен: старое правило по названию
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(debt_names(), 'Групповой', 'без признака индивидуальная группа по названию в долги не входит, как раньше');
reset role;

-- переименование не меняет свойства, если признак задан
update groups set has_subscription = false, name = 'Персональные' where id = '00000000-0000-0000-0000-0000000000e3';
update groups set has_subscription = true, name = 'Индивидуальные / Вратарские' where id = '00000000-0000-0000-0000-0000000000e1';
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(debt_names(), 'Групповой', 'после переименования должники те же: решает признак, а не название');
reset role;

-- признак сильнее названия в обе стороны
update groups set has_subscription = false where id = '00000000-0000-0000-0000-0000000000e1';
update groups set has_subscription = true where id = '00000000-0000-0000-0000-0000000000e3';
select as_user('00000000-0000-0000-0000-0000000000a1');
select is(debt_names(), 'Индивидуальный', 'группа без абонемента не в долгах, группа с абонементом в долгах');
reset role;

-- строки абонемента: create_subscription_month не создает строку группе без абонемента
select create_subscription_month(date_trunc('month', (now() at time zone 'Asia/Tbilisi')::date)::date);
select is((select count(*)::int from subscriptions where player_id = '00000000-0000-0000-0000-00000000d001'), 0, 'игроку группы без абонемента строка абонемента не создается');
select is((select count(*)::int from subscriptions where player_id = '00000000-0000-0000-0000-00000000d005'), 1, 'игроку группы с абонементом строка создается, хотя название индивидуальное');

-- страж: все девять функций читают признак
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('create_subscription_month', 'subscription_month_auto', 'subscription_month_missing', 'debtors',
                              'parent_debts', 'club_dues', 'own_visits_backfill', 'attendance_own_visit_sync', 'debt_reminder_plan')
            and p.prosrc like '%has_subscription%'), 9, 'девять функций читают groups.has_subscription');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('create_subscription_month', 'subscription_month_auto', 'subscription_month_missing', 'debtors',
                              'parent_debts', 'club_dues', 'own_visits_backfill', 'attendance_own_visit_sync', 'debt_reminder_plan')), 9, 'у каждой функции одно определение');

-- переименование группы без признака по-прежнему меняет поведение: это видно в предпросмотре
update groups set has_subscription = null where id = '00000000-0000-0000-0000-0000000000e3';
select is((select count(*)::int from groups where has_subscription is null), 1, 'неклассифицированная группа видна по пустому признаку');

select * from finish();
rollback;
