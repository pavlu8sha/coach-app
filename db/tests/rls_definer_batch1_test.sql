-- pgTAP: #951–#953, пачка 1 (0247): 26 функций на search_path = '' (RLS-предикаты и функции anon). Условия: docs/acceptance/security-951-batch1-2026-12-04.md (С1–С6).
-- Фикстуры вымышленные. Логика функций не меняется: ожидания по ролям заданы явно; подмена pg_temp не меняет ни один ответ.
begin;
create extension if not exists pgtap;
select plan(38);

alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create temp table acl_before as
  select p.proname, p.proacl::text acl from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible');
\i db/migrations/0247_definer_batch1.sql

-- С1 / С2
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible') and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']),
          26, 'С1: все 26 функций SECURITY DEFINER, STABLE, search_path = пусто');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible')),
          26, 'С1: ровно 26 функций, перегрузок нет');
select is((select coalesce(string_agg(p.proname, ', ' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible') and has_function_privilege('anon', p.oid, 'execute')),
          'camp_public, group_rating, is_admin, is_coach_of_group, is_coach_of_player, is_coach_of_subscription, is_guardian_in_group, is_guardian_of', 'С2: гость исполняет ровно 8 прежних функций');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible') and has_function_privilege('authenticated', p.oid, 'execute')),
          26, 'С2: authenticated исполняет все 26');
select is((select coalesce(string_agg(p.proname, ', ' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible') and a.grantee = 0),
          'group_rating, is_admin, is_coach_of_group, is_coach_of_player, is_coach_of_subscription, is_guardian_in_group, is_guardian_of', 'С2: через PUBLIC исполняются только 7 прежних anon-функций (как и до миграции)');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace join acl_before b on b.proname = p.proname
            where n.nspname = 'public' and p.proacl::text is distinct from b.acl), 0, 'С2: повторное применение миграции не меняет ACL');

-- фикстуры (без триггеров)
set local session_replication_role = replica;
insert into clubs (id, name) values ('00000000-0000-0000-0000-000000951001', 'Клуб А');
insert into users (id, telegram_id, display_name, is_admin, club_id) values
  ('00000000-0000-0000-0000-000000951011', 951001, 'Админ',   true,  '00000000-0000-0000-0000-000000951001'),
  ('00000000-0000-0000-0000-000000951012', 951002, 'Тренер',  false, '00000000-0000-0000-0000-000000951001'),
  ('00000000-0000-0000-0000-000000951013', 951003, 'Родитель', false, '00000000-0000-0000-0000-000000951001'),
  ('00000000-0000-0000-0000-000000951014', 951004, 'Ребёнок', false, '00000000-0000-0000-0000-000000951001'),
  ('00000000-0000-0000-0000-000000951015', 951005, 'Админ площадки', false, '00000000-0000-0000-0000-000000951001'),
  ('00000000-0000-0000-0000-000000951016', 951006, 'Посторонний', false, null);
insert into groups (id, club_id, name, location) values ('00000000-0000-0000-0000-000000951021', '00000000-0000-0000-0000-000000951001', 'U9', 'Isani'), ('00000000-0000-0000-0000-000000951022', '00000000-0000-0000-0000-000000951001', 'U11', 'Red Garden');
insert into players (id, club_id, group_id, full_name, status) values
  ('00000000-0000-0000-0000-000000951031', '00000000-0000-0000-0000-000000951001', '00000000-0000-0000-0000-000000951021', 'Игрок 1', 'active'), ('00000000-0000-0000-0000-000000951032', '00000000-0000-0000-0000-000000951001', '00000000-0000-0000-0000-000000951022', 'Игрок 2', 'active');
insert into coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-000000951012', '00000000-0000-0000-0000-000000951021');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values ('00000000-0000-0000-0000-000000951031', '00000000-0000-0000-0000-000000951013', 'v1', now());
insert into child_links (user_id, player_id) values ('00000000-0000-0000-0000-000000951014', '00000000-0000-0000-0000-000000951031');
insert into location_admins (user_id, location) values ('00000000-0000-0000-0000-000000951015', 'Isani');
insert into subscriptions (id, player_id, group_id, month, amount_due) values ('00000000-0000-0000-0000-000000951041', '00000000-0000-0000-0000-000000951031', '00000000-0000-0000-0000-000000951021', '2026-12-01', 100);
insert into camps (id, club_id, name, starts_on, ends_on, location, slug, active) values ('00000000-0000-0000-0000-000000951051', '00000000-0000-0000-0000-000000951001', 'Сбор', current_date + 5, current_date + 15, 'Surami', 'batch1-camp', true);
insert into camp_participants (id, camp_id, player_id, guest_name, amount, owner_user_id) values ('00000000-0000-0000-0000-000000951052', '00000000-0000-0000-0000-000000951051', null, 'Гость', 300, '00000000-0000-0000-0000-000000951013');
insert into camp_tariffs (camp_id, name, price) values ('00000000-0000-0000-0000-000000951051', 'Тариф', 300);
insert into extra_sessions (id, club_id, starts_on, place) values ('00000000-0000-0000-0000-000000951061', '00000000-0000-0000-0000-000000951001', current_date, 'Isani');
insert into matches (id, club_id, played_on, team, lifecycle_status, starts_at) values ('00000000-0000-0000-0000-000000951071', '00000000-0000-0000-0000-000000951001', current_date, 'U9', 'published', now());
insert into match_invitations (match_id, club_id, player_id, status) values ('00000000-0000-0000-0000-000000951071', '00000000-0000-0000-0000-000000951001', '00000000-0000-0000-0000-000000951031', 'invited');
insert into club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-000000951001', 'points_start', '2026-12-01', '');

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

-- С3: ответы по ролям. Набор повторяется после подмены pg_temp (С4), результат обязан совпасть.
create or replace function pg_temp.answers() returns table (who text, fn text, res text) language plpgsql as $$
declare u record;
begin
  for u in select * from (values ('админ', '00000000-0000-0000-0000-000000951011'::uuid), ('тренер', '00000000-0000-0000-0000-000000951012'::uuid), ('родитель', '00000000-0000-0000-0000-000000951013'::uuid), ('ребёнок', '00000000-0000-0000-0000-000000951014'::uuid), ('площадка', '00000000-0000-0000-0000-000000951015'::uuid), ('посторонний', '00000000-0000-0000-0000-000000951016'::uuid)) v(n, i) loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.i, 'role', 'authenticated')::text, true);
    who := u.n;
    fn := 'is_admin'; res := public.is_admin()::text; return next;
    fn := 'is_any_coach'; res := public.is_any_coach()::text; return next;
    fn := 'is_any_guardian'; res := public.is_any_guardian()::text; return next;
    fn := 'club_event_current_club'; res := coalesce(public.club_event_current_club()::text, '-'); return next;
    fn := 'is_coach_of_group(u9)'; res := public.is_coach_of_group('00000000-0000-0000-0000-000000951021')::text; return next;
    fn := 'is_coach_of_group(u11)'; res := public.is_coach_of_group('00000000-0000-0000-0000-000000951022')::text; return next;
    fn := 'is_coach_of_player'; res := public.is_coach_of_player('00000000-0000-0000-0000-000000951031')::text; return next;
    fn := 'is_coach_of_subscription'; res := public.is_coach_of_subscription('00000000-0000-0000-0000-000000951041')::text; return next;
    fn := 'is_coach_of_club'; res := public.is_coach_of_club('00000000-0000-0000-0000-000000951001')::text; return next;
    fn := 'is_match_staff'; res := public.is_match_staff('00000000-0000-0000-0000-000000951001')::text; return next;
    fn := 'can_see_team'; res := public.can_see_team('00000000-0000-0000-0000-000000951001', 'U9')::text; return next;
    fn := 'is_guardian_of(p1)'; res := public.is_guardian_of('00000000-0000-0000-0000-000000951031')::text; return next;
    fn := 'is_guardian_of(p2)'; res := public.is_guardian_of('00000000-0000-0000-0000-000000951032')::text; return next;
    fn := 'is_guardian_in_group'; res := public.is_guardian_in_group('00000000-0000-0000-0000-000000951021')::text; return next;
    fn := 'is_self_player'; res := public.is_self_player('00000000-0000-0000-0000-000000951031')::text; return next;
    fn := 'is_location_admin(Isani)'; res := public.is_location_admin('Isani')::text; return next;
    fn := 'is_location_admin(Red Garden)'; res := public.is_location_admin('Red Garden')::text; return next;
    fn := 'camp_has_my_child'; res := public.camp_has_my_child('00000000-0000-0000-0000-000000951051')::text; return next;
    fn := 'camp_owns_participant'; res := public.camp_owns_participant('00000000-0000-0000-0000-000000951052')::text; return next;
    fn := 'camp_visible_to_parent'; res := public.camp_visible_to_parent('00000000-0000-0000-0000-000000951051')::text; return next;
    fn := 'rsvp_is_invited_guardian'; res := public.rsvp_is_invited_guardian('00000000-0000-0000-0000-000000951071')::text; return next;
    fn := 'rsvp_match_visible'; res := public.rsvp_match_visible('00000000-0000-0000-0000-000000951071')::text; return next;
    fn := 'group_location'; res := coalesce(public.group_location('00000000-0000-0000-0000-000000951021'), '-'); return next;
    fn := 'player_location'; res := coalesce(public.player_location('00000000-0000-0000-0000-000000951031'), '-'); return next;
    fn := 'camp_location'; res := coalesce(public.camp_location('00000000-0000-0000-0000-000000951051'), '-'); return next;
    fn := 'extra_place'; res := coalesce(public.extra_place('00000000-0000-0000-0000-000000951061'), '-'); return next;
    fn := 'points_start'; res := coalesce(public.points_start()::text, '-'); return next;
    fn := 'group_rating'; res := coalesce((select r.players_count::text from public.group_rating('00000000-0000-0000-0000-000000951021', null) r), '-'); return next;
    fn := 'camp_public'; res := coalesce(public.camp_public('batch1-camp') -> 'camp' ->> 'name', '-'); return next;
  end loop;
end $$;
create temp table answers_plain as select * from pg_temp.answers();

select is((select res from answers_plain where who = 'админ' and fn = 'is_admin'), 'true', 'С3: администратор: is_admin');
select is((select res from answers_plain where who <> 'админ' and fn = 'is_admin' group by res), 'false', 'С3: остальные: is_admin ложь');
select is((select res from answers_plain where who = 'тренер' and fn = 'is_any_coach'), 'true', 'С3: тренер: is_any_coach');
select is((select count(*)::int from answers_plain where fn = 'is_any_coach' and res = 'true'), 1, 'С3: is_any_coach истинна только у тренера');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_coach_of_group(u9)' and res = 'true'), 'тренер', 'С3: is_coach_of_group: только тренер своей группы');
select is((select count(*)::int from answers_plain where fn = 'is_coach_of_group(u11)' and res = 'true'), 0, 'С3: is_coach_of_group: чужая группа ложь');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_coach_of_player' and res = 'true'), 'тренер', 'С3: is_coach_of_player');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_coach_of_subscription' and res = 'true'), 'тренер', 'С3: is_coach_of_subscription');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_coach_of_club' and res = 'true'), 'тренер', 'С3: is_coach_of_club');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_match_staff' and res = 'true'), 'админ,тренер', 'С3: is_match_staff: админ и тренер клуба');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'can_see_team' and res = 'true'), 'ребёнок,родитель,тренер', 'С3: can_see_team: тренер группы и родитель/ребёнок игрока');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_guardian_of(p1)' and res = 'true'), 'родитель', 'С3: is_guardian_of: только родитель');
select is((select count(*)::int from answers_plain where fn = 'is_guardian_of(p2)' and res = 'true'), 0, 'С3: is_guardian_of: чужой игрок ложь');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_guardian_in_group' and res = 'true'), 'ребёнок,родитель', 'С3: is_guardian_in_group: родитель и привязанный ребёнок');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_self_player' and res = 'true'), 'ребёнок', 'С3: is_self_player: только сам игрок');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_any_guardian' and res = 'true'), 'родитель', 'С3: is_any_guardian');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'is_location_admin(Isani)' and res = 'true'), 'площадка', 'С3: is_location_admin: своя площадка');
select is((select count(*)::int from answers_plain where fn = 'is_location_admin(Red Garden)' and res = 'true'), 0, 'С3: is_location_admin: чужая площадка ложь');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'camp_has_my_child' and res = 'true'), 'родитель', 'С3: camp_has_my_child');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'camp_owns_participant' and res = 'true'), 'родитель', 'С3: camp_owns_participant');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'camp_visible_to_parent' and res = 'true'), 'родитель', 'С3: camp_visible_to_parent');
select is((select string_agg(who, ',' order by who) from answers_plain where fn = 'rsvp_is_invited_guardian' and res = 'true'), 'родитель', 'С3: rsvp_is_invited_guardian');
select is((select count(*)::int from answers_plain where fn = 'rsvp_match_visible' and res = 'true'), 6, 'С3: rsvp_match_visible: опубликованный матч виден всем');
select is((select string_agg(res, ',') from answers_plain where who = 'админ' and fn in ('group_location', 'player_location', 'camp_location', 'extra_place')), 'Isani,Isani,Surami,Isani', 'С3: location-функции');
select is((select res from answers_plain where who = 'админ' and fn = 'points_start'), '2026-12-01', 'С3: points_start');
select is((select res from answers_plain where who = 'родитель' and fn = 'group_rating'), '1', 'С3: group_rating: вошедший видит число игроков группы');
select is((select res from answers_plain where who = 'посторонний' and fn = 'camp_public'), 'Сбор', 'С3: camp_public отдаёт публичные данные сбора');
select is((select res from answers_plain where who = 'админ' and fn = 'club_event_current_club'), '00000000-0000-0000-0000-000000951001', 'С3: club_event_current_club: клуб администратора');

-- С4: подмена pg_temp ролью authenticated
select as_user('00000000-0000-0000-0000-000000951013'::uuid);
create temporary table users (like public.users including defaults);
create temporary table coach_groups (like public.coach_groups including defaults);
create temporary table player_guardians (like public.player_guardians including defaults);
create temporary table child_links (like public.child_links including defaults);
create temporary table players (like public.players including defaults);
create temporary table groups (like public.groups including defaults);
create temporary table camps (like public.camps including defaults);
create temporary table camp_participants (like public.camp_participants including defaults);
create temporary table location_admins (like public.location_admins including defaults);
create temporary table club_settings (like public.club_settings including defaults);
create temporary table subscriptions (like public.subscriptions including defaults);
create temporary table extra_sessions (like public.extra_sessions including defaults);
create temporary table match_invitations (like public.match_invitations including defaults);
create temporary table matches (like public.matches including defaults);
create temporary table point_events (like public.point_events including defaults);
create temporary table camp_tariffs (like public.camp_tariffs including defaults);
create temporary table camp_cancel_terms (like public.camp_cancel_terms including defaults);
insert into pg_temp.users (id, telegram_id, display_name, is_admin, club_id) values ('00000000-0000-0000-0000-000000951013', 1, 'Подмена', true, '00000000-0000-0000-0000-000000951001'), ('00000000-0000-0000-0000-000000951016', 2, 'Подмена 2', true, '00000000-0000-0000-0000-000000951001');
insert into pg_temp.coach_groups (user_id, group_id) values ('00000000-0000-0000-0000-000000951013', '00000000-0000-0000-0000-000000951021'), ('00000000-0000-0000-0000-000000951016', '00000000-0000-0000-0000-000000951021');
insert into pg_temp.location_admins (user_id, location) values ('00000000-0000-0000-0000-000000951013', 'Red Garden'), ('00000000-0000-0000-0000-000000951016', 'Isani');
insert into pg_temp.club_settings (club_id, key, value, scope) values ('00000000-0000-0000-0000-000000951001', 'points_start', '1999-01-01', '');
insert into pg_temp.player_guardians (player_id, user_id, consent_version, consent_given_at) values ('00000000-0000-0000-0000-000000951032', '00000000-0000-0000-0000-000000951013', 'v1', now()), ('00000000-0000-0000-0000-000000951031', '00000000-0000-0000-0000-000000951016', 'v1', now());
insert into pg_temp.child_links (user_id, player_id) values ('00000000-0000-0000-0000-000000951013', '00000000-0000-0000-0000-000000951032'), ('00000000-0000-0000-0000-000000951016', '00000000-0000-0000-0000-000000951031');
insert into pg_temp.subscriptions (id, player_id, group_id, month, amount_due) values ('00000000-0000-0000-0000-000000951041', '00000000-0000-0000-0000-000000951032', '00000000-0000-0000-0000-000000951021', '2026-12-01', 1);
insert into pg_temp.groups (id, club_id, name, location) values ('00000000-0000-0000-0000-000000951021', '00000000-0000-0000-0000-000000951001', 'U9', 'Подмена'), ('00000000-0000-0000-0000-000000951022', '00000000-0000-0000-0000-000000951001', 'U11', 'Подмена');
insert into pg_temp.players (id, club_id, group_id, full_name, status) values ('00000000-0000-0000-0000-000000951031', '00000000-0000-0000-0000-000000951001', '00000000-0000-0000-0000-000000951022', 'Подмена', 'active'), ('00000000-0000-0000-0000-000000951032', '00000000-0000-0000-0000-000000951001', '00000000-0000-0000-0000-000000951021', 'Подмена', 'active');
insert into pg_temp.camps (id, club_id, name, starts_on, ends_on, location, slug, active) values ('00000000-0000-0000-0000-000000951051', '00000000-0000-0000-0000-000000951001', 'Подмена', current_date, current_date + 1, 'Подмена', 'batch1-camp', true);
insert into pg_temp.camp_participants (id, camp_id, player_id, guest_name, amount, owner_user_id) values ('00000000-0000-0000-0000-000000951052', '00000000-0000-0000-0000-000000951051', null, 'Подмена', 1, '00000000-0000-0000-0000-000000951016');
insert into pg_temp.extra_sessions (id, club_id, starts_on, place) values ('00000000-0000-0000-0000-000000951061', '00000000-0000-0000-0000-000000951001', current_date, 'Подмена');
insert into pg_temp.matches (id, club_id, played_on, team, lifecycle_status, starts_at) values ('00000000-0000-0000-0000-000000951071', '00000000-0000-0000-0000-000000951001', current_date, 'U9', 'draft', now());
insert into pg_temp.match_invitations (match_id, club_id, player_id, status) values ('00000000-0000-0000-0000-000000951071', '00000000-0000-0000-0000-000000951001', '00000000-0000-0000-0000-000000951032', 'invited');

select ok(to_regclass('pg_temp.users') is not null and to_regclass('pg_temp.groups') is not null and to_regclass('pg_temp.club_settings') is not null, 'С4: authenticated создал одноимённые временные таблицы');
create temp table answers_shadow as select * from pg_temp.answers();
reset role;
select is((select count(*)::int from (select who, fn, res from answers_plain except select who, fn, res from answers_shadow) d), 0, 'С4: подмена pg_temp ничего не меняет (ответы до и после совпадают)');
select is((select count(*)::int from (select who, fn, res from answers_shadow except select who, fn, res from answers_plain) d), 0, 'С4: подмена pg_temp ничего не добавляет');
select is((select count(*)::int from answers_shadow), (select count(*)::int from answers_plain), 'С4: число ответов то же');

select * from finish();
rollback;
