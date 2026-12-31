-- pgTAP: #951, четвертая пачка (0483): 46 внутренних функций на языке SQL на search_path = ''. Условия: docs/acceptance/security-951-batch4-0483.md (П1–П5).
-- Фикстуры вымышленные. Ответы заданы явно и те же, что до миграции; пустые временные таблицы с именами настоящих их не меняют.
begin;
create extension if not exists pgtap;
select no_plan();
create or replace function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0483-' || lpad(n::text, 12, '0'))::uuid $$;
create temp table fns(sig text primary key);
insert into fns values ('booking_notify_enabled(uuid)'), ('booking_tg_kind(uuid)'), ('camp_broadcast_participant_ids(uuid,uuid)'), ('camp_broadcast_player_ids(uuid,uuid)'),
  ('camp_broadcast_targets(uuid,text,text)'), ('camp_broadcast_unreachable(uuid)'), ('camp_broadcast_unreachable_participants(uuid)'),
  ('camp_document_is_current(camp_documents)'), ('camp_notify_enabled(uuid)'), ('camp_tariff_reprice_counts(uuid,numeric,numeric)'), ('champ_guest_eligible(uuid)'),
  ('champ_guest_scope(uuid,boolean)'), ('club_event_isolation_ok()'), ('club_event_log_add(uuid,text,jsonb,jsonb)'), ('club_event_snapshot(uuid)'),
  ('debt_reminder_plan(uuid,date)'), ('eq_bundle_run(uuid,text,boolean,text)'), ('eq_bundle_run(uuid,text,boolean,text,uuid)'), ('eq_bundle_setting(uuid,text)'),
  ('eq_number_taken(uuid,uuid,text)'), ('eq_price(uuid,text,date)'), ('event_fee_recalc(uuid,uuid)'), ('event_player_covered(uuid,uuid)'), ('extra_eligible(uuid,uuid)'),
  ('extra_log(uuid,text,jsonb)'), ('extra_recipients(uuid)'), ('extra_session_cap(uuid)'), ('first_wave_has_booking(uuid,text)'), ('ind_price(uuid,date)'),
  ('match_fee_recalc(uuid,uuid)'), ('mp_paid(uuid,uuid)'), ('notify_direction_enabled(uuid,text)'), ('notify_pref_default(text)'), ('player_added_day(uuid)'),
  ('player_added_month(uuid)'), ('player_paused_month(uuid,date)'), ('points_group_at(uuid,date)'), ('points_rules_for(uuid,date)'), ('rsvp_fee_allowed(text,uuid)'),
  ('rsvp_log(matches,text,jsonb)'), ('rule_for(uuid,text,date)'), ('sdc_notify_enabled(uuid)'), ('sdc_recipients(uuid,date)'), ('service_payment_original(text,uuid,uuid)'),
  ('tariff_for(uuid,uuid,date)'), ('tp_paid(uuid,uuid)');

-- П1 и П2: режим, путь поиска, права; повторное применение на базе с правами Supabase по умолчанию ничего не меняет
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create temp table before_ as select p.oid, p.proacl::text as acl, md5(pg_get_functiondef(p.oid)) as def from fns f join pg_proc p on p.oid = to_regprocedure('public.' || f.sig);
\i db/migrations/0483_definer_sql_helpers.sql
select is((select count(*)::int from before_), 46, 'П1: все 46 функций на месте');
select is((select count(*)::int from before_ b join pg_proc p on p.oid = b.oid where p.prosecdef and p.proconfig = array['search_path=""']), 46, 'П1: SECURITY DEFINER и пустой search_path');
select is((select count(*)::int from before_ b join pg_proc p on p.oid = b.oid where p.proacl::text is distinct from b.acl or md5(pg_get_functiondef(p.oid)) <> b.def), 0, 'П2: повторное применение не меняет ни права, ни тела');
select is((select string_agg(f.sig || ':' || r, ', ' order by f.sig, r) from fns f, unnest(array['anon', 'authenticated']) r where has_function_privilege(r, to_regprocedure('public.' || f.sig), 'execute')),
  null, 'П2: снаружи не вызывается ни одна');

-- 1 админ, 3 родитель, 4 владелец гостевой записи, 6 родитель с отозванным согласием, 7 админ без клуба; 31 и 32 игроки, 33 игрок без родителя
set local session_replication_role = replica;
insert into clubs (id, name) values (pg_temp.u(100), 'Клуб А483'), (pg_temp.u(200), 'Клуб Б483');
insert into club_profile (club_id, title, short_title, bot_username, time_zone) values (pg_temp.u(100), 'Клуб А483', 'А483', 'a483bot', 'Asia/Tbilisi'), (pg_temp.u(200), 'Клуб Б483', 'Б483', 'b483bot', 'Asia/Tbilisi') on conflict (club_id) do nothing;
insert into users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values
  (pg_temp.u(1), 48301, 'Админ', true, pg_temp.u(100), true), (pg_temp.u(3), 48303, 'Родитель', false, pg_temp.u(100), true), (pg_temp.u(4), 48304, 'Владелец', false, null, true),
  (pg_temp.u(6), 48306, 'Отозвал', false, pg_temp.u(100), true), (pg_temp.u(7), 48307, 'Без клуба', true, null, true);
insert into groups (id, club_id, name, location, has_subscription) values (pg_temp.u(21), pg_temp.u(100), 'U10-A', 'Isani', true), (pg_temp.u(22), pg_temp.u(100), 'U10-B', 'Isani', true);
insert into players (id, club_id, group_id, full_name, status, birth_date, joined_on) values (pg_temp.u(31), pg_temp.u(100), pg_temp.u(21), 'Альфа Игрок', 'active', '2016-05-05', '2026-01-15'),
  (pg_temp.u(32), pg_temp.u(100), pg_temp.u(22), 'Бета Игрок', 'active', '2016-06-06', '2026-01-15'), (pg_temp.u(33), pg_temp.u(100), pg_temp.u(21), 'Гамма Игрок', 'active', '2016-07-07', '2026-01-15');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at, consent_revoked_at) values
  (pg_temp.u(31), pg_temp.u(3), 'v1', now(), null), (pg_temp.u(31), pg_temp.u(6), 'v1', now(), now()), (pg_temp.u(32), pg_temp.u(6), 'v1', now(), now());
insert into player_group_history (player_id, group_id, valid_from, valid_to) values (pg_temp.u(31), pg_temp.u(22), '2026-01-15', '2026-02-01'), (pg_temp.u(31), pg_temp.u(21), '2026-02-01', null);
insert into player_status_log (player_id, status, on_date) values (pg_temp.u(31), 'paused', '2026-02-20'), (pg_temp.u(31), 'active', '2026-04-10');
insert into club_settings (club_id, key, value, scope) values (pg_temp.u(100), 'booking.notify', ' Да ', ''), (pg_temp.u(100), 'camps.notify', 'on', ''), (pg_temp.u(100), 'schedule.notify', '1', ''), (pg_temp.u(100), 'equip.discPct', '20', '')
  on conflict (club_id, key, scope) do update set value = excluded.value;
insert into notification_prefs (user_id, direction, enabled) values (pg_temp.u(3), 'ind_sat', true);
insert into prices (club_id, group_id, kind, amount, valid_from) values (pg_temp.u(100), null, 'subscription', 200, '2026-01-01'), (pg_temp.u(100), pg_temp.u(21), 'subscription', 170, '2026-01-01'), (pg_temp.u(100), null, 'individual', 65, '2026-01-01');
insert into rules (club_id, code, version, points, explanation, active_from) values (pg_temp.u(100), 'r483', 1, 3, 'x', '2026-01-01'), (pg_temp.u(100), 'r483', 2, 5, 'x', '2026-01-01');
insert into points_rule_versions (club_id, effective_from, params, comment) values (pg_temp.u(100), '2026-01-01', '{}', 'p483');
insert into equipment_catalog (club_id, kit, price, valid_from) values (pg_temp.u(100), 'Форма 483', 90, '2026-01-01');
insert into equipment_orders (id, club_id, player_id, ordered_on, number, status) values (pg_temp.u(81), pg_temp.u(100), pg_temp.u(32), '2026-01-20', '7', 'new');
insert into service_payments (id, kind, ref_id, player_id, amount, paid_on, op) values (pg_temp.u(82), 'extra', pg_temp.u(71), pg_temp.u(31), 30, '2026-03-01', 'payment');
insert into camps (id, club_id, name, starts_on, ends_on, location, slug, active) values (pg_temp.u(41), pg_temp.u(100), 'Сбор', current_date + 5, current_date + 15, 'Surami', 'camp-0483', true);
insert into camp_tariffs (id, camp_id, name, price) values (pg_temp.u(40), pg_temp.u(41), 'Полный', 300);
insert into camp_participants (id, camp_id, player_id, guest_name, amount, owner_user_id, status, tariff_id) values (pg_temp.u(42), pg_temp.u(41), pg_temp.u(31), null, 300, null, 'registered', pg_temp.u(40)),
  (pg_temp.u(43), pg_temp.u(41), null, 'Гость', 250, pg_temp.u(4), 'registered', pg_temp.u(40)), (pg_temp.u(44), pg_temp.u(41), pg_temp.u(32), null, 300, null, 'registered', pg_temp.u(40));
insert into camp_payments (camp_id, participant_id, player_id, amount, paid_on, kind) values (pg_temp.u(41), pg_temp.u(42), pg_temp.u(31), 100, '2026-03-01', 'payment'), (pg_temp.u(41), pg_temp.u(44), pg_temp.u(32), 290, '2026-03-01', 'payment');
insert into camp_documents (id, camp_id, doc_id, version, title, size_bytes, storage_path, status) values (pg_temp.u(45), pg_temp.u(41), pg_temp.u(47), 1, 'Памятка', 10, 'x483/1', 'ready'), (pg_temp.u(46), pg_temp.u(41), pg_temp.u(47), 2, 'Памятка', 10, 'x483/2', 'ready');
insert into club_events (id, club_id, name, starts_on, base_price, status) values (pg_temp.u(48), pg_temp.u(100), 'Праздник', '2026-06-01', 20, 'active');
insert into club_event_groups (event_id, group_id) values (pg_temp.u(48), pg_temp.u(21));
insert into tournaments (id, club_id, team, kind, name, fee, status) values (pg_temp.u(51), pg_temp.u(100), 'U10-A', 'championship', 'Чемпионат 483', 40, 'active'), (pg_temp.u(52), pg_temp.u(100), 'U10-A', 'cup', 'Кубок 483', 0, 'active');
insert into tournament_fees (tournament_id, player_id, amount, paid) values (pg_temp.u(51), pg_temp.u(31), 40, false);
insert into tournament_payments (tournament_id, player_id, amount, paid_on) values (pg_temp.u(51), pg_temp.u(31), 40, '2026-03-01');
insert into matches (id, club_id, played_on, team, kind, tournament_id, lifecycle_status, starts_at) values (pg_temp.u(61), pg_temp.u(100), '2026-03-05', 'U10-A', 'game', pg_temp.u(51), 'published', now());
insert into match_players (match_id, player_id, played) values (pg_temp.u(61), pg_temp.u(31), true), (pg_temp.u(61), pg_temp.u(33), true);
insert into match_fees (match_id, player_id, amount, paid) values (pg_temp.u(61), pg_temp.u(33), 15, false);
insert into match_payments (match_id, player_id, amount, paid_on) values (pg_temp.u(61), pg_temp.u(33), 15, '2026-03-05');
insert into extra_sessions (id, club_id, starts_on, amount, capacity, targeted) values (pg_temp.u(71), pg_temp.u(100), '2026-03-10', 30, 9, true);
insert into extra_session_groups (session_id, group_id) values (pg_temp.u(71), pg_temp.u(21));
insert into extra_session_players (session_id, player_id) values (pg_temp.u(71), pg_temp.u(32));
insert into individual_sessions (id, club_id, external_id, starts_at, goalkeepers) values (pg_temp.u(72), pg_temp.u(100), 'i483', now() + interval '10 days', true);
insert into individual_bookings (session_id, player_id) values (pg_temp.u(72), pg_temp.u(31));
set local session_replication_role = origin;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(1), 'role', 'authenticated')::text, true);

-- последняя группа цифр id вместо всего uuid, чтобы ответы читались
create function pg_temp.s(x uuid) returns text language sql immutable as $$ select ltrim(right(x::text, 12), '0') $$;
create function pg_temp.ss(x uuid[]) returns text language sql immutable as $$ select string_agg(pg_temp.s(v), ',' order by v) from unnest(x) v $$;
-- calls: запрос, ожидаемый ответ и dep = функция опирается на еще не переведенную (подмену увидит та, а не наша)
create temp table calls(sig text, q text, want text, dep boolean default false);
insert into calls(sig, q, want) values
  ('booking_notify_enabled', 'public.booking_notify_enabled(pg_temp.u(100))', 'true'), ('booking_tg_kind', 'public.booking_tg_kind(pg_temp.u(72))', 'goalkeeper'), ('booking_tg_kind', 'public.booking_tg_kind(pg_temp.u(71))', 'extra'),
  ('camp_broadcast_participant_ids', 'pg_temp.ss(public.camp_broadcast_participant_ids(pg_temp.u(41), pg_temp.u(3)))', '31'), ('camp_broadcast_participant_ids', 'pg_temp.ss(public.camp_broadcast_participant_ids(pg_temp.u(41), pg_temp.u(6)))', null),
  ('camp_broadcast_player_ids', 'pg_temp.ss(public.camp_broadcast_player_ids(pg_temp.u(41), pg_temp.u(3)))', '31'),
  ('camp_document_is_current', '(select string_agg(public.camp_document_is_current(d)::text, '','' order by d.version) from public.camp_documents d where d.doc_id = pg_temp.u(47))', 'false,true'),
  ('camp_notify_enabled', 'public.camp_notify_enabled(pg_temp.u(100))', 'true'), ('camp_notify_enabled', 'public.camp_notify_enabled(pg_temp.u(200))', 'false'),
  ('camp_tariff_reprice_counts', 'public.camp_tariff_reprice_counts(pg_temp.u(40), 300, 280)', '{"manual": 1, "updated": 1, "overpaid": 1, "new_price": 280, "old_price": 300}'),
  ('champ_guest_eligible', '(select pg_temp.ss(array_agg(player_id)) from public.champ_guest_eligible(pg_temp.u(61)))', '33'), ('champ_guest_scope', 'public.champ_guest_scope(pg_temp.u(61), true)', 'true'),
  ('club_event_isolation_ok', 'public.club_event_isolation_ok()', 'false'),
  ('club_event_snapshot', '(select concat_ws('' '', s ->> ''name'', s ->> ''base_price'', jsonb_array_length(s -> ''group_ids'')) from public.club_event_snapshot(pg_temp.u(48)) s)', 'Праздник 20.00 1'),
  ('eq_bundle_setting', 'public.eq_bundle_setting(pg_temp.u(100), ''equip.discPct'')', '20'), ('eq_bundle_setting', 'public.eq_bundle_setting(pg_temp.u(200), ''equip.discPct'')', '15'),
  ('eq_number_taken', 'public.eq_number_taken(null, pg_temp.u(31), ''7'')', 'true'), ('eq_number_taken', 'public.eq_number_taken(null, pg_temp.u(31), ''8'')', 'false'),
  ('eq_price', 'public.eq_price(pg_temp.u(100), ''Форма 483'', ''2026-03-01'')::int', '90'),
  ('event_player_covered', 'public.event_player_covered(pg_temp.u(51), pg_temp.u(31))', 'true'), ('event_player_covered', 'public.event_player_covered(pg_temp.u(51), pg_temp.u(33))', 'false'),
  ('extra_eligible', 'public.extra_eligible(pg_temp.u(71), pg_temp.u(31))', 'true'), ('extra_eligible', 'public.extra_eligible(pg_temp.u(71), pg_temp.u(32))', 'true'),
  ('extra_recipients', '(select string_agg(pg_temp.s(user_id) || ''/'' || pg_temp.s(player_id), '','') from public.extra_recipients(pg_temp.u(71)))', '3/31'), ('extra_session_cap', 'public.extra_session_cap(pg_temp.u(71))', '9'),
  ('first_wave_has_booking', 'public.first_wave_has_booking(pg_temp.u(31), ''goalkeeper'')', 'true'), ('ind_price', 'public.ind_price(pg_temp.u(100), ''2026-03-05'')::int', '65'), ('ind_price', 'public.ind_price(pg_temp.u(200), ''2026-03-05'')::int', '50'),
  ('mp_paid', 'public.mp_paid(pg_temp.u(61), pg_temp.u(33))::int', '15'), ('tp_paid', 'public.tp_paid(pg_temp.u(51), pg_temp.u(31))::int', '40'),
  ('notify_direction_enabled', 'public.notify_direction_enabled(pg_temp.u(3), ''ind_sat'')', 'true'), ('notify_direction_enabled', 'public.notify_direction_enabled(pg_temp.u(3), ''ind_sun'')', 'false'), ('notify_pref_default', 'public.notify_pref_default(''extra'')', 'true'),
  ('player_added_day', 'public.player_added_day(pg_temp.u(31))', '2026-01-15'), ('player_added_month', 'public.player_added_month(pg_temp.u(31))', '2026-01-01'),
  ('player_paused_month', 'concat_ws('' '', public.player_paused_month(pg_temp.u(31), ''2026-02-01''), public.player_paused_month(pg_temp.u(31), ''2026-03-01''), public.player_paused_month(pg_temp.u(31), ''2026-04-01''))', 'f t f'),
  ('points_group_at', 'pg_temp.s(public.points_group_at(pg_temp.u(31), ''2026-01-20''))', '22'), ('points_group_at', 'pg_temp.s(public.points_group_at(pg_temp.u(31), ''2026-03-20''))', '21'),
  ('points_rules_for', '(public.points_rules_for(pg_temp.u(100), ''2026-03-01'')).comment', 'p483'),
  ('rsvp_fee_allowed', 'concat_ws('' '', public.rsvp_fee_allowed(''game'', pg_temp.u(51)), public.rsvp_fee_allowed(''game'', pg_temp.u(52)))', 'f t'), ('rule_for', '(public.rule_for(pg_temp.u(100), ''r483'', ''2026-03-01'')).points', '5'),
  ('sdc_notify_enabled', 'public.sdc_notify_enabled(pg_temp.u(100))', 'true'),
  ('sdc_recipients', '(select string_agg(pg_temp.s(user_id) || '' '' || names || '' '' || pg_temp.ss(pids), '';'') from public.sdc_recipients(pg_temp.u(21), ''2026-03-20''))', '3 Альфа Игрок 31'),
  ('service_payment_original', 'pg_temp.s((public.service_payment_original(''extra'', pg_temp.u(71), pg_temp.u(31))).id)', '82'),
  ('tariff_for', 'concat_ws('' '', public.tariff_for(pg_temp.u(100), pg_temp.u(21), ''2026-03-01'')::int, public.tariff_for(pg_temp.u(100), pg_temp.u(22), ''2026-03-01'')::int)', '170 200');
insert into calls values
  ('camp_broadcast_targets', '(select string_agg(pg_temp.s(user_id), '','' order by user_id) from public.camp_broadcast_targets(pg_temp.u(41), ''participants'', ''x''))', '3,4', true),
  ('camp_broadcast_unreachable', 'public.camp_broadcast_unreachable(pg_temp.u(41))', '1', true), ('camp_broadcast_unreachable_participants', 'public.camp_broadcast_unreachable_participants(pg_temp.u(41))', '1', true),
  ('debt_reminder_plan', '(select string_agg(concat_ws(''/'', coalesce(pg_temp.s(user_id), ''-''), pg_temp.ss(player_ids), channel, reason), '' '' order by pg_temp.ss(player_ids)) from public.debt_reminder_plan(pg_temp.u(100), date_trunc(''month'', public.tbilisi_day(''Asia/Tbilisi'', now()))::date))', '3/31/bot -/32/manual/no_access -/33/manual/no_parent', true),
  ('eq_bundle_run', 'public.eq_bundle_run(pg_temp.u(31), ''check'', false, null) is not distinct from public.eq_bundle_run(pg_temp.u(31), ''check'', false, null, null, null)', 'true', true),
  ('eq_bundle_run', 'public.eq_bundle_run(pg_temp.u(31), ''check'', false, null, null) is not distinct from public.eq_bundle_run(pg_temp.u(31), ''check'', false, null, null, null)', 'true', true);
create function pg_temp.answers(deps boolean) returns setof text language plpgsql as $$
declare r record; res text;
begin
  for r in select * from pg_temp.calls c where deps or not c.dep order by c.sig, c.q loop
    begin execute 'select (' || r.q || ')::text' into res; exception when others then res := sqlstate || ' ' || sqlerrm; end;
    return next r.sig || ' = ' || coalesce(res, '-');
  end loop;
end $$;
select is((select string_agg(distinct split_part(f.sig, '(', 1), ', ') from fns f where not exists (select 1 from calls c where c.sig = split_part(f.sig, '(', 1))),
  'club_event_log_add, event_fee_recalc, extra_log, match_fee_recalc, rsvp_log', 'П3: ответ проверен у всех функций, кроме пяти пишущих (они ниже)');

-- П4: пустые временные таблицы с именами всех настоящих, которые читают функции. Пишущие функции при этом пишут в настоящие.
do $$ declare t text; begin
  foreach t in array array['camp_documents', 'camp_participants', 'camp_payments', 'club_event_groups', 'club_event_log', 'club_events', 'club_settings', 'clubs', 'debt_reminder_recipients',
  'debt_reminders', 'equipment_catalog', 'equipment_orders', 'extra_activity', 'extra_session_groups', 'extra_session_players', 'extra_sessions', 'groups',
  'individual_bookings', 'individual_sessions', 'match_activity', 'match_fees', 'match_payments', 'match_players', 'matches', 'notification_prefs', 'player_group_history',
  'player_guardians', 'player_status_log', 'players', 'points_rule_versions', 'prices', 'rules', 'service_payments', 'tournament_fees', 'tournament_payments', 'tournaments',
  'users'] loop
    execute format('create temp table %I as select * from public.%I with no data', t, t);
  end loop;
end $$;
select results_eq('select * from pg_temp.answers(false)', $$select c.sig || ' = ' || coalesce(c.want, '-') from pg_temp.calls c where not c.dep order by c.sig, c.q$$, 'П4: временные таблицы не меняют ни одного ответа');
select public.club_event_log_add(pg_temp.u(48), 'created', null, '{"x": 1}'), public.extra_log(pg_temp.u(71), 'created', null), public.event_fee_recalc(pg_temp.u(51), pg_temp.u(31)), public.match_fee_recalc(pg_temp.u(61), pg_temp.u(33));
select public.rsvp_log(m, 'created', null) from public.matches m where m.id = pg_temp.u(61);
select is(concat_ws(' ', (select pg_temp.s(actor_id) || after::text from public.club_event_log where event_id = pg_temp.u(48) and action = 'created'), (select pg_temp.s(actor_id) || payload::text from public.extra_activity where session_id = pg_temp.u(71) and action = 'created'),
    (select pg_temp.s(actor_id) || payload::text || pg_temp.s(club_id) from public.match_activity where match_id = pg_temp.u(61) and action = 'created')), '1{"x": 1} 1{} 1{}100', 'П4: журналы пишутся в настоящие таблицы от имени вошедшего');
select is(concat_ws(' ', (select paid from public.tournament_fees where tournament_id = pg_temp.u(51) and player_id = pg_temp.u(31)), (select paid from public.match_fees where match_id = pg_temp.u(61) and player_id = pg_temp.u(33))), 't t', 'П4: отметка «оплачено» ставится в настоящих взносах');
do $$ declare t text; begin
  foreach t in array array['camp_documents', 'camp_participants', 'camp_payments', 'club_event_groups', 'club_event_log', 'club_events', 'club_settings', 'clubs', 'debt_reminder_recipients',
  'debt_reminders', 'equipment_catalog', 'equipment_orders', 'extra_activity', 'extra_session_groups', 'extra_session_players', 'extra_sessions', 'groups',
  'individual_bookings', 'individual_sessions', 'match_activity', 'match_fees', 'match_payments', 'match_players', 'matches', 'notification_prefs', 'player_group_history',
  'player_guardians', 'player_status_log', 'players', 'points_rule_versions', 'prices', 'rules', 'service_payments', 'tournament_fees', 'tournament_payments', 'tournaments',
  'users'] loop
    execute format('drop table pg_temp.%I', t);
  end loop;
end $$;

-- П3: те же ответы без подмены, вместе с функциями, которые опираются на еще не переведенные
select results_eq('select * from pg_temp.answers(true)', $$select c.sig || ' = ' || coalesce(c.want, '-') from pg_temp.calls c order by c.sig, c.q$$, 'П3: ответы прежние');
select * from finish();
rollback;
