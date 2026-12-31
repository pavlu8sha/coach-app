-- pgTAP: «Спасибо за оплату абонемента» (#1120, 0437). Условия: docs/acceptance/subscription-thanks-1120.md. Фикстуры вымышленные.
\set migration `cat db/migrations/0437_subscription_thanks.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`
\set rollback `cat db/ops/rollback-0437-subscription-thanks.sql | sed -e '/^begin;$/d' -e '/^commit;$/d'`
begin;
create extension if not exists pgtap;
select plan(46);
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create function u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into clubs (id, name) values (u(1), 'Клуб С'), (u(2), 'Другой клуб С');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (u(21), 943701, 'Админ С', true, u(1)), (u(22), 943702, 'Админ другого клуба С', true, u(2)), (u(23), 943703, 'Мама', false, u(1)),
  (u(24), 943704, 'Папа', false, u(1)), (u(25), 943705, 'Без уведомлений', false, u(1)), (u(26), 943706, 'Отозвал согласие', false, u(1));
update users set notifications_enabled = false where id = u(25);
insert into groups (id, club_id, name, has_subscription) values (u(11), u(1), 'U9С', true), (u(12), u(1), 'Разовые С', false);
insert into prices (club_id, group_id, kind, amount, valid_from) values (u(1), u(11), 'subscription', 165, '2026-01-01'), (u(1), u(12), 'subscription', 100, '2026-01-01');
insert into players (id, club_id, group_id, full_name, status) values (u(31), u(1), u(11), 'Аня С', 'active'), (u(32), u(1), u(12), 'Боря С', 'active'), (u(33), u(1), u(11), 'Вера С', 'active');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (u(31), u(23), 'test', now(), null), (u(31), u(24), 'test', now(), null), (u(31), u(25), 'test', now(), null), (u(31), u(26), 'test', now(), now()),
  (u(32), u(23), 'test', now(), null), (u(33), u(24), 'test', now(), null);

create function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
grant execute on function as_user(uuid), u(int) to authenticated;
-- оплата администратором через payment_add; отложенный триггер срабатывает на set constraints
create function pg_temp.pay(p uuid, amt numeric, m date) returns uuid language plpgsql as $$
declare i uuid;
begin
  perform as_user(u(21));
  i := (payment_add(gen_random_uuid(), p, amt, date '2026-12-20', 'Наличные', m) ->> 'id')::uuid;
  set constraints all immediate; set constraints all deferred;
  reset role;
  return i;
end $$;
create function pg_temp.undo(i uuid) returns void language plpgsql as $$
begin
  perform as_user(u(21));
  insert into payments (player_id, amount, paid_on, cancels, for_month) select player_id, -amount, date '2026-12-20', id, pay_month from payments where id = i;
  set constraints all immediate; set constraints all deferred;
  reset role;
end $$;
create function pg_temp.cnt(st text default null) returns int language sql as $$ select count(*)::int from notifications where kind = 'subscription_thanks' and (st is null or state = st) $$;

-- С1, С10. По умолчанию выключено, права
select lives_ok($$select pg_temp.pay(u(31), 165, '2026-09-01')$$, 'С1: оплата при выключенной настройке сохраняется');
select is(pg_temp.cnt(), 0, 'С1: по умолчанию выключено, сообщений нет');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r
  where n.nspname = 'public' and p.proname like 'subscription\_thanks%' and has_function_privilege(r, p.oid, 'execute')), 0, 'С10: функции закрыты');
select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) p
  where has_table_privilege(r, 'public.subscription_thanks', p)), 0, 'С10: таблица закрыта');
select as_user(u(23));
select throws_ok($$select club_setting_write(u(1), 'payments.thanks', '', 'on')$$, '42501', null, 'С1: родитель не включает');
select as_user(u(22));
select throws_ok($$select club_setting_write(u(1), 'payments.thanks', '', 'on')$$, '42501', null, 'С1: администратор другого клуба не включает');
select as_user(u(21));
select lives_ok($$select club_setting_write(u(1), 'payments.thanks', '', 'on')$$, 'С1: администратор включает в своем клубе');
reset role;
select ok(club_setting_history_key('equipment.notify_parent') and club_setting_history_key('cash.notify') and not club_setting_history_key('consent.mode'), 'С1: прежние ключи на месте, служебные закрыты');
select is(pg_temp.cnt(), 0, 'С5: включение не отправляет историю');

-- С2, С3. Частичная, затем полная оплата
select pg_temp.pay(u(31), 100, '2026-10-01');
select is(pg_temp.cnt(), 0, 'С2: частичная оплата без сообщения');
select pg_temp.pay(u(31), 65, '2026-10-01');
select is(pg_temp.cnt('pending'), 2, 'С3: по одному сообщению двум родителям; выключенные уведомления и отозванное согласие не получают');
select is((select array_agg(distinct user_id order by user_id) from notifications where kind = 'subscription_thanks'), array[u(23), u(24)], 'С3: получатели');
select is((select distinct text from notifications where kind = 'subscription_thanks'), 'Спасибо! Абонемент за октябрь 2026 оплачен полностью: Аня С.', 'С9: текст');
select is((select distinct player_ids from notifications where kind = 'subscription_thanks'), array[u(31)], 'С6: ребенок указан для проверки согласия при отправке');
select pg_temp.pay(u(31), 20, '2026-10-01');
select is(pg_temp.cnt(), 2, 'С2: платеж сверх полной оплаты без сообщения');

-- С4. Отмена до отправки
create temp table p11 as select pg_temp.pay(u(31), 165, '2026-11-01') as id;
select is(pg_temp.cnt('pending'), 4, 'С2: ноябрь одним платежом');
select pg_temp.undo((select id from p11));
select is((select count(*)::int from notifications where kind = 'subscription_thanks' and last_error = 'payment_cancelled' and state = 'skipped'), 2, 'С4: отмена до отправки снимает сообщения');
select is((select count(*)::int from notifications where kind = 'subscription_thanks' and state = 'pending' and text like '%октябрь%'), 2, 'С4: сообщения другого месяца не тронуты');
create temp table p11b as select pg_temp.pay(u(31), 165, '2026-11-01') as id;
select is((select count(*)::int from notifications where kind = 'subscription_thanks' and state = 'pending' and text like '%ноябрь%'), 2, 'С4: новая полная оплата благодарит один раз');
-- С3. Уже отправлено: отмена и повторная оплата второго сообщения не дают
update notifications set state = 'sent', sent_at = now(), claimed_at = now() where kind = 'subscription_thanks' and state = 'pending' and text like '%ноябрь%';
select pg_temp.undo((select id from p11b));
select pg_temp.pay(u(31), 165, '2026-11-01');
select is((select count(*)::int from notifications where kind = 'subscription_thanks' and state in ('pending', 'sent') and text like '%ноябрь%'), 2, 'С3: после отправки второго «Спасибо» нет');

-- С8. Без абонемента, по занятиям, без цены
select pg_temp.pay(u(32), 100, '2026-10-01');
select is((select count(*)::int from notifications where kind = 'subscription_thanks' and player_ids = array[u(32)]), 0, 'С8: группа без абонемента');
select pg_temp.pay(u(33), 165, '2025-12-01');
select is((select count(*)::int from notifications where kind = 'subscription_thanks' and player_ids = array[u(33)]), 0, 'С8: на месяц нет цены');
-- С2. Импорт
insert into payments (player_id, amount, paid_on, for_month, method, legacy_ref) values (u(33), 165, '2026-10-05', '2026-10-01', 'Наличные', 'import-1');
set constraints all immediate; set constraints all deferred;
select is((select count(*)::int from notifications where kind = 'subscription_thanks' and player_ids = array[u(33)]), 0, 'С2: импорт без сообщения');

-- С6. Согласие отозвано после постановки: отправитель сообщение не получает
select pg_temp.pay(u(33), 165, '2026-11-01');
update player_guardians set consent_revoked_at = now() where player_id = u(33);
select is((select count(*)::int from claim_notifications(50) c where c.text like '%Вера С%'), 0, 'С6: проверка согласия при отправке');
update player_guardians set consent_revoked_at = null where player_id = u(33);
update notifications set claimed_at = null where kind = 'subscription_thanks' and state = 'pending';

-- С5. Выключение и повторное включение
select cmp_ok(pg_temp.cnt('pending'), '>', 0, 'С5: есть неотправленные');
insert into notifications (user_id, kind, text) values (u(23), 'schedule_change', 'другое сообщение');
select as_user(u(21));
select club_setting_write(u(1), 'payments.thanks', '', 'off');
reset role;
select is(pg_temp.cnt('pending'), 0, 'С5: выключение снимает неотправленные');
select is((select state from notifications where kind = 'schedule_change' and user_id = u(23)), 'pending', 'С5: другие сообщения не тронуты');
select pg_temp.pay(u(33), 165, '2026-12-01');
select as_user(u(21));
select club_setting_write(u(1), 'payments.thanks', '', 'on');
reset role;
select is(pg_temp.cnt('pending'), 0, 'С5: включение не возвращает и не отправляет задним числом');

-- С7. Ошибка сообщения не отменяет оплату
alter table notifications add constraint no_thanks check (kind <> 'subscription_thanks') not valid;
select lives_ok($$select pg_temp.pay(u(33), 165, '2027-01-01')$$, 'С7: оплата проходит при ошибке очереди');
select is((select sum(amount) from payments where player_id = u(33) and pay_month = '2027-01-01'), 165::numeric, 'С7: платеж сохранен');
alter table notifications drop constraint no_thanks;

-- Контракты БД (docs/DB_CONTRACTS.md): таблицы, на которые добавлены триггеры
select as_user(u(22));
select is((select count(*)::int from payments where player_id in (u(31), u(33))), 0, '[public.payments] rls');
select throws_ok($$insert into club_settings (club_id, key, value, scope) values (u(1), 'payments.thanks', 'on', '')$$, '42501', null, '[public.club_settings] rls');
select throws_ok($$select count(*) from public.subscription_thanks$$, '42501', null, '[public.subscription_thanks] rls');
reset role;
select throws_ok($$insert into payments (player_id, amount, paid_on) values (u(999), 1, '2026-12-20')$$, '23503', null, '[public.payments] constraint');
select throws_ok($$insert into club_settings (club_id, key, value, scope) values (u(999), 'payments.thanks', 'on', '')$$, '23503', null, '[public.club_settings] constraint');
select throws_ok($$insert into public.subscription_thanks (player_id, month, body) values (u(31), '2026-10-15', 'x')$$, '23514', null, '[public.subscription_thanks] constraint');

-- Прежний вариант 0437 держал объекты в owner_private: повторное применение переносит их и сохраняет отметки
alter table public.subscription_thanks set schema owner_private;
create function owner_private.subscription_thanks_off() returns trigger language plpgsql as $$ begin return null; end $$;
drop trigger subscription_thanks_off_set on club_settings;
create trigger subscription_thanks_off_set after insert on club_settings for each row execute function owner_private.subscription_thanks_off();
create temp table thanks_was as select count(*) as n from owner_private.subscription_thanks;

-- Повтор и откат
select lives_ok(:'migration', 'повторное применение проходит');
select ok((select count(*) from public.subscription_thanks) = (select n from thanks_was) and (select n from thanks_was) > 0
  and to_regclass('owner_private.subscription_thanks') is null and to_regprocedure('owner_private.subscription_thanks_off()') is null,
  'повтор перенес отметки прежнего варианта из owner_private');
select ok(not exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid join pg_class c on c.oid = t.tgrelid
  where not t.tgisinternal and c.relnamespace = 'public'::regnamespace and p.pronamespace = 'owner_private'::regnamespace
    and t.tgname not in ('extra_keep_active_waiver', 'own_visit_keep_active_waiver')),
  'триггеры public не вызывают функции owner_private, кроме двух из 0351, которые копия знает (иначе резервная копия не восстановится)');
-- перенос пересоздал триггеры: каждый из трех по-прежнему делает свое
create temp table thanks_before as select pg_temp.cnt('pending') as n;
select pg_temp.pay(u(33), 165, '2027-03-01');
select is(pg_temp.cnt('pending'), (select n + 1 from thanks_before)::int, '[public.payments] preserve-subscription_thanks_ins');
update club_settings set value = 'off' where club_id = u(1) and key = 'payments.thanks';
select is(pg_temp.cnt('pending'), 0, '[public.club_settings] preserve-subscription_thanks_off_set');
update club_settings set value = 'on' where club_id = u(1) and key = 'payments.thanks';
select pg_temp.pay(u(33), 165, '2027-04-01');
delete from club_settings where club_id = u(1) and key = 'payments.thanks' and (select pg_temp.cnt('pending')) = 1;
select is(pg_temp.cnt('pending'), 0, '[public.club_settings] preserve-subscription_thanks_off_del');
insert into club_settings (club_id, key, value, scope) values (u(1), 'payments.thanks', 'on', '');
select lives_ok(:'rollback', 'откат проходит');
select ok(not club_setting_history_key('payments.thanks') and club_setting_history_key('equipment.notify_parent'), 'откат убрал только новый ключ');
select lives_ok($$select pg_temp.pay(u(33), 165, '2027-02-01')$$, 'после отката оплата работает');
select lives_ok(:'migration', 'применение после отката');

select * from finish();
rollback;
