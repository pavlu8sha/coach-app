-- Defensive authorization checks against the scoped endpoint definitions only.
begin;
create extension if not exists pgtap;
select plan(16);

insert into public.clubs (id, name) values ('10000000-0000-0000-0000-000000000001', 'Fixture A');
insert into public.users (id, telegram_id, display_name, is_admin, club_id) values
  ('10000000-0000-0000-0000-000000000011', 91501, 'Fixture assigned administrator', true, '10000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000012', 91502, 'Fixture legacy administrator', true, null),
  ('10000000-0000-0000-0000-000000000013', 91503, 'Fixture ordinary member', false, '10000000-0000-0000-0000-000000000001');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select public.tl_add('2026-10-01', 'Coach fixture', 'Legacy sole-club fixture', 'Групповая', '17:00', '18:00', null)$$, 'unassigned admin retains one-club compatibility');
reset role;

insert into public.clubs (id, name) values ('10000000-0000-0000-0000-000000000002', 'Fixture B');
-- 0363: the users_default_club trigger gave the legacy administrator the sole club; keep the unassigned fixture explicit.
update public.users set club_id = null where id = '10000000-0000-0000-0000-000000000012';
insert into public.training_log (club_id, external_id, held_on, coach, group_label, kind, starts_at, ends_at, held) values
  ('10000000-0000-0000-0000-000000000001', 'fixture-a-edit-id', '2026-10-01', 'Coach fixture', 'Shared legacy label', 'Групповая', null, null, true),
  ('10000000-0000-0000-0000-000000000002', 'fixture-b-edit-id', '2026-10-01', 'Coach fixture', 'Shared legacy label', 'Групповая', null, null, true),
  ('10000000-0000-0000-0000-000000000002', 'fixture-b-confirm-id', '2026-10-02', 'Coach fixture', 'Shared legacy label', 'Групповая', '17:00', '18:00', true);

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000013","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.tl_add('2026-10-03', 'Coach fixture', 'Shared legacy label', 'Групповая', '17:00', '18:00', null)$$, '42501', 'forbidden', 'ordinary member cannot add');
select throws_ok($$select public.tl_confirm('2026-10-02', 'Shared legacy label', 'Групповая', '17:00', '18:00', null, array['Coach fixture'])$$, '42501', 'forbidden', 'ordinary member cannot confirm');
select throws_ok($$select public.tl_edit_session('2026-10-01', 'Shared legacy label', null, '17:00', '18:00', null)$$, '42501', 'forbidden', 'ordinary member cannot edit');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
select lives_ok($$select public.tl_add('2026-10-03', 'Coach fixture', 'Shared legacy label', 'Групповая', '17:00', '18:00', null)$$, 'assigned administrator can add in own club');
select is(public.tl_confirm('2026-10-02', 'Shared legacy label', 'Групповая', '17:00', '18:00', null, array['Coach fixture']), 1, 'another club confirmation does not prevent own');
select is(public.tl_edit_session('2026-10-01', 'Shared legacy label', null, '17:00', '18:00', 'Fixture place'), 1, 'edit touches one matching own-club row, not the other club');
select throws_ok($$select public.tl_edit_session('2026-10-01', 'Shared legacy label', null, '17:00', '18:00', null)$$, 'P0002', 'not found', 'out-of-scope row is not an editable target');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
select throws_ok($$select public.tl_add('2026-10-03', 'Coach fixture', 'Shared legacy label', 'Групповая', '17:00', '18:00', null)$$, '42501', 'forbidden', 'unassigned admin cannot choose a club on add');
select throws_ok($$select public.tl_confirm('2026-10-02', 'Shared legacy label', 'Групповая', '17:00', '18:00', null, array['Coach fixture'])$$, '42501', 'forbidden', 'unassigned admin cannot choose a club on confirm');
select throws_ok($$select public.tl_edit_session('2026-10-01', 'Shared legacy label', null, '17:00', '18:00', null)$$, '42501', 'forbidden', 'unassigned admin cannot choose a club on edit');
reset role;

select is((select starts_at from public.training_log where external_id = 'fixture-a-edit-id'), '17:00'::time, 'edit changes own time while retaining prior row identifier');
select is((select starts_at from public.training_log where external_id = 'fixture-b-edit-id'), null::time, 'other-club legacy row unchanged');
select is((select count(*)::int from public.training_log where club_id = '10000000-0000-0000-0000-000000000001' and held_on in ('2026-10-02','2026-10-03')), 2, 'confirmation and add target assigned club only');
select is((select count(*)::int from public.training_log where club_id = '10000000-0000-0000-0000-000000000002' and held_on in ('2026-10-02','2026-10-03')), 1, 'only original confirm fixture in other club');
select ok(not has_function_privilege('anon', 'public.tl_legacy_admin_club()', 'execute')
  and not has_function_privilege('authenticated', 'public.tl_legacy_admin_club()', 'execute')
  and not has_function_privilege('service_role', 'public.tl_legacy_admin_club()', 'execute'), 'internal resolver is not an endpoint');

select * from finish();
rollback;
