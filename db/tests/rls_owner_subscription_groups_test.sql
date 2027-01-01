-- 0444 (#1356): абонементы месяца по группам у владельца. Условия Г1-Г8: docs/acceptance/owner-subscription-groups-1356.md. Все данные вымышлены, в конце откат.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('1356/' || k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(k), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.g(k text) returns jsonb language sql stable as $$
  select x - 'rows' - 'branch' from jsonb_array_elements(public.owner_income_subscription_groups('2026-11-01')->'groups') x where x->>'group_id' is not distinct from pg_temp.id(k)::text $$;
create function pg_temp.p(k text) returns jsonb language sql stable as $$
  select r from jsonb_array_elements(public.owner_income_subscription_groups('2026-11-01')->'groups') x, jsonb_array_elements(x->'rows') r where r->>'player_name' = k $$;

set local session_replication_role = replica;
insert into clubs (id, name) values (pg_temp.id('club'), 'Клуб А'), (pg_temp.id('other'), 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) select pg_temp.id(k), 91356000 + n, k, adm, pg_temp.id(cl) from (values
  (1, 'owner', false, 'club'), (2, 'owner2', false, 'other'), (3, 'former', false, 'club'), (4, 'admin', true, 'club'), (5, 'coach', false, 'club'), (6, 'mom', false, 'club')) v(n, k, adm, cl);
insert into owner_private.grants (id, user_id, role, club_id, note) values
  (pg_temp.id('gr1'), pg_temp.id('owner'), 'owner', pg_temp.id('club'), 'тест'), (pg_temp.id('gr2'), pg_temp.id('owner2'), 'owner', pg_temp.id('other'), 'тест'),
  (pg_temp.id('gr3'), pg_temp.id('former'), 'owner', pg_temp.id('club'), 'тест');
update owner_private.grants set revoked_at = now(), revoked_by = 'тест' where id = pg_temp.id('gr3');
insert into groups (id, club_id, name) values (pg_temp.id('A'), pg_temp.id('club'), 'Группа А'), (pg_temp.id('B'), pg_temp.id('club'), 'Группа Б'), (pg_temp.id('X'), pg_temp.id('other'), 'Чужая');
-- П2 позже перешел в Б, но ноябрьский абонемент записан на А; П6 с пустой группой в абонементе
insert into players (id, club_id, full_name, status, group_id) select pg_temp.id(k), pg_temp.id(cl), k, 'active', pg_temp.id(g) from (values
  ('П1', 'club', 'A'), ('П2', 'club', 'B'), ('П3', 'club', 'B'), ('П4', 'club', 'B'), ('П5', 'club', 'A'), ('П6', 'club', 'A'), ('П7', 'club', 'A'), ('ПХ', 'other', 'X')) v(k, cl, g);
insert into subscriptions (id, player_id, group_id, month, amount_due, closed_kind, written_off) select pg_temp.id('s' || k || m), pg_temp.id(k), pg_temp.id(g), m::date, due, ck, wo from (values
  ('П1', 'A', '2026-11-01', 150, null, false), ('П2', 'A', '2026-11-01', 150, null, false), ('П2', 'B', '2026-12-01', 200, null, false), ('П3', 'B', '2026-11-01', 200, null, false),
  ('П4', 'B', '2026-11-01', 200, 'discount', false), ('П5', 'A', '2026-11-01', 150, null, true), ('П6', null, '2026-11-01', 100, null, false), ('П7', 'A', '2026-11-01', 0, null, false),
  ('ПХ', 'X', '2026-11-01', 999, null, false)) v(k, g, m, due, ck, wo);
insert into payments (id, player_id, amount, paid_on, for_month, method) select pg_temp.id(i), pg_temp.id(k), a, d::date, fm::date, mt from (values
  ('p1', 'П1', 170, '2026-10-25', '2026-11-01', 'Перевод'), ('p2', 'П1', 150, '2026-11-24', '2026-12-01', 'Перевод'), ('p3', 'П2', 100, '2026-11-05', null, 'Наличные'),
  ('p4', 'П4', 50, '2026-11-05', null, 'Наличные'), ('p5', 'ПХ', 999, '2026-11-05', null, 'Перевод'), ('p6', 'П7', 30, '2026-11-05', null, 'Наличные')) v(i, k, a, d, fm, mt);
insert into payments (id, player_id, amount, paid_on, for_month, method, cancels) values (pg_temp.id('p7'), pg_temp.id('П2'), -20, '2026-12-08', '2026-11-01', 'Наличные', pg_temp.id('p3'));
set local session_replication_role = origin;

select pg_temp.actor('owner');
select is(pg_temp.g('A') - 'group_id', '{"group_name": "Группа А", "count": 2, "due_sum": 300.00, "paid_sum": 250.00, "left_sum": 70.00, "over_sum": 20.00, "closed_count": 1}'::jsonb, '[public.owner_income_subscription_groups(date)] direct');
select is(pg_temp.g('B') - 'group_id', '{"group_name": "Группа Б", "count": 1, "due_sum": 200.00, "paid_sum": 0, "left_sum": 200.00, "over_sum": 0, "closed_count": 1}'::jsonb, 'Г1, Г6. группа Б: закрытый скидкой в суммы не входит');
select is((select x - 'rows' - 'branch' from jsonb_array_elements(owner_income_subscription_groups('2026-11-01')->'groups') x where x->>'group_id' is null),
  '{"group_id": null, "group_name": null, "count": 1, "due_sum": 100.00, "paid_sum": 0, "left_sum": 100.00, "over_sum": 0, "closed_count": 0}'::jsonb, 'Г2. без записанной группы отдельная строка, текущая группа не подставлена');
select is((select count(*)::int from jsonb_array_elements(owner_income_subscription_groups('2026-12-01')->'groups') x where x->>'group_name' = 'Группа Б'), 1, 'Г2. в декабре тот же игрок уже в новой группе');
select is((select jsonb_build_array(a->'count', a->'due_sum', a->'paid_sum', a->'closed_count') from owner_income_subscription_groups('2026-11-01') a),
  (select jsonb_build_array(b->'count', b->'due_sum', b->'paid_sum', b->'closed_count') from owner_income_subscriptions('2026-11-01') b), 'Г4. итог по группам равен карточке месяца');
select is((select (a->>'due_sum')::numeric - (a->>'paid_sum')::numeric from owner_income_subscription_groups('2026-11-01') a),
  (select (a->>'left_sum')::numeric - (a->>'over_sum')::numeric from owner_income_subscription_groups('2026-11-01') a), 'Г5. начислено минус получено равно остатку минус переплата');
select is((select jsonb_agg(o->'amount') from jsonb_array_elements(pg_temp.p('П1')->'ops') o), '[170.00]'::jsonb, 'Г3. платеж октября за ноябрь учтен, платеж ноября за декабрь нет');
select is((select jsonb_agg(jsonb_build_array(o->'paid_on', o->'amount', o->'method')) from jsonb_array_elements(pg_temp.p('П2')->'ops') o),
  '[["2026-11-05", 100.00, "Наличные"], ["2026-12-08", -20.00, "Наличные"]]'::jsonb, 'Г7. платежи и отмена видны по датам');
select is(pg_temp.p('П3')->'ops', '[]'::jsonb, 'Г7. без платежей список пустой');
select is(pg_temp.p('ПХ'), null, 'чужого клуба нет');
select is(owner_income_subscription_groups('2025-01-01'), '{"month": "2025-01-01", "count": 0, "due_sum": 0, "paid_sum": 0, "left_sum": 0, "over_sum": 0, "closed_count": 0, "groups": []}'::jsonb, 'месяц без абонементов: нули и пустой список');
select throws_ok(format('select owner_income_subscription_groups(%L)', d), '22023', 'bad period', 'неверный месяц: ' || coalesce(d, 'пусто')) from unnest(array['2026-11-02', '2019-12-01', '2099-01-01', null]) d;
select pg_temp.actor('owner2');
select is((select jsonb_agg(x->'group_name') from jsonb_array_elements(owner_income_subscription_groups('2026-11-01')->'groups') x), '["Чужая"]'::jsonb, '[public.owner_income_subscription_groups(date)] cross-club');
create function pg_temp.try_(k text) returns text language plpgsql as $$ begin
  perform pg_temp.actor(k); perform public.owner_income_subscription_groups('2026-11-01'); return 'открыто'; exception when others then return sqlstate; end $$;
reset role;
select is(pg_temp.try_(k), '42501', 'Г8. отказ: ' || k) from unnest(array['former', 'admin', 'coach', 'mom', 'nobody']) k;
reset role;
select ok(not has_function_privilege('anon', 'public.owner_income_subscription_groups(date)', 'execute') and not has_function_privilege('service_role', 'public.owner_income_subscription_groups(date)', 'execute'), 'без входа функция закрыта');
select * from finish();
rollback;
