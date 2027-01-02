-- pgTAP: #951, пятая пачка (0492): 57 функций триггеров на search_path = ''. Условия: docs/acceptance/security-951-batch5-0492.md (Т1–Т5).
-- Один сценарий записей в таблицы проходит дважды: обычно и при пустых временных таблицах с именами всех настоящих. Последствия должны совпасть полностью.
-- Фикстуры вымышленные. Считаются только строки сценария: в полном прогоне в базе остаются данные других тестов.
begin;
create extension if not exists pgtap;
select no_plan();
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0492-' || lpad(n::text, 12, '0'))::uuid $$;
create temp table t0492_fns(name text primary key);
insert into t0492_fns values
  ('attendance_own_visit_sync'), ('camp_change_log_write'), ('camp_notify_application'), ('camp_participants_log'), ('camp_participants_seat_guard'),
  ('camps_capacity_guard'), ('club_articles_stamp'), ('consent_doc_versions_guard'), ('consent_doc_versions_keep_open'), ('consent_doc_versions_no_delete'),
  ('consent_links_lock'), ('consent_mode_guard'), ('consent_on_link_delete'), ('consent_versions_lock'), ('eq_notify_each_order'), ('eq_paid_sync'),
  ('eq_sewing_lines_reset'), ('eq_sync_status_with_issues'), ('event_cancelled_guard'), ('fee_player_cascade_guard'), ('match_invitations_former_guard'),
  ('match_rating_trg_matches'), ('match_rating_trg_players'), ('match_revisions_log_match'), ('match_revisions_log_player'), ('notify_bonus'),
  ('notify_points_ledger'), ('parental_consent_event_guard'), ('parental_consent_state_guard'), ('player_delete_audit'), ('player_profiles_after_write'),
  ('player_profiles_before_write'), ('player_profiles_close_jersey'), ('player_profiles_create'), ('players_clear_jersey_on_team_change'),
  ('players_group_history_sync'), ('points_trg_extra'), ('points_trg_extra_row'), ('points_trg_group_session'), ('points_trg_group_session_row'),
  ('points_trg_individual'), ('points_trg_individual_row'), ('points_trg_match_players'), ('points_trg_matches'), ('points_trg_series_attendance'),
  ('points_trg_series_session'), ('points_trg_session_guest'), ('points_trg_start_changed'), ('rsvp_invitations_stage'), ('rsvp_matches_details_notify'),
  ('rsvp_matches_notify'), ('rsvp_notice_flush'), ('tournament_fee_delete_guard'), ('waitlist_trg_booked'), ('waitlist_trg_extra_session'), ('waitlist_trg_freed'),
  ('waitlist_trg_ind_session');

-- Т1 и Т2: режим, путь, права, набор триггеров; повторное применение на базе с правами Supabase по умолчанию ничего не меняет
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create temp table t0492_before as select p.oid, p.proacl::text as acl, md5(pg_get_functiondef(p.oid)) as def from t0492_fns f join pg_proc p on p.oid = to_regprocedure('public.' || f.name || '()');
create temp table t0492_triggers as select t.oid, pg_get_triggerdef(t.oid) as def from pg_trigger t join t0492_before b on b.oid = t.tgfoid;
\i db/migrations/0492_definer_triggers.sql
select is((select count(*)::int from t0492_before), 57, 'Т1: все 57 функций на месте');
select is((select string_agg(f.name, ', ' order by f.name) from t0492_fns f join pg_proc p on p.oid = to_regprocedure('public.' || f.name || '()') where not p.prosecdef or p.proconfig is distinct from array['search_path=""']),
  null, 'Т1: SECURITY DEFINER и пустой search_path у всех');
select is((select string_agg(p.proname, ', ' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.prorettype = 'trigger'::regtype and p.proconfig is distinct from array['search_path=""']),
  'payment_history_audit', 'Т1: прежний путь остается только у payment_history_audit: ее дословно сверяет payment_set_method (0410)');
select is((select md5(replace(p.prosrc, chr(13) || chr(10), chr(10))) || ' ' || p.proconfig::text from pg_proc p where p.oid = 'public.payment_history_audit()'::regprocedure),
  'b1529c2450a503cd990778cb8ce65d31 {search_path=public}', 'Т1: payment_history_audit не изменилась, исправление способа оплаты работает');
select is((select count(*)::int from t0492_before b join pg_proc p on p.oid = b.oid where p.proacl::text is distinct from b.acl or md5(pg_get_functiondef(p.oid)) <> b.def), 0, 'Т2: повторное применение не меняет ни права, ни тела');
select is((select string_agg(f.name || ':' || r, ', ' order by f.name, r) from t0492_fns f, unnest(array['anon', 'authenticated']) r where has_function_privilege(r, to_regprocedure('public.' || f.name || '()'), 'execute')),
  null, 'Т2: снаружи не вызывается ни одна');
select is((select count(*)::int from t0492_triggers b left join pg_trigger t on t.oid = b.oid where t.oid is null or pg_get_triggerdef(t.oid) <> b.def), 0, 'Т2: триггеры на таблицах прежние');
select is((select string_agg(f.name, ', ' order by f.name) from t0492_fns f where not exists (select 1 from pg_trigger t where t.tgfoid = to_regprocedure('public.' || f.name || '()') and not t.tgisinternal)),
  'notify_bonus', 'Т2: к таблицам не подключена только notify_bonus');

-- notify_bonus запускается на таблице теста
create table public.t0492_bonus(player_id uuid, source_type text, points int, occurred_on date, explanation text);
create trigger t0492_bonus after insert on public.t0492_bonus for each row execute function public.notify_bonus();

-- Не переведенные функции, которые вызывают эти триггеры, в сценарии тоже не видят временных таблиц: проверяются только наши 57.
do $$ declare r record; begin
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proconfig @> array['search_path=public'] and p.proname not in (select name from pg_temp.t0492_fns) loop
    execute format('alter function %s set search_path = public, pg_temp', r.f);
  end loop;
end $$;
set local search_path = public, pg_temp;

-- 1 админ, 3 и 4 родители, 5 гость; группы 21 и 22 разных команд
set local session_replication_role = replica;
insert into public.clubs (id, name) values (pg_temp.u(100), 'Клуб 492');
insert into public.club_profile (club_id, title, short_title, bot_username, time_zone) values (pg_temp.u(100), 'Клуб 492', '492', 'x492bot', 'Asia/Tbilisi') on conflict (club_id) do nothing;
insert into public.users (id, telegram_id, display_name, is_admin, club_id, notifications_enabled) values (pg_temp.u(1), 49201, 'Админ', true, pg_temp.u(100), true),
  (pg_temp.u(3), 49203, 'Родитель', false, pg_temp.u(100), true), (pg_temp.u(4), 49204, 'Второй', false, pg_temp.u(100), true), (pg_temp.u(5), 49205, 'Гость', false, pg_temp.u(100), true);
insert into public.groups (id, club_id, name, location, has_subscription) values (pg_temp.u(21), pg_temp.u(100), 'U10-A', 'Isani', true), (pg_temp.u(22), pg_temp.u(100), 'U11-A', 'Isani', true);
insert into public.players (id, club_id, full_name, status) values (pg_temp.u(36), pg_temp.u(100), 'Без группы', 'active');
insert into public.player_profiles (player_id) values (pg_temp.u(36));
insert into public.club_settings (club_id, key, value, scope) values (pg_temp.u(100), 'camps.notify', 'on', ''), (pg_temp.u(100), 'booking.notify', 'on', ''), (pg_temp.u(100), 'equipment.notify_each', 'on', ''), (pg_temp.u(100), 'points_start', '2026-01-01', '');
insert into public.points_rule_versions (club_id, effective_from, params, comment) values (pg_temp.u(100), '2026-01-01', '{"enabled": {"training": true, "individual": true, "extra": true, "match": true}, "training": {"group": 1, "moved_group": 1, "extra": 1}, "match": {"model": "rating", "best": 1}}', 'p492');
insert into public.tournaments (id, club_id, team, kind, name, fee, status) values (pg_temp.u(51), pg_temp.u(100), 'U10-A', 'championship', 'Турнир', 40, 'active'), (pg_temp.u(52), pg_temp.u(100), 'U10-A', 'cup', 'Отменен', 40, 'cancelled');
insert into public.equipment_sewing_batches (id, club_id, created_by, request_id, qty) values (pg_temp.u(80), pg_temp.u(100), pg_temp.u(1), pg_temp.u(79), 1);
set local session_replication_role = origin;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(1), 'role', 'authenticated')::text, true);

create temp table t0492_steps(n int generated always as identity, name text, q text);
insert into t0492_steps(name, q) values
  ('игроки', $q$insert into public.players (id, club_id, group_id, full_name, birth_date, status, joined_on) values (pg_temp.u(31), pg_temp.u(100), pg_temp.u(21), 'Альфа Игрок', '2016-05-05', 'active', '2026-01-15'), (pg_temp.u(32), pg_temp.u(100), pg_temp.u(21), 'Бета Игрок', '2016-06-06', 'active', '2026-01-15'), (pg_temp.u(33), pg_temp.u(100), pg_temp.u(21), 'Гамма Игрок', '2016-07-07', 'active', '2026-01-15'), (pg_temp.u(34), pg_temp.u(100), pg_temp.u(21), 'Дельта Игрок', '2016-08-08', 'inactive', '2026-01-15'), (pg_temp.u(35), pg_temp.u(100), pg_temp.u(21), 'Визит Игрок', '2016-09-09', 'active', '2026-01-15')$q$),
  ('игрок по визитам', $q$update public.players set pay_mode = 'per_visit', pay_mode_from = '2026-01-01' where id = pg_temp.u(35)$q$),
  ('родители', $q$insert into public.player_guardians (player_id, user_id, consent_version, consent_given_at) values (pg_temp.u(31), pg_temp.u(3), 'v1', now()), (pg_temp.u(32), pg_temp.u(4), 'v1', now())$q$),
  ('профиль: имя и номер', $q$update public.player_profiles set first_name = ' Альфа ', last_name = 'Игроков', primary_position = 'GK', jersey_number = 7 where player_id = pg_temp.u(31)$q$),
  ('профиль: новый номер', $q$update public.player_profiles set first_name = 'Альфред', jersey_number = 8 where player_id = pg_temp.u(31)$q$),
  ('профиль: номер без команды', $q$update public.player_profiles set jersey_number = 5 where player_id = pg_temp.u(36)$q$),
  ('перевод в другую группу', $q$update public.players set group_id = pg_temp.u(22) where id = pg_temp.u(31)$q$),
  ('второй перевод другим днем', $q$update public.player_group_history set valid_from = '2026-02-01' where player_id = pg_temp.u(32)$q$),
  ('перевод с историей', $q$update public.players set group_id = pg_temp.u(22) where id = pg_temp.u(32)$q$),
  ('удаление профиля', $q$update public.player_profiles set jersey_number = 9 where player_id = pg_temp.u(33); delete from public.player_profiles where player_id = pg_temp.u(33)$q$),
  ('удаление игрока', $q$delete from public.players where id = pg_temp.u(36)$q$),
  ('сбор', $q$insert into public.camps (id, club_id, name, starts_on, ends_on, location, slug, active, capacity) values (pg_temp.u(41), pg_temp.u(100), 'Сбор', current_date + 5, current_date + 15, 'Isani', 'camp-0492', true, 2)$q$),
  ('сбор: правка', $q$update public.camps set location = 'Surami' where id = pg_temp.u(41)$q$),
  ('тарифы', $q$insert into public.camp_tariffs (id, camp_id, name, price) values (pg_temp.u(40), pg_temp.u(41), 'Полный', 300), (pg_temp.u(49), pg_temp.u(41), 'Лишний', 100); update public.camp_tariffs set price = 280 where id = pg_temp.u(40); delete from public.camp_tariffs where id = pg_temp.u(49)$q$),
  ('участники', $q$insert into public.camp_participants (id, camp_id, player_id, amount, status, tariff_id) values (pg_temp.u(42), pg_temp.u(41), pg_temp.u(31), 280, 'registered', pg_temp.u(40)), (pg_temp.u(43), pg_temp.u(41), pg_temp.u(32), 280, 'registered', pg_temp.u(40))$q$),
  ('сбор: мест нет', $q$insert into public.camp_participants (id, camp_id, player_id, amount, status) values (pg_temp.u(44), pg_temp.u(41), pg_temp.u(33), 280, 'registered')$q$),
  ('сбор: мест меньше записанных', $q$update public.camps set capacity = 1 where id = pg_temp.u(41)$q$),
  ('сбор: мест больше', $q$update public.camps set capacity = 3 where id = pg_temp.u(41)$q$),
  ('сбор: оплата и отмена', $q$insert into public.camp_payments (id, camp_id, participant_id, player_id, amount, paid_on, kind, method) values (pg_temp.u(45), pg_temp.u(41), pg_temp.u(42), pg_temp.u(31), 100, '2026-03-01', 'payment', 'Наличные'); update public.camp_participants set status = 'cancelled' where id = pg_temp.u(42)$q$),
  ('сбор: правка оплаты', $q$update public.camp_payments set method = 'Перевод' where id = pg_temp.u(45)$q$),
  ('заявка на сбор', $q$insert into public.camp_applications (id, camp_id, owner_user_id, child_name, child_birth, parent_name, parent_phone, tariff_id) values (pg_temp.u(46), pg_temp.u(41), pg_temp.u(5), 'Гость', '2016-01-01', 'Мама', '+995 555', pg_temp.u(40))$q$),
  ('заявка: решение', $q$update public.camp_applications set status = 'approved', decision_note = 'Ждем' where id = pg_temp.u(46)$q$),
  ('статья', $q$insert into public.club_articles (id, club_id, title, body, audience, status, author_name) values (pg_temp.u(47), pg_temp.u(100), 'Статья', 'Текст', 'both', 'draft', 'подделка')$q$),
  ('статья: публикация', $q$update public.club_articles set status = 'published', author_name = 'подделка' where id = pg_temp.u(47)$q$),
  ('согласие: версия закрыта раньше срока', $q$insert into public.consent_doc_versions (id, consent_type, version, effective_from, accepting) values (pg_temp.u(39), 'data_processing', 'x492', now() + interval '2 days', false)$q$),
  ('согласие: версия', $q$insert into public.consent_doc_versions (id, consent_type, version, effective_from, accepting) values (pg_temp.u(38), 'data_processing', 't492', now(), true)$q$),
  ('согласие: версию не закрыть', $q$update public.consent_doc_versions set accepting = false where id = pg_temp.u(38)$q$),
  ('согласие: принято', $q$select public.consent_record(pg_temp.u(3), pg_temp.u(31), 'data_processing', 'granted', pg_temp.u(38), 'app', pg_temp.u(3))$q$),
  ('согласие: версия уже подтверждена', $q$update public.consent_doc_versions set version = 'y492' where id = pg_temp.u(38)$q$),
  ('согласие: текст поздно', $q$update public.consent_doc_versions set text_ref = 'z' where id = pg_temp.u(38)$q$),
  ('согласие: версию не удалить', $q$delete from public.consent_doc_versions where id = pg_temp.u(38)$q$),
  ('согласие: чужая версия', $q$insert into public.parental_consent_events (parent_user_id, player_id, consent_type, version_id, event, source) values (pg_temp.u(3), pg_temp.u(31), 'media_publication', pg_temp.u(38), 'granted', 'app')$q$),
  ('согласие: без связи', $q$insert into public.parental_consents (parent_user_id, player_id, consent_type) values (pg_temp.u(5), pg_temp.u(31), 'data_processing')$q$),
  ('согласие: состояние без события', $q$update public.parental_consents set status = 'revoked', revoked_at = now() where parent_user_id = pg_temp.u(3)$q$),
  ('согласие: чужое событие', $q$insert into public.parental_consents (parent_user_id, player_id, consent_type, status, version_id, granted_at, last_event_id) select pg_temp.u(4), pg_temp.u(32), 'data_processing', 'granted', version_id, occurred_at, id from public.parental_consent_events where parent_user_id = pg_temp.u(3)$q$),
  ('настройка согласий', $q$insert into public.club_settings (club_id, key, value, scope) values (pg_temp.u(100), 'consent.mode', 'all', '')$q$),
  ('заказ родителя', $q$insert into public.equipment_orders (id, club_id, player_id, ordered_on, status, source, created_by, total) values (pg_temp.u(81), pg_temp.u(100), pg_temp.u(31), '2026-03-01', 'ready', 'parent', pg_temp.u(3), 90); insert into public.equipment_order_lines (id, order_id, kit, size, quantity, unit_price, sewing_batch_id) values (pg_temp.u(82), pg_temp.u(81), 'Форма', '128', 1, 90, pg_temp.u(80))$q$),
  ('заказ: пошив сброшен', $q$update public.equipment_order_lines set size = '134' where id = pg_temp.u(82)$q$),
  ('заказ: оплата', $q$insert into public.service_payments (id, kind, ref_id, player_id, amount, paid_on, op, method) values (pg_temp.u(83), 'equipment', pg_temp.u(81), pg_temp.u(31), 40, '2026-03-01', 'payment', 'Наличные')$q$),
  ('заказ: оплата без заказа', $q$insert into public.service_payments (kind, ref_id, player_id, amount, paid_on, op) values ('equipment', pg_temp.u(99), pg_temp.u(31), 40, '2026-03-01', 'payment')$q$),
  ('заказ: правка оплаты', $q$update public.service_payments set method = 'Перевод' where id = pg_temp.u(83)$q$),
  ('заказ: выдан', $q$insert into public.equipment_issues (order_id, kit, issued_on) values (pg_temp.u(81), 'Форма', '2026-03-02')$q$),
  ('заказ: выдача снята', $q$delete from public.equipment_issues where order_id = pg_temp.u(81)$q$),
  ('турнир: взносы', $q$insert into public.tournament_fees (tournament_id, player_id, amount) values (pg_temp.u(51), pg_temp.u(31), 40), (pg_temp.u(51), pg_temp.u(32), 40); insert into public.tournament_payments (id, tournament_id, player_id, amount, paid_on, method) values (pg_temp.u(53), pg_temp.u(51), pg_temp.u(31), 40, '2026-03-01', 'Наличные')$q$),
  ('турнир: правка оплаты', $q$update public.tournament_payments set method = 'Перевод' where id = pg_temp.u(53)$q$),
  ('турнир: оплаченный взнос не удалить', $q$delete from public.tournament_fees where tournament_id = pg_temp.u(51) and player_id = pg_temp.u(31)$q$),
  ('турнир: взнос без оплаты удаляется', $q$delete from public.tournament_fees where tournament_id = pg_temp.u(51) and player_id = pg_temp.u(32)$q$),
  ('турнир отменен: взнос', $q$insert into public.tournament_fees (tournament_id, player_id, amount) values (pg_temp.u(52), pg_temp.u(31), 40)$q$),
  ('турнир отменен: оплата', $q$insert into public.tournament_payments (tournament_id, player_id, amount, paid_on) values (pg_temp.u(52), pg_temp.u(31), 40, '2026-03-01')$q$),
  ('турнир отменен: матч', $q$insert into public.matches (id, club_id, played_on, team, kind, tournament_id) values (pg_temp.u(69), pg_temp.u(100), '2026-03-05', 'U10-A', 'game', pg_temp.u(52))$q$),
  ('матч', $q$insert into public.matches (id, club_id, played_on, team, opponent, kind, goals_for, goals_against) values (pg_temp.u(61), pg_temp.u(100), public.tbilisi_day('Asia/Tbilisi', now()) - 1, 'U10-A', 'Соперник', 'friendly', 2, 1); insert into public.match_players (match_id, player_id, played, goals, best, performance_rating) values (pg_temp.u(61), pg_temp.u(31), true, 2, true, 5), (pg_temp.u(61), pg_temp.u(32), true, 0, false, 3)$q$),
  ('матч: без оценки', $q$update public.match_players set performance_rating = null where match_id = pg_temp.u(61) and player_id = pg_temp.u(32)$q$),
  ('матч: счет без лучшего', $q$update public.match_players set best = false where match_id = pg_temp.u(61); update public.matches set goals_for = 3 where id = pg_temp.u(61)$q$),
  ('матч: правка счета', $q$update public.matches set goals_for = 4 where id = pg_temp.u(61)$q$),
  ('матч: правка оценки и удаление игрока', $q$update public.match_players set performance_rating = 4 where match_id = pg_temp.u(61) and player_id = pg_temp.u(31); delete from public.match_players where match_id = pg_temp.u(61) and player_id = pg_temp.u(32)$q$),
  ('матч: взнос', $q$insert into public.match_fees (match_id, player_id, amount) values (pg_temp.u(61), pg_temp.u(31), 15), (pg_temp.u(61), pg_temp.u(33), 15); insert into public.match_payments (id, match_id, player_id, amount, paid_on, method) values (pg_temp.u(62), pg_temp.u(61), pg_temp.u(31), 15, '2026-03-05', 'Наличные')$q$),
  ('матч: правка оплаты', $q$update public.match_payments set method = 'Перевод' where id = pg_temp.u(62)$q$),
  ('матч: удаление взноса', $q$delete from public.match_fees where match_id = pg_temp.u(61) and player_id = pg_temp.u(33)$q$),
  ('игрок со взносом не удаляется', $q$insert into public.match_fees (match_id, player_id, amount) values (pg_temp.u(61), pg_temp.u(33), 15); delete from public.players where id = pg_temp.u(33)$q$),
  ('приглашения', $q$insert into public.matches (id, club_id, played_on, team, opponent, kind, lifecycle_status, starts_at, venue) values (pg_temp.u(63), pg_temp.u(100), current_date + 10, 'U10-A', 'Гости', 'friendly', 'draft', now() + interval '10 days', 'Парк'); insert into public.match_invitations (id, match_id, club_id, player_id) values (pg_temp.u(64), pg_temp.u(63), pg_temp.u(100), pg_temp.u(31)), (pg_temp.u(65), pg_temp.u(63), pg_temp.u(100), pg_temp.u(32))$q$),
  ('приглашения: бывший игрок', $q$insert into public.match_invitations (match_id, club_id, player_id) values (pg_temp.u(63), pg_temp.u(100), pg_temp.u(34))$q$),
  ('приглашения: публикация', $q$update public.matches set lifecycle_status = 'published', published_at = now() where id = pg_temp.u(63)$q$),
  ('приглашения: новые данные', $q$update public.matches set opponent = 'Другие', venue = null, address = 'Улица', notes = 'Форма синяя' where id = pg_temp.u(63)$q$),
  ('приглашения: перенос', $q$update public.matches set starts_at = starts_at + interval '1 day', rescheduled_count = 1 where id = pg_temp.u(63)$q$),
  ('приглашения: игрок убран', $q$update public.match_invitations set status = 'removed', removed_at = now() where id = pg_temp.u(65)$q$),
  ('приглашения: игрок снова приглашен', $q$update public.match_invitations set status = 'invited', removed_at = null where id = pg_temp.u(65)$q$),
  ('приглашения: отмена', $q$update public.matches set lifecycle_status = 'cancelled', cancelled_at = now(), cancel_reason = 'Дождь' where id = pg_temp.u(63)$q$),
  ('матч: удаление', $q$insert into public.matches (id, club_id, played_on, team, kind) values (pg_temp.u(66), pg_temp.u(100), '2026-03-06', 'U10-A', 'friendly'); delete from public.matches where id = pg_temp.u(66)$q$),
  ('занятие и отметки', $q$insert into public.sessions (id, group_id, starts_at, kind) values (pg_temp.u(71), pg_temp.u(21), '2026-03-10 12:00+04', 'training'), (pg_temp.u(72), pg_temp.u(21), '2026-03-12 12:00+04', 'training'); insert into public.attendance (session_id, player_id, status) values (pg_temp.u(71), pg_temp.u(33), 'present'), (pg_temp.u(71), pg_temp.u(35), 'present'), (pg_temp.u(72), pg_temp.u(35), 'present'), (pg_temp.u(72), pg_temp.u(33), 'present')$q$),
  ('отметка снята', $q$update public.attendance set status = 'absent' where session_id = pg_temp.u(71) and player_id = pg_temp.u(35)$q$),
  ('отметка удалена', $q$delete from public.attendance where session_id = pg_temp.u(72) and player_id = pg_temp.u(33)$q$),
  ('оплаченный визит не снимается', $q$update public.own_visits set paid = true, paid_amount = 20, method = 'Наличные' where session_id = pg_temp.u(72); update public.attendance set status = 'absent' where session_id = pg_temp.u(72) and player_id = pg_temp.u(35)$q$),
  ('занятие перенесено', $q$update public.sessions set starts_at = '2026-03-11 12:00+04' where id = pg_temp.u(71)$q$),
  ('разовое посещение', $q$insert into public.session_guests (session_id, player_id, amount) values (pg_temp.u(71), pg_temp.u(31), 15), (pg_temp.u(71), pg_temp.u(32), 15); delete from public.session_guests where session_id = pg_temp.u(71) and player_id = pg_temp.u(32)$q$),
  ('индивидуальное: очередь', $q$insert into public.individual_sessions (id, club_id, external_id, starts_at, goalkeepers, capacity) values (pg_temp.u(73), pg_temp.u(100), 'i492', (current_date + 10) + time '12:00', true, 1); insert into public.booking_waitlist (club_id, kind, session_id, player_id, user_id) values (pg_temp.u(100), 'goalkeeper', pg_temp.u(73), pg_temp.u(31), pg_temp.u(3)), (pg_temp.u(100), 'goalkeeper', pg_temp.u(73), pg_temp.u(32), pg_temp.u(4))$q$),
  ('индивидуальное: запись', $q$insert into public.individual_bookings (session_id, player_id, amount) values (pg_temp.u(73), pg_temp.u(31), 50)$q$),
  ('индивидуальное: перенос', $q$update public.individual_sessions set starts_at = (current_date + 11) + time '12:00' where id = pg_temp.u(73)$q$),
  ('индивидуальное: больше мест', $q$update public.individual_sessions set capacity = 2 where id = pg_temp.u(73)$q$),
  ('индивидуальное: отметка', $q$update public.individual_bookings set attended = true where session_id = pg_temp.u(73)$q$),
  ('индивидуальное: место освободилось', $q$delete from public.individual_bookings where session_id = pg_temp.u(73)$q$),
  ('индивидуальное: удаление', $q$delete from public.individual_sessions where id = pg_temp.u(73)$q$),
  ('дополнительная: очередь', $q$insert into public.extra_sessions (id, club_id, starts_on, starts_time, amount, capacity) values (pg_temp.u(74), pg_temp.u(100), current_date + 10, '12:00', 30, 1), (pg_temp.u(75), pg_temp.u(100), current_date + 10, '15:00', 30, 1); insert into public.booking_waitlist (club_id, kind, session_id, player_id, user_id) values (pg_temp.u(100), 'extra', pg_temp.u(74), pg_temp.u(31), pg_temp.u(3)), (pg_temp.u(100), 'extra', pg_temp.u(74), pg_temp.u(32), pg_temp.u(4)), (pg_temp.u(100), 'extra', pg_temp.u(75), pg_temp.u(32), pg_temp.u(4))$q$),
  ('дополнительная: запись', $q$insert into public.extra_bookings (session_id, player_id) values (pg_temp.u(74), pg_temp.u(31))$q$),
  ('дополнительная: перенос', $q$update public.extra_sessions set starts_on = current_date + 11 where id = pg_temp.u(74)$q$),
  ('дополнительная: больше мест', $q$update public.extra_sessions set capacity = 2 where id = pg_temp.u(74)$q$),
  ('дополнительная: отметка', $q$update public.extra_bookings set attended = true where session_id = pg_temp.u(74)$q$),
  ('дополнительная: место освободилось', $q$delete from public.extra_bookings where session_id = pg_temp.u(74)$q$),
  ('дополнительная: отмена и удаление', $q$update public.extra_sessions set cancelled_at = now() where id = pg_temp.u(74); delete from public.extra_sessions where id = pg_temp.u(75)$q$),
  ('оплата абонемента', $q$insert into public.payments (id, player_id, amount, paid_on, method, for_month) values (pg_temp.u(91), pg_temp.u(31), 165, '2026-03-01', 'Наличные', '2026-03-01')$q$),
  ('оплата абонемента: правка', $q$update public.payments set method = 'Перевод' where id = pg_temp.u(91)$q$),
  ('баллы вручную', $q$insert into public.points_ledger (club_id, player_id, group_id, event_date, source_type, source_id, reason_code, points, components) values (pg_temp.u(100), pg_temp.u(31), pg_temp.u(22), public.tbilisi_day('Asia/Tbilisi', now()), 'manual', pg_temp.u(92), 'manual', 2, '{"note": "за старание"}')$q$),
  ('баллы: прежний способ', $q$insert into public.t0492_bonus values (pg_temp.u(31), 'coach', 1, current_date, 'молодец')$q$),
  ('старт баллов', $q$update public.club_settings set value = '2026-02-01' where club_id = pg_temp.u(100) and key = 'points_start'$q$),
  ('согласие: связь удалена', $q$delete from public.player_guardians where player_id = pg_temp.u(31) and user_id = pg_temp.u(3)$q$);

-- run: сценарий в откатываемом блоке; возвращает отказы по шагам и содержимое всех таблиц базы (случайные id и время заменены)
create temp table t0492_result(mode text, kind text, key text, body text);
create function pg_temp.run(m text) returns void language plpgsql as $$
declare s record; t record; x text; res jsonb := '[]'; part jsonb;
begin
  begin
    for s in select * from pg_temp.t0492_steps order by n loop
      begin
        set constraints all deferred;
        execute s.q;
        set constraints all immediate;
      exception when others then
        res := res || jsonb_build_array(jsonb_build_array('refused', s.name, sqlstate || ' ' || sqlerrm));
      end;
    end loop;
    for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1 loop
      execute format($f$ select jsonb_agg(jsonb_build_array('row', %L, b) order by b) from (select
        regexp_replace(regexp_replace(regexp_replace(to_jsonb(r)::text, '(?!00000000-0000-0000-0492-)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', 'ID', 'g'),
          '"\d{4}-\d\d-\d\dT[^"]*"', '"T"', 'g'), '"(id|seq|txid|last_event_id|revision)": \d+', '"\1": N', 'g') as b from public.%I r) z $f$, t.relname, t.relname) into part;
      res := res || coalesce(part, '[]');
    end loop;
    raise exception using errcode = 'ZZ492', message = res::text;
  exception when sqlstate 'ZZ492' then get stacked diagnostics x = message_text;
  end;
  insert into pg_temp.t0492_result select m, e ->> 0, e ->> 1, e ->> 2 from jsonb_array_elements(x::jsonb) e;
end $$;

-- Т4: пустые временные таблицы с именами всех настоящих таблиц схемы public. Этот прогон идет первым: план запроса, собранный до появления временной таблицы,
-- база не пересматривает, и подмена осталась бы незамеченной.
do $$ declare t text; begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1 loop
    execute format('create temp table %I as select * from public.%I with no data', t, t);
  end loop;
end $$;
select pg_temp.run('shadow');
do $$ declare t text; begin
  for t in select c.relname from pg_class c where c.relnamespace = pg_my_temp_schema() and c.relkind = 'r' and to_regclass('public.' || quote_ident(c.relname)) is not null loop
    execute format('drop table pg_temp.%I', t);
  end loop;
end $$;

set local track_functions = 'all';
create temp table t0492_calls as select f.name, coalesce(pg_stat_get_xact_function_calls(to_regprocedure('public.' || f.name || '()')), 0) as n from t0492_fns f;
select pg_temp.run('plain');
select is((select string_agg(f.name, ', ' order by f.name) from t0492_calls f where coalesce(pg_stat_get_xact_function_calls(to_regprocedure('public.' || f.name || '()')), 0) = f.n),
  'consent_doc_versions_no_delete', 'Т3: сценарий запускает все функции (consent_doc_versions_no_delete всегда отказывает, такие вызовы счетчик не видит: ее отказ в списке ниже)');
select is((select string_agg(key || ': ' || body, E'\n' order by s.n) from t0492_result r join t0492_steps s on s.name = r.key where r.mode = 'plain' and r.kind = 'refused'),
  concat_ws(E'\n',
    'профиль: номер без команды: 22023 jersey number is available only for a team group',
    'сбор: мест нет: 22023 camp full',
    'сбор: мест меньше записанных: 22023 capacity below registered',
    'согласие: версия закрыта раньше срока: 23514 a consent version that is not in force yet must stay open for confirmations',
    'согласие: версию не закрыть: 23514 the current consent version must stay open for confirmations',
    'согласие: версия уже подтверждена: 42501 consent version is immutable (only accepting can change after the first confirmation)',
    'согласие: текст поздно: 42501 consent version is immutable (text_ref is set once, before the first confirmation)',
    'согласие: версию не удалить: 42501 consent versions cannot be deleted',
    'согласие: чужая версия: 23503 version belongs to another consent type',
    'согласие: без связи: 23503 no guardian link for this parent and child',
    'согласие: состояние без события: 23514 state changes require a new history event',
    'согласие: чужое событие: 23514 state must follow the latest own history event',
    'настройка согласий: 42501 consent.mode is changed by the database owner only',
    'турнир: оплаченный взнос не удалить: P0001 fee already paid',
    'турнир отменен: взнос: P0001 event cancelled',
    'турнир отменен: оплата: P0001 event cancelled',
    'турнир отменен: матч: P0001 event cancelled',
    'матч: без оценки: 23514 ratings incomplete',
    'матч: счет без лучшего: 23514 best player required',
    'игрок со взносом не удаляется: P0001 player fees are kept',
    'приглашения: бывший игрок: 22023 player not active',
    'оплаченный визит не снимается: 22023 visit paid'), 'Т3: отказы прежние');
select is((select string_agg(t || '=' || c, ' ' order by t) from (select key as t, count(*) as c from t0492_result where mode = 'plain' and kind = 'row' and body like '%00000000-0000-0000-0492-%'
    and key in ('audit_log', 'camp_change_log', 'camp_participant_events', 'equipment_order_status_history', 'match_revisions', 'notifications', 'own_visits', 'parental_consent_events', 'player_group_history',
                'player_jersey_history', 'player_profile_history', 'points_ledger', 'booking_waitlist') group by key) z),
  'audit_log=7 camp_change_log=7 camp_participant_events=3 equipment_order_status_history=2 match_revisions=10 notifications=23 own_visits=1 parental_consent_events=2 player_group_history=7 player_jersey_history=3 player_profile_history=4 points_ledger=12', 'Т3: журналы и последствия в прежнем объеме');
select is((select string_agg(k || '=' || c, ' ' order by k) from (select body::jsonb ->> 'kind' as k, count(*) as c from t0492_result where mode = 'plain' and key = 'notifications' and body like '%00000000-0000-0000-0492-%' group by 1) z),
  'bonus=4 camp_application=1 camp_application_decision=1 eq_order=1 rsvp_cancel=2 rsvp_invite=3 rsvp_removed=1 rsvp_reschedule=2 rsvp_update=2 waitlist_moved=2 waitlist_offer=4', 'Т3: сообщения прежние');
select is((select string_agg(concat_ws(' ', right(b ->> 'player_id', 2), b ->> 'source_type', b ->> 'points', b ->> 'status'), ', ' order by b ->> 'player_id', b ->> 'source_type', b ->> 'points', b ->> 'status')
    from (select body::jsonb as b from t0492_result where mode = 'plain' and key = 'points_ledger' and body like '%00000000-0000-0000-0492-%') z), '31 extra 1 cancelled, 31 group_session 1 active, 31 manual 2 active, 31 match 5 active, 31 match 6 superseded, 32 group_session 1 cancelled, 32 match 3 cancelled, 33 group_session 1 active, 33 group_session 1 cancelled, 33 group_session 1 superseded, 35 group_session 1 active, 35 group_session 1 cancelled', 'Т3: баллы прежние');

select is((select string_agg(d, E'\n') from (select distinct left(mode || ' ' || kind || ' ' || key || ': ' || body, 300) as d from (
    (select 'plain' as mode, kind, key, body from t0492_result where mode = 'plain' except all select 'plain', kind, key, body from t0492_result where mode = 'shadow')
    union all (select 'shadow', kind, key, body from t0492_result where mode = 'shadow' except all select 'shadow', kind, key, body from t0492_result where mode = 'plain')) a order by 1 limit 15) z),
  null, 'Т4: временные таблицы не меняют ни одного последствия');
select * from finish();
rollback;
