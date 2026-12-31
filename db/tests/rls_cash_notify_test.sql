-- pgTAP: #719, уведомления о передаче наличных (0395). Условия: docs/acceptance/cash-handover-719-notify-2026-12-22.md (У1-У9).
begin;
create extension if not exists pgtap;
select plan(26);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant all on tables to anon, authenticated, service_role;
alter default privileges in schema owner_private grant execute on functions to anon, authenticated, service_role;
\i db/migrations/0395_cash_handover_notify.sql

create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('c719n:' || k)::uuid $$;

set local session_replication_role = replica;
insert into clubs (id, name) values (pg_temp.id('clubA'), 'Клуб А'), (pg_temp.id('clubB'), 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.id('a1'), 975901, 'Админ Один', true, pg_temp.id('clubA')),
  (pg_temp.id('owner'), 975906, 'Дима', false, pg_temp.id('clubA')),
  (pg_temp.id('ownerB'), 975907, 'Владелец Б', false, pg_temp.id('clubB')),
  (pg_temp.id('coach'), 975904, 'Тренер', false, pg_temp.id('clubA'));
insert into owner_private.grants (id, user_id, role, club_id, note) values
  (pg_temp.id('g1'), pg_temp.id('owner'), 'owner', pg_temp.id('clubA'), 'тест'),
  (pg_temp.id('g2'), pg_temp.id('ownerB'), 'owner', pg_temp.id('clubB'), 'тест');
insert into owner_private.cash_receivers (club_id, user_id) values (pg_temp.id('clubA'), pg_temp.id('owner')), (pg_temp.id('clubB'), pg_temp.id('ownerB'));
insert into players (id, club_id, full_name, status) values (pg_temp.id('p1'), pg_temp.id('clubA'), 'Игрок 1', 'active');
insert into payments (id, player_id, amount, paid_on, method, recorded_by, cancels) values
  (pg_temp.id('pay1'), pg_temp.id('p1'), 100, '2026-11-05', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('pay2'), pg_temp.id('p1'), 50, '2026-11-06', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('pay3'), pg_temp.id('p1'), 30, '2026-11-07', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('pay4'), pg_temp.id('p1'), 20, '2026-11-08', 'Наличные', pg_temp.id('a1'), null),
  (pg_temp.id('pay5'), pg_temp.id('p1'), 10, '2026-11-09', 'Наличные', pg_temp.id('a1'), null);
set local session_replication_role = origin;

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid) to authenticated, anon, service_role;
create function pg_temp.cnt(u text, k text default null) returns int language sql as $$
  select count(*)::int from public.notifications n where n.user_id = pg_temp.id(u) and (k is null or n.kind = k) $$;

-- У9: права
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r
            where n.nspname = 'owner_private' and p.proname like 'cash\_notify\_%' and has_function_privilege(r, p.oid, 'execute')), 0, 'У9: функции уведомлений закрыты для всех клиентских ролей');
select is((select count(*)::int from pg_trigger where tgname in ('cash_handover_notify_ins', 'cash_handover_notify_upd') and tgconstraint <> 0 and tgdeferrable and tginitdeferred), 2, 'У4: два отложенных триггера');
select ok((select position('exception when others' in lower(prosrc)) > 0 from pg_proc where proname = 'cash_notify_event'), 'У7: ошибка очереди гасится в триггере');

-- У6: выключено по умолчанию
select as_user(pg_temp.id('a1'));
create temp table h1 on commit drop as select public.cash_handover_create(
  jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay1'), 'amount', 100), jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay2'), 'amount', 50)), 'первая', pg_temp.id('k1')) j;
grant select on h1 to authenticated;
reset role;
set constraints all immediate;
select is(pg_temp.cnt('owner'), 0, 'У6: выключатель не задан: сообщений нет');

-- У1: включено: получателю приходит сообщение о новой передаче
-- У10: включает переключатель приложения (club_setting_write); тренер и чужой клуб отклонены
select as_user(pg_temp.id('coach'));
select throws_ok(format($$select public.club_setting_write(%L, 'cash.notify', '', 'on')$$, pg_temp.id('clubA')), '42501', null, 'У10: тренер не включает уведомления');
select as_user(pg_temp.id('a1'));
select throws_ok(format($$select public.club_setting_write(%L, 'cash.notify', '', 'on')$$, pg_temp.id('clubB')), '42501', null, 'У10: чужой клуб отклонён');
select lives_ok(format($$select public.club_setting_write(%L, 'cash.notify', '', 'on')$$, pg_temp.id('clubA')), 'У10: администратор включает уведомления своего клуба');
reset role;
select is((select value from public.club_settings where club_id = pg_temp.id('clubA') and key = 'cash.notify' and scope = ''), 'on', 'У10: значение on сохранено');
insert into club_settings (club_id, key, value, scope) values (pg_temp.id('clubB'), 'cash.notify', 'on', '');
set constraints all deferred;
select as_user(pg_temp.id('a1'));
create temp table h2 on commit drop as select public.cash_handover_create(
  jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay3'), 'amount', 30), jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay4'), 'amount', 20)), null, pg_temp.id('k2')) j;
grant select on h2 to authenticated;
reset role;
select is(pg_temp.cnt('owner', 'cash_handover_new'), 0, 'У4: до фиксации сообщения ещё нет (триггер отложен)');
set constraints all immediate;
select is(pg_temp.cnt('owner', 'cash_handover_new'), 1, 'У1: получатель получил сообщение о новой передаче');
select ok((select text from public.notifications where user_id = pg_temp.id('owner') and kind = 'cash_handover_new') like '%Админ Один%50 ₾ (платежей: 2)%', 'У1: в тексте отправитель, сумма и число платежей');
select ok((select text from public.notifications where user_id = pg_temp.id('owner') and kind = 'cash_handover_new') not like '%Игрок 1%', 'У8: в тексте нет имён игроков');
select is(pg_temp.cnt('a1'), 0, 'У1: отправитель сообщения о новой передаче не получает');
select is(pg_temp.cnt('ownerB'), 0, 'У6: получатель другого клуба ничего не получает');

-- У5: повтор того же ключа второго сообщения не даёт
set constraints all deferred;
select as_user(pg_temp.id('a1'));
select public.cash_handover_create(
  jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay3'), 'amount', 30), jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay4'), 'amount', 20)), null, pg_temp.id('k2'));
reset role;
set constraints all immediate;
select is(pg_temp.cnt('owner', 'cash_handover_new'), 1, 'У5: повтор с тем же ключом сообщения не добавил');

-- У2: подтверждение с меньшей суммой: отправитель видит «из»
set constraints all deferred;
select as_user(pg_temp.id('owner'));
select public.cash_handover_decide((select (j ->> 'id')::uuid from h2), true,
  (select jsonb_agg(jsonb_build_object('item_id', i ->> 'id', 'amount', case when (i ->> 'source_id')::uuid = pg_temp.id('pay3') then 30 else 10 end)) from h2, jsonb_array_elements(h2.j -> 'items') i), null, pg_temp.id('d1'));
reset role;
select is(pg_temp.cnt('a1', 'cash_handover_decided'), 0, 'У4: до фиксации решения сообщения нет');
set constraints all immediate;
select is(pg_temp.cnt('a1', 'cash_handover_decided'), 1, 'У2: отправитель получил сообщение о подтверждении');
select ok((select text from public.notifications where user_id = pg_temp.id('a1') and kind = 'cash_handover_decided') like '%подтверждено%Дима%40 ₾ из 50 ₾%', 'У2: в тексте получатель и «40 ₾ из 50 ₾»');

-- У3: отклонение с комментарием
set constraints all deferred;
select as_user(pg_temp.id('owner'));
select public.cash_handover_decide((select (j ->> 'id')::uuid from h1), false, null, 'не получил', pg_temp.id('d2'));
reset role;
set constraints all immediate;
select is(pg_temp.cnt('a1', 'cash_handover_decided'), 2, 'У3: отправитель получил сообщение об отклонении');
select ok((select text from public.notifications where user_id = pg_temp.id('a1') and text like '%отклонена%') like '%150 ₾%Комментарий: не получил%', 'У3: в тексте сумма и комментарий');

-- У5: отмена отправителем сообщений не создаёт
set constraints all deferred;
select as_user(pg_temp.id('a1'));
create temp table h3 on commit drop as select public.cash_handover_create(
  jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay5'), 'amount', 10)), null, pg_temp.id('k3')) j;
grant select on h3 to authenticated;
reset role;
set constraints all immediate;
select is(pg_temp.cnt('owner', 'cash_handover_new'), 2, 'У1: третья передача дала второе сообщение получателю');
set constraints all deferred;
select as_user(pg_temp.id('a1'));
select public.cash_handover_cancel((select (j ->> 'id')::uuid from h3), pg_temp.id('c1'));
reset role;
set constraints all immediate;
select is((select count(*)::int from public.notifications), 4, 'У5: отмена отправителем сообщений не создала');

-- У4: откат операции не оставляет сообщений
set constraints all deferred;
savepoint sp;
select as_user(pg_temp.id('a1'));
select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay5'), 'amount', 5)), null, pg_temp.id('k4'));
rollback to savepoint sp;
reset role;
set constraints all immediate;
select is((select count(*)::int from public.notifications), 4, 'У4: откатившаяся передача сообщений не оставила');

-- У6: получатель отключил уведомления
update users set notifications_enabled = false where id = pg_temp.id('owner');
set constraints all deferred;
select as_user(pg_temp.id('a1'));
select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay5'), 'amount', 6)), null, pg_temp.id('k5'));
reset role;
set constraints all immediate;
select is(pg_temp.cnt('owner', 'cash_handover_new'), 2, 'У6: при отключённых уведомлениях получателя сообщения нет');
-- У6: выключатель off
update users set notifications_enabled = true where id = pg_temp.id('owner');
update club_settings set value = 'off' where key = 'cash.notify';
set constraints all deferred;
select as_user(pg_temp.id('a1'));
select public.cash_handover_create(jsonb_build_array(jsonb_build_object('type', 'payments', 'id', pg_temp.id('pay5'), 'amount', 4)), null, pg_temp.id('k6'));
reset role;
set constraints all immediate;
select is((select count(*)::int from public.notifications), 4, 'У6: выключатель off: сообщений нет');

-- У9: клиент не читает очередь
select as_user(pg_temp.id('a1'));
select throws_ok($$select count(*) from public.notifications$$, '42501', null, 'У9: очередь клиенту закрыта');
reset role;
select * from finish();
rollback;
