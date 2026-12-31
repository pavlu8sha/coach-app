-- 0484 (#1228): закрытие ключа возврата. Условия К1–К9: docs/acceptance/club-event-refund-key-0484.md. Данные вымышленные, все откатывается.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.id(k text) returns uuid language sql immutable as $$ select md5('0484/' || k)::uuid $$;
create function pg_temp.actor(k text) returns void language plpgsql as $$ begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(k), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.today() returns date language sql stable as $$ select public.tbilisi_day((select public.club_tz()), now()) $$;
create function pg_temp.refund(src text, a numeric, k text, m text default 'Перевод') returns uuid language sql as $$
  select public.club_event_record_refund(pg_temp.id('event'), pg_temp.id('kid'), (select id from public.service_payments where request_id = pg_temp.id(src)), a, m, pg_temp.today(), 'Болезнь', pg_temp.id(k), m = 'Наличные') $$;
create function pg_temp.fin(k text, p text default 'kid', e text default 'event') returns jsonb language sql as $$
  select public.club_event_refund_finalize(pg_temp.id(e), pg_temp.id(p), pg_temp.id(k)) $$;
create function pg_temp.row_id(k text) returns uuid language sql stable as $$ select id from public.service_payments where request_id = pg_temp.id(k) $$;
create function pg_temp.sources() returns jsonb language sql stable as $$ select public.club_event_refund_sources(pg_temp.id('event'), pg_temp.id('kid')) $$;

insert into clubs (id, name) values (pg_temp.id('club'), 'Клуб А'), (pg_temp.id('other'), 'Клуб Б');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  (pg_temp.id('staff'), 99048401, 'Анна', true, pg_temp.id('club')), (pg_temp.id('staff2'), 99048402, 'Борис', true, pg_temp.id('club')),
  (pg_temp.id('parent'), 99048403, 'Родитель', false, pg_temp.id('club')), (pg_temp.id('foreign'), 99048404, 'Чужой админ', true, pg_temp.id('other')),
  (pg_temp.id('owner'), 99048405, 'Владелец', false, pg_temp.id('club')), (pg_temp.id('local'), 99048406, 'Локальный админ', false, pg_temp.id('club')),
  (pg_temp.id('coach'), 99048407, 'Тренер', false, pg_temp.id('club'));
insert into location_admins (user_id, location) values (pg_temp.id('local'), 'Isani');
insert into groups (id, club_id, name) values (pg_temp.id('group'), pg_temp.id('club'), 'U9');
insert into coach_groups (user_id, group_id) values (pg_temp.id('coach'), pg_temp.id('group'));
insert into owner_private.grants (user_id, role, club_id, note) values (pg_temp.id('owner'), 'owner', pg_temp.id('club'), 'тест');
insert into players (id, club_id, full_name, status, group_id) values (pg_temp.id('kid'), pg_temp.id('club'), 'Игрок 1', 'active', pg_temp.id('group')), (pg_temp.id('kid2'), pg_temp.id('club'), 'Игрок 2', 'active', pg_temp.id('group'));
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.id('kid'), pg_temp.id('parent'), 'v', now());
insert into club_events (id, club_id, name, starts_on, base_price, status) values (pg_temp.id('event'), pg_temp.id('club'), 'Поход', current_date, 130, 'active'),
  (pg_temp.id('event2'), pg_temp.id('club'), 'Кино', current_date, 10, 'active'), (pg_temp.id('eventB'), pg_temp.id('other'), 'Поход Б', current_date, 10, 'active');
insert into club_event_participants (id, event_id, player_id) values (pg_temp.id('reg'), pg_temp.id('event'), pg_temp.id('kid')), (pg_temp.id('reg2'), pg_temp.id('event'), pg_temp.id('kid2'));

select pg_temp.actor('staff');
select club_event_pay(pg_temp.id('event'), pg_temp.id('kid'), 100, 'Перевод', pg_temp.today(), pg_temp.id('bank')), club_event_pay(pg_temp.id('event'), pg_temp.id('kid'), 30, 'Наличные', pg_temp.today(), pg_temp.id('cash'));

-- К2, К3: ничего не записано
select set_config('t.src', pg_temp.sources()::text, true), set_config('t.dues', (select coalesce(jsonb_agg(to_jsonb(d)), '[]')::text from club_dues() d), true);
create temp table club_events (junk int); create temp table service_payments (junk int); create temp table users (junk int); create temp table audit_log (junk int); create temp table club_event_refund_cancellations (junk int);
select set_config('t.first', public.club_event_refund_finalize(pg_temp.id('event'), pg_temp.id('kid'), pg_temp.id('lost'))::text, true);
drop table pg_temp.club_events, pg_temp.service_payments, pg_temp.users, pg_temp.audit_log, pg_temp.club_event_refund_cancellations;
select is(current_setting('t.first')::jsonb - 'cancelled_at', '{"state":"cancelled","refund_id":null}'::jsonb, '[public.club_event_refund_finalize(uuid,uuid,uuid)] direct');
select ok((current_setting('t.first')::jsonb ->> 'cancelled_at')::timestamptz is not null, 'К2: время закрытия есть');
select is(pg_temp.fin('lost'), current_setting('t.first')::jsonb, 'К3: повтор дает тот же ответ');
select throws_ok($$ select pg_temp.refund('bank', 40, 'lost') $$, '55000', 'refund request cancelled', 'К2: запоздавший возврат отклонен');
select throws_ok($$ select pg_temp.refund('cash', 10, 'lost', 'Наличные') $$, '55000', 'refund request cancelled', 'К2: и наличными');
select throws_ok($$ select pg_temp.refund('bank', 0, 'lost') $$, '55000', 'refund request cancelled', 'К2: при любых данных');
select is(pg_temp.sources(), current_setting('t.src')::jsonb, 'К2: остаток и долг прежние');
select is((select coalesce(jsonb_agg(to_jsonb(d)), '[]') from club_dues() d), current_setting('t.dues')::jsonb, 'К2: долги клуба прежние');
select ok(pg_temp.refund('bank', 40, 'r1') is not null, '[public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)] direct');
select is(pg_temp.refund('bank', 40, 'r1'), pg_temp.row_id('r1'), '[public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)] legacy');

-- К1: возврат записан
select is(pg_temp.fin('r1'), jsonb_build_object('state', 'recorded', 'refund_id', pg_temp.row_id('r1'), 'payment_id', pg_temp.row_id('bank'), 'amount', 40.00, 'method', 'Перевод', 'paid_on', pg_temp.today(), 'reason', 'Болезнь'),
  'К1: ID и данные исходной операции');
select ok(pg_temp.refund('cash', 30, 'c1', 'Наличные') is not null, 'возврат наличных до нуля');
reset role;
select set_config('t.money', (select count(*) || ':' || sum(amount) from service_payments where ref_id = pg_temp.id('event')) || '/' || (select count(*) from owner_private.cash_refund_fundings where club_id = pg_temp.id('club')) || '/' || (select count(*) from audit_log where actor_id = pg_temp.id('staff')), true);
select pg_temp.actor('staff');
select is(pg_temp.fin('c1') ->> 'refund_id', pg_temp.row_id('c1')::text, 'К1: наличные при нулевом остатке');
select club_event_participant_cancel(pg_temp.id('reg')), club_event_set_status(pg_temp.id('event'), 'cancelled');
select is(pg_temp.fin('r1') ->> 'refund_id', pg_temp.row_id('r1')::text, 'К1: после отмены записи и мероприятия');
select is(pg_temp.fin('lost2') ->> 'state', 'cancelled', 'К2: закрыть ключ можно и у отмененного мероприятия');
select club_event_set_status(pg_temp.id('event'), 'active'), club_event_participant_restore(pg_temp.id('reg'));
reset role;
select is((select count(*) || ':' || sum(amount) from service_payments where ref_id = pg_temp.id('event')) || '/' || (select count(*) from owner_private.cash_refund_fundings where club_id = pg_temp.id('club')),
  regexp_replace(current_setting('t.money'), '/\d+$', ''), 'К1: новых строк и выдач нет');
select is((select array_agg(after ->> 'request_id' order by id) from audit_log where action = 'club_event.refund_key_cancel' and entity = 'club_events' and entity_id = pg_temp.id('event') and actor_id = pg_temp.id('staff')),
  array[pg_temp.id('lost')::text, pg_temp.id('lost2')::text], 'К3: одна запись журнала на закрытый ключ, для записанных возвратов записей нет');

-- К6: ключ занят другой операцией
select pg_temp.actor('staff');
select throws_ok($$ select pg_temp.fin('r1', 'kid2') $$, '22023', 'request id reused', 'К6: другой участник');
select throws_ok($$ select pg_temp.fin('r1', 'kid', 'event2') $$, '22023', 'request id reused', 'К6: другое мероприятие');
select throws_ok($$ select pg_temp.fin('bank') $$, '22023', 'request id reused', 'К6: ключ обычного платежа');
select throws_ok($$ select club_event_refund_finalize(pg_temp.id('event'), pg_temp.id('kid'), null) $$, '22023', 'request id required', 'ключ обязателен');
select throws_ok($$ select pg_temp.fin('lost', 'kid', 'nowhere') $$, 'P0002', 'event not found', 'мероприятия нет');

-- К7: другой администратор клуба
select pg_temp.actor('staff2');
select is(pg_temp.fin('r1') ->> 'refund_id', pg_temp.row_id('r1')::text, 'К7: виден возврат коллеги, а не ложное закрытие');
select throws_ok($$ select pg_temp.fin('bank') $$, '22023', 'request id reused', 'К7: платеж коллеги тоже занимает ключ');
select throws_ok($$ select pg_temp.refund('bank', 40, 'r1') $$, '22023', 'request id reused', 'К7: тот же ключ у коллеги вторую строку не создает');
select throws_ok($$ select pg_temp.refund('bank', 40, 'lost') $$, '55000', 'refund request cancelled', 'К7: закрытый ключ закрыт для всего клуба');
select is(pg_temp.fin('lost'), current_setting('t.first')::jsonb, 'К7: повтор закрытия коллегой дает тот же ответ');

-- К8: права и другой клуб
do $$ declare a text; begin
  foreach a in array array['parent', 'coach', 'local', 'owner'] loop
    perform pg_temp.actor(a);
    begin perform public.club_event_refund_finalize(pg_temp.id('event'), pg_temp.id('kid'), pg_temp.id('denied')); raise exception 'доступ есть: %', a; exception when insufficient_privilege then null; end;
  end loop;
end $$;
select pass('К8: родитель, тренер, локальный админ и владелец без прав администратора получают 42501');
select pg_temp.actor('foreign');
select throws_ok($$ select pg_temp.fin('denied') $$, '42501', 'forbidden', '[public.club_event_refund_finalize(uuid,uuid,uuid)] cross-club');
select throws_ok($$ select pg_temp.refund('bank', 1, 'denied') $$, '42501', 'forbidden', '[public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)] cross-club');
select is(pg_temp.fin('shared', 'kid', 'eventB') ->> 'state', 'cancelled', 'клуб Б закрывает ключ у себя');
select is(pg_temp.fin('r1', 'kid', 'eventB') ->> 'state', 'cancelled', 'К8: о возврате клуба А клуб Б не узнает');
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$ select pg_temp.fin('denied') $$, '42501', 'not authenticated', 'К8: без входа отказ');
select pg_temp.actor('staff');
select lives_ok($$ select pg_temp.refund('bank', 1, 'shared') $$, 'К8: ключ, закрытый клубом Б, клубу А не мешает');
select is(pg_temp.fin('r1') ->> 'state', 'recorded', 'К8: возврат клуба А по-прежнему записан');
select throws_ok(format('%s public.club_event_refund_cancellations%s', v.a, v.b), '42501', null, '[public.club_event_refund_cancellations] ' || v.n)
  from (values ('rls', 'select * from', ''), ('insert', 'insert into', ' default values'), ('update', 'update', ' set cancelled_at = now()'), ('delete', 'delete from', '')) v(n, a, b);
reset role;
select is((select count(*)::int from club_event_refund_cancellations where request_id = pg_temp.id('denied')), 0, 'К8: отказы ключ не закрыли');
select is((select string_agg(p.proname, ',') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('club_event_refund_finalize', 'club_event_refund_key', 'club_event_record_refund', 'service_payments_event_refund_guard')
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') <> (p.proname in ('club_event_refund_finalize', 'club_event_record_refund')))), null, 'К8: права функций');
select ok(not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_table_privilege(r, 'public.club_event_refund_cancellations', 'select,insert,update,delete,truncate')), 'К8: таблица закрыта');

select throws_ok($$ insert into public.club_event_refund_cancellations (club_id, request_id) values (pg_temp.id('club'), pg_temp.id('lost')) $$, '23505', null, '[public.club_event_refund_cancellations] constraint');

-- К9: вставка мимо функции
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('staff'))::text, true);
create function pg_temp.raw(k text) returns void language sql as $$
  insert into public.service_payments (kind, ref_id, player_id, op, amount, cancels, paid_on, method, note, request_id)
  values ('event', pg_temp.id('event'), pg_temp.id('kid'), 'refund', -1, pg_temp.row_id('bank'), pg_temp.today(), 'Перевод', 'Болезнь', pg_temp.id(k)) $$;
select throws_ok($$ select pg_temp.raw('lost') $$, '55000', 'refund request cancelled', 'К9: закрытый ключ не проходит и мимо функции');
select lives_ok($$ select pg_temp.raw('fresh') $$, 'К9: обычный ключ проходит');
select * from finish();
rollback;
