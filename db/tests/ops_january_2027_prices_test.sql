-- pgTAP: цена января 2027 у Ortachala и Isani (db/ops/january-2027-prices-ortachala-isani.sql). Условие К-10 в docs/SCHEDULE_HOLIDAY_ACCEPTANCE.md.
-- Проверяется сам файл скрипта: предпросмотр 2 и блок применения берутся из него по заголовкам разделов. Запуск из корня репозитория.
begin;
create extension if not exists pgtap;
create function tj(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00001a27' || lpad(n::text, 4, '0'))::uuid $$;
select plan(25);

\set preview `sed -n '/ПРЕДПРОСМОТР 2:/,/ПРЕДПРОСМОТР 3:/p' db/ops/january-2027-prices-ortachala-isani.sql | grep -v '^--' | tr -d ';'`
\set apply `sed -n '/===== ПРИМЕНЕНИЕ/,/===== СВЕРКА/p' db/ops/january-2027-prices-ortachala-isani.sql | grep -v '^--'`

-- в базе может уже быть клуб Kickstart: на время теста ссылка на бота только у тестового
update club_profile set bot_username = null where lower(bot_username) = 'kicksapp';
insert into clubs (id, name) values (tj(1), 'Kickstart тест'), (tj(2), 'Второй клуб тест');

select throws_ok(:'apply', 'P0001', null, 'К-10: без клуба Kickstart скрипт останавливается');

insert into club_profile (club_id, title, bot_username) values (tj(1), 'Kickstart тест', 'kicksapp'), (tj(2), 'Второй клуб тест', 'secondbot')
  on conflict (club_id) do update set bot_username = excluded.bot_username;
insert into groups (id, club_id, name, location) values
  (tj(11), tj(1), 'U10-Т', 'Ortachala'), (tj(12), tj(1), 'U9-Т', 'Исани'), (tj(13), tj(1), 'U8-Т', 'Красный парк'), (tj(14), tj(2), 'U9-Т', 'Исани');
insert into prices (club_id, group_id, kind, amount, valid_from) values (tj(1), null, 'subscription', 165, '2026-09-01'), (tj(2), null, 'subscription', 200, '2026-09-01');
insert into users (id, telegram_id, display_name, is_admin) values (tj(90), 912027001, 'Админ теста', true);
update users set club_id = tj(1) where id = tj(90);
insert into players (id, club_id, group_id, full_name, status) values
  (tj(101), tj(1), tj(11), 'Без Оплаты', 'active'), (tj(102), tj(1), tj(11), 'Оплатил Всё', 'active'), (tj(103), tj(1), tj(12), 'Оплатил Часть', 'active'),
  (tj(104), tj(1), tj(12), 'Ручная Сумма', 'active'), (tj(105), tj(1), tj(12), 'Со Скидкой', 'active'), (tj(106), tj(1), tj(13), 'Красный Парк', 'active'),
  (tj(107), tj(2), tj(14), 'Чужой Клуб', 'active'), (tj(108), tj(1), tj(11), 'Оплата Без Строки', 'active'), (tj(109), tj(1), tj(11), 'Платил Декабрь', 'active'),
  (tj(110), tj(1), tj(11), 'Оплату Отменили', 'active');
insert into subscriptions (player_id, group_id, month, amount_due) values
  (tj(101), tj(11), '2027-01-01', 165), (tj(102), tj(11), '2027-01-01', 165), (tj(103), tj(12), '2027-01-01', 165),
  (tj(104), tj(12), '2027-01-01', 120), (tj(106), tj(13), '2027-01-01', 165),
  (tj(107), tj(14), '2027-01-01', 200), (tj(109), tj(11), '2027-01-01', 165), (tj(110), tj(11), '2027-01-01', 165);
insert into subscriptions (player_id, group_id, month, amount_due, discount, closed_kind, closed_reason) values (tj(105), tj(12), '2027-01-01', 165, true, 'discount', 'тест');
-- платежи как их пишет payment_add: subscription_id пустой, месяц в for_month либо по дате оплаты
insert into payments (player_id, amount, paid_on, for_month, method) values
  (tj(102), 165, '2026-12-20', '2027-01-01', 'cash'), (tj(103), 65, '2027-01-03', null, 'cash'),
  (tj(108), 50, '2026-12-21', '2027-01-01', 'cash'), (tj(109), 165, '2026-12-05', null, 'cash');
insert into payments (id, player_id, amount, paid_on, for_month, method) values (tj(201), tj(110), 165, '2026-12-20', '2027-01-01', 'cash');
insert into payments (player_id, amount, paid_on, for_month, method, cancels) values (tj(110), -165, '2026-12-20', '2027-01-01', 'cash', tj(201));
select is((select count(*)::int from payments where player_id in (tj(102), tj(103)) and subscription_id is not null), 0, 'К-10: у платежей теста subscription_id пустой, как после payment_add');

select lives_ok('create temp table pv as ' || :'preview', 'К-10: предпросмотр выполняется');
select results_eq($$select full_name, vneseno::numeric, dolg_seychas::numeric, dolg_posle::numeric, sverh_ceny::numeric from pv where full_name in ('Оплатил Всё', 'Оплатил Часть') order by 1$$,
  $$values ('Оплатил Всё', 165::numeric, 0::numeric, 0::numeric, 65::numeric), ('Оплатил Часть', 65, 100, 35, 0)$$, 'К-10: предпросмотр показывает внесенное, долг до и после и сумму сверх цены');
select is((select count(*)::int from pv where resultat = 'stroka ostaetsya: est oplata'), 2, 'К-10: оплатившие выведены списком');
select is((select resultat from pv where full_name = 'Ручная Сумма'), 'stroka ostaetsya: summa ne po cene (ruchnaya)', 'К-10: ручная сумма отмечена');
select is((select resultat from pv where full_name = 'Со Скидкой'), 'stroka ostaetsya: skidka ili zakrytie', 'К-10: скидка отмечена');
select is((select vneseno::numeric from pv where full_name = 'Оплата Без Строки'), 50::numeric, 'К-10: оплата без строки абонемента тоже в списке');
select is((select resultat from pv where full_name = 'Платил Декабрь'), 'stroka obnovitsya do 100', 'К-10: оплата за декабрь не считается январской');
select is((select count(*)::int from pv where full_name in ('Красный Парк', 'Чужой Клуб')), 0, 'К-10: Красный парк и другой клуб в предпросмотр не попали');

select lives_ok(:'apply', 'К-10: применение выполняется');
select is((select amount_due from subscriptions where player_id = tj(101)), 100::numeric, 'К-10: строка без оплаты стала 100');
select is((select amount_due from subscriptions where player_id = tj(102)), 165::numeric, 'К-10: строка с полной оплатой не тронута');
select is((select amount_due from subscriptions where player_id = tj(103)), 165::numeric, 'К-10: строка с частичной оплатой не тронута');
select is((select amount_due from subscriptions where player_id = tj(104)), 120::numeric, 'К-10: ручная сумма не тронута');
select is((select amount_due from subscriptions where player_id = tj(105)), 165::numeric, 'К-10: строка со скидкой не тронута');
select is((select amount_due from subscriptions where player_id = tj(110)), 100::numeric, 'К-10: отмененная оплата не считается оплатой');
select is((select array_agg(amount_due order by player_id) from subscriptions where player_id in (tj(106), tj(107))), array[165, 200]::numeric[], 'К-10: Красный парк и другой клуб не тронуты');
select is(array[tariff_for(tj(1), tj(11), '2027-01-01'), tariff_for(tj(1), tj(12), '2027-01-01'), tariff_for(tj(1), tj(11), '2027-02-01')], array[100, 100, 165]::numeric[], 'К-10: январь 100, февраль 165');
select is(array[tariff_for(tj(1), tj(13), '2027-01-01'), tariff_for(tj(2), tj(14), '2027-01-01')], array[165, 200]::numeric[], 'К-10: цена Красного парка и второго клуба прежняя');
select is((select count(*)::int from prices where group_id = tj(14)), 0, 'К-10: у группы второго клуба на Исани цена не создана');

-- колонка dolg_posle считается так же, как долг в приложении: цена группы минус внесенное за месяц
select is((select dolg_posle::numeric from pv where full_name = 'Оплатил Часть'),
  (select tariff_for(tj(1), tj(12), '2027-01-01') - sum(amount) from payments where player_id = tj(103) and pay_month = '2027-01-01'), 'К-10: долг частично оплатившего после смены цены 35');

select lives_ok(:'apply', 'К-10: повторный запуск без ошибок');
select is((select count(*)::int from prices where group_id in (tj(11), tj(12)) and valid_from = '2027-01-01'), 2, 'К-10: повтор не добавил вторую цену');
select is((select amount_due from subscriptions where player_id = tj(103)), 165::numeric, 'К-10: повтор не тронул оплатившего');

select * from finish();
rollback;
