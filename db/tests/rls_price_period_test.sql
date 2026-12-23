-- pgTAP: цена абонемента на период (0439). Условия: docs/PRICE_PERIOD_ACCEPTANCE.md (ЦП-01...ЦП-11).
-- Права проверяются на базе с привилегиями по умолчанию Supabase. Месяцы считаются от текущего: m(0) текущий, m(1) следующий.
begin;
create extension if not exists pgtap;
create function tp(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-000004390' || lpad(n::text, 3, '0'))::uuid $$;
create function m(n int) returns date language sql stable as $$ select (date_trunc('month', tbilisi_day(now())) + make_interval(months => n))::date $$;
select plan(60);

insert into clubs (id, name) values (tp(1), 'Клуб Ц'), (tp(2), 'Другой клуб Ц');
insert into users (id, telegram_id, display_name, is_admin) values (tp(3), 43900003, 'Админ Ц', true), (tp(4), 43900004, 'Админ другого клуба', true), (tp(5), 43900005, 'Тренер Ц', false), (tp(6), 43900006, 'Родитель Ц', false);
update users set club_id = tp(1) where id in (tp(3), tp(5), tp(6));
update users set club_id = tp(2) where id = tp(4);
insert into groups (id, club_id, name, location) values (tp(11), tp(1), 'Ц-A', 'Исани'), (tp(12), tp(1), 'Ц-B', 'Исани'), (tp(13), tp(1), 'Ц-C', 'Красный парк'), (tp(14), tp(2), 'Чужая', 'Исани'), (tp(15), tp(1), 'Без абонемента', 'Исани');
update groups set has_subscription = false where id = tp(15);
insert into coach_groups (user_id, group_id) values (tp(5), tp(11));
insert into prices (id, club_id, group_id, kind, amount, valid_from) values (tp(20), tp(1), null, 'subscription', 165, '2026-01-01'), (tp(21), tp(1), tp(12), 'subscription', 150, '2026-01-01'), (tp(22), tp(2), null, 'subscription', 200, '2026-01-01');
insert into players (id, club_id, group_id, full_name, status) values
  (tp(31), tp(1), tp(11), 'Без оплаты', 'active'), (tp(32), tp(1), tp(11), 'Оплатил все', 'active'), (tp(33), tp(1), tp(11), 'Оплатил часть', 'active'), (tp(34), tp(1), tp(11), 'Скидка', 'active'),
  (tp(35), tp(1), tp(11), 'Ручная', 'active'), (tp(36), tp(1), tp(12), 'Группа Б', 'active'), (tp(37), tp(1), tp(13), 'Не выбран', 'active'), (tp(38), tp(2), tp(14), 'Чужой', 'active'), (tp(39), tp(1), tp(11), 'Оплата без строки', 'active');
insert into subscriptions (player_id, group_id, month, amount_due) values
  (tp(31), tp(11), m(1), 165), (tp(32), tp(11), m(1), 165), (tp(33), tp(11), m(1), 165), (tp(35), tp(11), m(1), 120), (tp(36), tp(12), m(1), 150), (tp(37), tp(13), m(1), 165), (tp(38), tp(14), m(1), 200), (tp(31), tp(11), m(3), 165);
insert into subscriptions (player_id, group_id, month, amount_due, discount, closed_kind, closed_reason) values (tp(34), tp(11), m(1), 165, true, 'discount', 'тест');
insert into payments (player_id, amount, paid_on, for_month, method) values (tp(32), 165, m(0), m(1), 'cash'), (tp(33), 65, m(0), m(1), 'cash'), (tp(39), 50, m(0), m(1), 'cash');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid), tp(int), m(int) to authenticated;
create temp table res (n serial, k text, j jsonb);
grant all on res to authenticated;
grant all on sequence res_n_seq to authenticated;
create function due(p int, mm int) returns numeric language sql stable as $$ select amount_due from subscriptions where player_id = tp(p) and month = m(mm) $$;

-- ЦП-08: права
select ok(not has_function_privilege('anon', 'price_period_preview(uuid[],date,date,numeric)', 'execute'), 'ЦП-08: anon без предпросмотра');
select ok(not has_function_privilege('anon', 'price_period_set(uuid[],date,date,numeric)', 'execute'), 'ЦП-08: anon без сохранения');
select ok(not has_function_privilege('anon', 'price_period_cancel(uuid[])', 'execute'), 'ЦП-08: anon без отмены');
select ok(not has_function_privilege('authenticated', 'price_period_rows(uuid,uuid[],date,date)', 'execute'), 'ЦП-08: служебный список строк закрыт');
select ok(not has_function_privilege('authenticated', 'price_period_check(uuid[],date,date,numeric)', 'execute'), 'ЦП-08: служебная проверка закрыта');
select as_user(tp(5));
select throws_ok($$select price_period_preview(array[tp(11)], m(1), m(1), 100)$$, '42501', null, '[public.price_period_preview(uuid[],date,date,numeric)] direct');
select throws_ok($$select price_period_set(array[tp(11)], m(1), m(1), 100)$$, '42501', null, '[public.price_period_set(uuid[],date,date,numeric)] direct');
select throws_ok($$select price_period_cancel(array[tp(20)])$$, '42501', null, '[public.price_period_cancel(uuid[])] direct');
select as_user(tp(6));
select throws_ok($$select price_period_set(array[tp(11)], m(1), m(1), 100)$$, '42501', null, 'ЦП-08: родитель получает отказ');
reset role;

-- ЦП-01: проверка входа
select as_user(tp(3));
select throws_ok($$select price_period_set(array[]::uuid[], m(1), m(1), 100)$$, '22023', 'groups required', 'ЦП-01: без групп');
select throws_ok($$select price_period_set(array[tp(15)], m(1), m(1), 100)$$, '22023', 'group has no subscription', 'ЦП-01: группа без абонемента');
select throws_ok($$select price_period_set(array[tp(11)], m(-1), m(1), 100)$$, '22023', 'price period in the past', 'ЦП-01: прошлый месяц');
select throws_ok($$select price_period_set(array[tp(11)], m(2), m(1), 100)$$, '22023', 'invalid price period', 'ЦП-01: конец раньше начала');
select throws_ok($$select price_period_set(array[tp(11)], m(1), m(13), 100)$$, '22023', 'invalid price period', 'ЦП-01: больше 12 месяцев');
select throws_ok($$select price_period_set(array[tp(11)], m(1) + 1, m(2), 100)$$, '22023', 'invalid price period', 'ЦП-01: не первое число');
select throws_ok($$select price_period_set(array[tp(11)], m(1), m(1), -1)$$, '22023', 'invalid price amount', 'ЦП-01: отрицательная сумма');
select throws_ok($$select price_period_set(array[tp(11)], m(1), m(1), 'NaN')$$, '22023', 'invalid price amount', 'ЦП-01: NaN');
select throws_ok($$select price_period_preview(array[tp(11)], m(1), m(1), 10000001)$$, '22023', 'invalid price amount', 'ЦП-01: сумма больше предела');
select lives_ok($$select price_period_preview(array[tp(11)], m(1), m(1), 150000)$$, 'ЦП-01: у клуба в другой валюте цена бывает больше 100000');
select throws_ok($$select price_period_set(array[tp(11), tp(14)], m(1), m(1), 100)$$, '42501', null, 'ЦП-08: группа другого клуба в списке отклоняет все');

-- ЦП-03: предпросмотр
insert into res (k, j) select 'pv', price_period_preview(array[tp(11), tp(12)], m(1), m(2), 100);
reset role;
select is((select jsonb_path_query_array(j, '$.groups[*].name') from res where k = 'pv'), '["Ц-A", "Ц-B"]'::jsonb, 'ЦП-03: обе группы');
select is((select jsonb_path_query_array(j, '$.groups[*].price') from res where k = 'pv'), '[165.00, 150.00]'::jsonb, 'ЦП-03: цена сейчас у каждой группы своя');
select is((select jsonb_path_query_array(j, '$.groups[*].after') from res where k = 'pv'), '[165.00, 150.00]'::jsonb, 'ЦП-03: цена после периода');
select is((select j - 'groups' - 'payers' from res where k = 'pv'), '{"update": 2, "closed": 1, "manual": 1}'::jsonb, 'ЦП-03: пересчитаются 2, закрытых 1, ручных 1');
select is((select jsonb_agg(jsonb_build_array(x->>'name', (x->>'paid')::numeric, (x->>'debt_now')::numeric, (x->>'debt_after')::numeric, (x->>'over')::numeric) order by x->>'name') from res, jsonb_array_elements(j->'payers') x where k = 'pv'),
  '[["Оплата без строки", 50.00, 115.00, 50.00, 0], ["Оплатил все", 165.00, 0, 0, 65.00], ["Оплатил часть", 65.00, 100.00, 35.00, 0]]'::jsonb, 'ЦП-03, ЦП-05: внесенное, долг до и после, сверх цены');
select is((select count(*)::int from prices where club_id = tp(1)), 2, 'ЦП-03: предпросмотр ничего не сохранил');

-- ЦП-02, ЦП-04: сохранение
select as_user(tp(3));
insert into res (k, j) select 'set', price_period_set(array[tp(11), tp(12)], m(1), m(2), 100);
reset role;
select is((select j from res where k = 'set'), '{"groups": 2, "rows": 2}'::jsonb, 'ЦП-04: две группы, две строки');
select is(array[tariff_for(tp(1), tp(11), m(0)), tariff_for(tp(1), tp(11), m(1)), tariff_for(tp(1), tp(11), m(2)), tariff_for(tp(1), tp(11), m(3))], array[165, 100, 100, 165]::numeric[], 'ЦП-02: цена только в выбранные месяцы');
select is(array[tariff_for(tp(1), tp(12), m(2)), tariff_for(tp(1), tp(12), m(3))], array[100, 150]::numeric[], 'ЦП-02: своя цена группы вернулась');
select is(array[tariff_for(tp(1), tp(13), m(1)), tariff_for(tp(2), tp(14), m(1))], array[165, 200]::numeric[], 'ЦП-02: другая группа и другой клуб не изменились');
select is(array[due(31, 1), due(36, 1)], array[100, 100]::numeric[], 'ЦП-04: неоплаченные пересчитаны');
select is(array[due(32, 1), due(33, 1)], array[165, 165]::numeric[], 'ЦП-04: оплаченные не тронуты');
select is(array[due(34, 1), due(35, 1)], array[165, 120]::numeric[], 'ЦП-04: скидка и ручная сумма не тронуты');
select is(array[due(31, 3), due(37, 1), due(38, 1)], array[165, 165, 200]::numeric[], 'ЦП-02: месяц после периода, другая группа и другой клуб не тронуты');
select is((select count(*)::int from audit_log where action = 'price_period_set' and entity_id = tp(1) and jsonb_array_length(after->'rows') = 2 and actor_id = tp(3)), 1, 'ЦП-10: журнал с прежними суммами');

-- ЦП-06: повтор и конфликт
select as_user(tp(3));
insert into res (k, j) select 'again', price_period_set(array[tp(11), tp(12)], m(1), m(2), 100);
select throws_ok($$select price_period_set(array[tp(11), tp(13)], m(1), m(1), 90)$$, '22023', 'price period conflict: Ц-A', 'ЦП-06: конфликт называет группу');
insert into res (k, j) select 'pvc', price_period_preview(array[tp(11), tp(13)], m(1), m(1), 90);
reset role;
select is((select j from res where k = 'again'), '{"groups": 0, "rows": 0}'::jsonb, 'ЦП-06: повтор ничего не меняет');
select is((select count(*)::int from prices where club_id = tp(1)), 4, 'ЦП-06: конфликт и повтор не добавили цен');
select is((select array_agg(x->>'conflict' order by x->>'name') from res, jsonb_array_elements(j->'groups') x where k = 'pvc'), array[m(1)::text, null], 'ЦП-06: конфликт виден в предпросмотре');
select is((select count(*)::int from audit_log where action = 'price_period_set' and entity_id = tp(1)), 1, 'ЦП-10: повтор не пишет в журнал');

-- ЦП-08: чужой клуб
create temp table before_foreign as select 'p' as t, to_jsonb(x) j from prices x union all select 's', to_jsonb(x) from subscriptions x;
create temp view foreign_same as select not exists ((select * from before_foreign except (select 'p', to_jsonb(x) from prices x union all select 's', to_jsonb(x) from subscriptions x))
  union all ((select 'p', to_jsonb(x) from prices x union all select 's', to_jsonb(x) from subscriptions x) except select * from before_foreign)) and (select count(*) from before_foreign) > 0 as ok;
create temp table foreign_try (k text, state text);
grant all on foreign_try to authenticated;
create temp table own_ids as select array_agg(id) ids from prices where club_id = tp(1) and valid_to is not null;
grant select on own_ids to authenticated;
create function pg_temp.try(k text, q text) returns void language plpgsql as $$ begin execute q; insert into foreign_try values (k, 'ok'); exception when others then insert into foreign_try values (k, sqlstate); end $$;
select as_user(tp(4));
select pg_temp.try('preview', $$select price_period_preview(array[tp(11)], m(4), m(4), 100)$$);
select pg_temp.try('set', $$select price_period_set(array[tp(11)], m(4), m(4), 100)$$);
select pg_temp.try('cancel', $$select price_period_cancel((select ids from own_ids))$$);
reset role;
select ok((select state from foreign_try where k = 'preview') = '42501' and (select ok from foreign_same), '[public.price_period_preview(uuid[],date,date,numeric)] cross-club');
select ok((select state from foreign_try where k = 'set') = '42501' and (select ok from foreign_same), '[public.price_period_set(uuid[],date,date,numeric)] cross-club');
select ok((select state from foreign_try where k = 'cancel') = '42501' and (select ok from foreign_same), '[public.price_period_cancel(uuid[])] cross-club');

-- ЦП-07: отмена будущего периода. Строка следующего месяца создана уже по цене периода.
insert into subscriptions (player_id, group_id, month, amount_due) values (tp(31), tp(11), m(2), 100);
select as_user(tp(3));
insert into res (k, j) select 'cancel', price_period_cancel((select ids from own_ids));
insert into res (k, j) select 'cancel2', price_period_cancel((select ids from own_ids));
reset role;
select is((select j from res where k = 'cancel'), '{"groups": 2, "rows": 3}'::jsonb, 'ЦП-07: отменены две цены, возвращены три строки');
select is((select j from res where k = 'cancel2'), '{"groups": 0, "rows": 0}'::jsonb, 'ЦП-07: повтор отмены ничего не меняет');
select is(array[due(31, 1), due(31, 2), due(36, 1)], array[165, 165, 150]::numeric[], 'ЦП-07: суммы вернулись к цене своей группы');
select is(array[due(32, 1), due(33, 1), due(34, 1), due(35, 1)], array[165, 165, 165, 120]::numeric[], 'ЦП-07: оплаченные, скидка и ручная не тронуты');
select is(array[tariff_for(tp(1), tp(11), m(1)), tariff_for(tp(1), tp(12), m(1))], array[165, 150]::numeric[], 'ЦП-07: прежние цены');
select is((select array_agg(id order by id) from prices where club_id = tp(1)), array[tp(20), tp(21)], 'ЦП-07: обычные цены на месте');
select is((select count(*)::int from audit_log where action = 'price_period_cancel' and entity_id = tp(1) and jsonb_array_length(after->'rows') = 3), 1, 'ЦП-10: отмена в журнале');

-- ЦП-07: обычную цену этой функцией не удалить
select as_user(tp(3));
insert into res (k, j) select 'plain', price_period_cancel(array[tp(20), tp(21)]);
reset role;
select is((select j from res where k = 'plain'), '{"groups": 0, "rows": 0}'::jsonb, 'ЦП-07: бессрочные цены не отменяются');

-- ЦП-07: идущий период: прошлый месяц остается по цене периода
insert into prices (id, club_id, group_id, kind, amount, valid_from, valid_to) values (tp(25), tp(1), tp(11), 'subscription', 100, m(-1), m(2) - 1);
insert into subscriptions (player_id, group_id, month, amount_due) values (tp(31), tp(11), m(-1), 100), (tp(31), tp(11), m(0), 100);
select as_user(tp(3));
insert into res (k, j) select 'running', price_period_cancel(array[tp(25)]);
reset role;
select is((select valid_to from prices where id = tp(25)), m(0) - 1, 'ЦП-07: идущий период закончился прошлым месяцем');
select is(array[due(31, -1), due(31, 0)], array[100, 165]::numeric[], 'ЦП-07: прошлый месяц 100, текущий 165');
select is(array[tariff_for(tp(1), tp(11), m(-1)), tariff_for(tp(1), tp(11), m(0))], array[100, 165]::numeric[], 'ЦП-07: цена прошлого месяца сохранена');

-- Два периода внахлест: отмена раннего не трогает месяц, где действует более поздний
insert into prices (id, club_id, group_id, kind, amount, valid_from, valid_to) values (tp(26), tp(1), tp(13), 'subscription', 90, m(1), m(4) - 1), (tp(27), tp(1), tp(13), 'subscription', 90, m(2), m(3) - 1);
update subscriptions set amount_due = 90 where player_id = tp(37);
insert into subscriptions (player_id, group_id, month, amount_due) values (tp(37), tp(13), m(2), 90);
select as_user(tp(3));
insert into res (k, j) select 'overlap', price_period_cancel(array[tp(26)]);
reset role;
select is(array[due(37, 1), due(37, 2)], array[165, 90]::numeric[], 'ЦП-07: месяц более позднего периода не тронут');

-- ЦП-09: сохранение берет блокировку игроков (см. concurrency_price_period.sh)
select ok((select bool_and(p.prosecdef and p.proconfig = array['search_path=""']) from pg_proc p where p.proname like 'price\_period\_%'), 'ЦП-08: все функции security definer с пустым search_path');

-- ЦП-05: долг в «Должниках» совпадает с обещанным в предпросмотре (текущий месяц)
insert into subscriptions (player_id, group_id, month, amount_due) values (tp(33), tp(11), m(0), 165);
insert into payments (player_id, amount, paid_on, for_month, method) values (tp(33), 65, m(0), m(0), 'cash');
select as_user(tp(3));
insert into res (k, j) select 'pvd', price_period_preview(array[tp(11)], m(0), m(0), 100);
select lives_ok($$select price_period_set(array[tp(11)], m(0), m(0), 100)$$, 'ЦП-02: период на текущий месяц');
insert into res (k, j) select 'debt', to_jsonb((select debt from debtors(m(0)) where player_id = tp(33)));
reset role;
select is((select j::text::numeric from res where k = 'debt'), 35::numeric, 'ЦП-05: долг в «Должниках» 35');
select is((select (x->>'debt_after')::numeric from res, jsonb_array_elements(j->'payers') x where k = 'pvd' and x->>'name' = 'Оплатил часть'), 35::numeric, 'ЦП-05: предпросмотр обещал 35');

-- новые строки месяца создаются уже по цене периода
select as_user(tp(3));
select create_subscription_month(m(0));
reset role;
select is(due(32, 0), 100::numeric, 'ЦП-02: абонемент, созданный позже, получает цену периода');

select * from finish();
rollback;
