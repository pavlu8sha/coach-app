begin;
create extension if not exists pgtap;
select plan(13);
insert into clubs (id, name) values ('72500000-0000-0000-0000-000000000001', 'Fixture club');
insert into users (id, telegram_id, display_name, is_admin) values
 ('72500000-0000-0000-0000-000000000011', 72501, 'Fixture admin', true),
 ('72500000-0000-0000-0000-000000000012', 72502, 'Fixture location', false),
 ('72500000-0000-0000-0000-000000000013', 72503, 'Fixture other location', false);
insert into location_admins (user_id, location) values
 ('72500000-0000-0000-0000-000000000012', 'Here'),
 ('72500000-0000-0000-0000-000000000013', 'There');
insert into camps (id, club_id, name, location, starts_on, ends_on) values
 ('72500000-0000-0000-0000-000000000021', '72500000-0000-0000-0000-000000000001', 'Fixture camp', 'Here', '2099-01-01', '2099-01-08');
insert into camp_participants (id, camp_id, guest_name, amount, status) values
 ('72500000-0000-0000-0000-000000000031', '72500000-0000-0000-0000-000000000021', 'Fixture guest', 1000, 'registered');
create temp table confirmations (value jsonb);
grant all on confirmations to authenticated;

select set_config('request.jwt.claims', '{"sub":"72500000-0000-0000-0000-000000000011","role":"authenticated"}', true);
set local role authenticated;
insert into confirmations select camp_pay('72500000-0000-0000-0000-000000000031', 100, 'payment', '2026-10-01', ' Наличные ', null, '72500000-0000-0000-0000-000000000041');
select is((select value->>'duplicate' from confirmations), 'false', 'first request records');
select is(camp_pay('72500000-0000-0000-0000-000000000031', 100, 'payment', '2026-10-01', 'Наличные', null, '72500000-0000-0000-0000-000000000041'), (select value || '{"duplicate":true}'::jsonb from confirmations), 'same normalized request returns same id and duplicate');
select throws_ok($$select camp_pay('72500000-0000-0000-0000-000000000031', 101, 'payment', '2026-10-01', 'Наличные', null, '72500000-0000-0000-0000-000000000041')$$, '22023', 'request id reused', 'different amount cannot reuse key');
select throws_ok($$select camp_pay('72500000-0000-0000-0000-000000000031', 100, 'booking', '2026-10-01', 'Наличные', null, '72500000-0000-0000-0000-000000000041')$$, '22023', 'request id reused', 'different kind cannot reuse key');
select is(camp_pay('72500000-0000-0000-0000-000000000031', 100, 'payment', '2026-10-01', 'Наличные', null, '72500000-0000-0000-0000-000000000042')->>'duplicate', 'false', 'second identical independent payment succeeds');
select throws_ok($$select camp_pay('72500000-0000-0000-0000-000000000031', 100, 'payment', null, 'Наличные', null, '72500000-0000-0000-0000-000000000043')$$, '22023', 'paid date required', 'no ambiguous default day in keyed endpoint');
select throws_ok($$select camp_pay('72500000-0000-0000-0000-000000000031', 100, 'payment', '2026-10-01', 'Наличные', null, null)$$, '22023', 'request id required', 'key required in keyed endpoint');
select is((select count(*)::int from camp_payments where amount = 100 and recorded_by = '72500000-0000-0000-0000-000000000011'), 2, 'exactly two actual journal rows');
select is(pg_typeof(camp_pay('72500000-0000-0000-0000-000000000031', 1, 'booking', '2026-10-01', 'Наличные', null))::text, 'uuid', 'six-argument callers keep UUID contract');
select set_config('request.jwt.claims', '{"sub":"72500000-0000-0000-0000-000000000012","role":"authenticated"}', true);
select is(camp_pay('72500000-0000-0000-0000-000000000031', 100, 'payment', '2026-10-01', 'Наличные', null, '72500000-0000-0000-0000-000000000041')->>'duplicate', 'false', 'own location can pay, other actor does not share a key');
select set_config('request.jwt.claims', '{"sub":"72500000-0000-0000-0000-000000000013","role":"authenticated"}', true);
select throws_ok($$select camp_pay('72500000-0000-0000-0000-000000000031', 100, 'payment', '2026-10-01', 'Наличные', null, '72500000-0000-0000-0000-000000000041')$$, '42501', 'forbidden', 'another location refused');
reset role;
select ok(not has_function_privilege('anon', 'camp_pay(uuid,numeric,text,date,text,text,uuid)', 'execute')
  and not has_function_privilege('service_role', 'camp_pay(uuid,numeric,text,date,text,text,uuid)', 'execute'), 'keyed endpoint keeps ACL');
select ok(exists (select 1 from camp_payments where participant_id = '72500000-0000-0000-0000-000000000031' and request_id is null), 'no key generated for legacy invocation');
select * from finish();
rollback;
