-- 0363 #1236 этап 3а: основа изоляции клубов (docs/CLUB_ISOLATION_BASE_ACCEPTANCE.md, обзор docs/CLUB_ISOLATION_AUDIT.md).
-- Прямой доступ authenticated к таблицам ограничивается клубом пользователя ограничивающей (restrictive) политикой
-- club_isolation: она складывается по И со всеми прежними разрешающими политиками. security definer-функции RLS
-- обходят и исправляются следующими пакетами (3б+). Kickstart (один клуб) поведения не замечает.

-- И1. Клуб вошедшего пользователя (тот же смысл, что club_event_current_club(): свой клуб, пока клуб один — он).
create or replace function public.my_club()
returns uuid language sql stable security definer set search_path = ''
as $$ select public.club_event_current_club() $$;
revoke all on function public.my_club() from public, anon;
grant execute on function public.my_club() to authenticated, service_role;

-- И2. Администратор именно этого клуба (для пакетов 3б+).
create or replace function public.is_admin_of(c uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select c is not null and c = public.my_club() and public.is_admin() $$;
revoke all on function public.is_admin_of(uuid) from public, anon;
grant execute on function public.is_admin_of(uuid) to authenticated, service_role;

-- И3. Клуб родительской строки без RLS (security definer: без рекурсии политик и без лишних проверок прав родителя).
create or replace function public.club_of_player(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.players t where t.id = x $$;
revoke all on function public.club_of_player(uuid) from public, anon;
grant execute on function public.club_of_player(uuid) to authenticated, service_role;
create or replace function public.club_of_group(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.groups t where t.id = x $$;
revoke all on function public.club_of_group(uuid) from public, anon;
grant execute on function public.club_of_group(uuid) to authenticated, service_role;
create or replace function public.club_of_camp(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.camps t where t.id = x $$;
revoke all on function public.club_of_camp(uuid) from public, anon;
grant execute on function public.club_of_camp(uuid) to authenticated, service_role;
create or replace function public.club_of_event(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.club_events t where t.id = x $$;
revoke all on function public.club_of_event(uuid) from public, anon;
grant execute on function public.club_of_event(uuid) to authenticated, service_role;
create or replace function public.club_of_extra_session(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.extra_sessions t where t.id = x $$;
revoke all on function public.club_of_extra_session(uuid) from public, anon;
grant execute on function public.club_of_extra_session(uuid) to authenticated, service_role;
create or replace function public.club_of_ind_session(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.individual_sessions t where t.id = x $$;
revoke all on function public.club_of_ind_session(uuid) from public, anon;
grant execute on function public.club_of_ind_session(uuid) to authenticated, service_role;
create or replace function public.club_of_ind_template(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.individual_templates t where t.id = x $$;
revoke all on function public.club_of_ind_template(uuid) from public, anon;
grant execute on function public.club_of_ind_template(uuid) to authenticated, service_role;
create or replace function public.club_of_match(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.matches t where t.id = x $$;
revoke all on function public.club_of_match(uuid) from public, anon;
grant execute on function public.club_of_match(uuid) to authenticated, service_role;
create or replace function public.club_of_order(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.equipment_orders t where t.id = x $$;
revoke all on function public.club_of_order(uuid) from public, anon;
grant execute on function public.club_of_order(uuid) to authenticated, service_role;
create or replace function public.club_of_tournament(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.tournaments t where t.id = x $$;
revoke all on function public.club_of_tournament(uuid) from public, anon;
grant execute on function public.club_of_tournament(uuid) to authenticated, service_role;
create or replace function public.club_of_points_ledger(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.points_ledger t where t.id = x $$;
revoke all on function public.club_of_points_ledger(uuid) from public, anon;
grant execute on function public.club_of_points_ledger(uuid) to authenticated, service_role;
create or replace function public.club_of_user(x uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select t.club_id from public.users t where t.id = x $$;
revoke all on function public.club_of_user(uuid) from public, anon;
grant execute on function public.club_of_user(uuid) to authenticated, service_role;

-- Клуб записи журнала: объект записи (клуб, игрок, матч, группа, сбор, мероприятие, пользователь), иначе клуб автора.
-- Записи настроек клуба хранятся без автора (entity_id = клуб), поэтому одного автора недостаточно.
create or replace function public.club_of_audit(e uuid, actor uuid)
returns uuid language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select c.id from public.clubs c where c.id = e),
    public.club_of_player(e), public.club_of_match(e), public.club_of_group(e), public.club_of_camp(e),
    public.club_of_event(e), public.club_of_user(e), public.club_of_user(actor))
$$;
revoke all on function public.club_of_audit(uuid, uuid) from public, anon;
grant execute on function public.club_of_audit(uuid, uuid) to authenticated, service_role;

-- И5. Новый пользователь без клуба получает единственный клуб базы; при нескольких клубах остаётся без клуба (И4).
create or replace function public.users_default_club()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.club_id is null and (select count(*) from public.clubs) = 1 then
    select c.id into new.club_id from public.clubs c;
  end if;
  return new;
end $$;
revoke all on function public.users_default_club() from public, anon, authenticated;
drop trigger if exists users_default_club on public.users;
create trigger users_default_club before insert on public.users for each row execute function public.users_default_club();

-- И3. Ограничивающие политики: строка видна и пишется, только если её клуб = my_club().
drop policy if exists club_isolation on public.attendance;
create policy club_isolation on public.attendance as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.audit_log;
create policy club_isolation on public.audit_log as restrictive for all to authenticated
  using (public.club_of_audit(entity_id, actor_id) = public.my_club()) with check (public.club_of_audit(entity_id, actor_id) = public.my_club());
drop policy if exists club_isolation on public.booking_cancellations;
create policy club_isolation on public.booking_cancellations as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.booking_waitlist;
create policy club_isolation on public.booking_waitlist as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.camp_applications;
create policy club_isolation on public.camp_applications as restrictive for all to authenticated
  using (public.club_of_camp(camp_id) = public.my_club()) with check (public.club_of_camp(camp_id) = public.my_club());
drop policy if exists club_isolation on public.camp_cancel_terms;
create policy club_isolation on public.camp_cancel_terms as restrictive for all to authenticated
  using (public.club_of_camp(camp_id) = public.my_club()) with check (public.club_of_camp(camp_id) = public.my_club());
drop policy if exists club_isolation on public.camp_change_log;
create policy club_isolation on public.camp_change_log as restrictive for all to authenticated
  using (public.club_of_camp(camp_id) = public.my_club()) with check (public.club_of_camp(camp_id) = public.my_club());
drop policy if exists club_isolation on public.camp_participant_events;
create policy club_isolation on public.camp_participant_events as restrictive for all to authenticated
  using (public.club_of_camp(camp_id) = public.my_club()) with check (public.club_of_camp(camp_id) = public.my_club());
drop policy if exists club_isolation on public.camp_participant_replacements;
create policy club_isolation on public.camp_participant_replacements as restrictive for all to authenticated
  using (public.club_of_camp(camp_id) = public.my_club()) with check (public.club_of_camp(camp_id) = public.my_club());
drop policy if exists club_isolation on public.camp_participants;
create policy club_isolation on public.camp_participants as restrictive for all to authenticated
  using (public.club_of_camp(camp_id) = public.my_club()) with check (public.club_of_camp(camp_id) = public.my_club());
drop policy if exists club_isolation on public.camp_payments;
create policy club_isolation on public.camp_payments as restrictive for all to authenticated
  using (public.club_of_camp(camp_id) = public.my_club()) with check (public.club_of_camp(camp_id) = public.my_club());
drop policy if exists club_isolation on public.camp_tariffs;
create policy club_isolation on public.camp_tariffs as restrictive for all to authenticated
  using (public.club_of_camp(camp_id) = public.my_club()) with check (public.club_of_camp(camp_id) = public.my_club());
drop policy if exists club_isolation on public.camps;
create policy club_isolation on public.camps as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.child_links;
create policy club_isolation on public.child_links as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.club_articles;
create policy club_isolation on public.club_articles as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.club_event_groups;
create policy club_isolation on public.club_event_groups as restrictive for all to authenticated
  using (public.club_of_event(event_id) = public.my_club()) with check (public.club_of_event(event_id) = public.my_club());
drop policy if exists club_isolation on public.club_event_log;
create policy club_isolation on public.club_event_log as restrictive for all to authenticated
  using (public.club_of_event(event_id) = public.my_club()) with check (public.club_of_event(event_id) = public.my_club());
drop policy if exists club_isolation on public.club_event_participant_log;
create policy club_isolation on public.club_event_participant_log as restrictive for all to authenticated
  using (public.club_of_event(event_id) = public.my_club()) with check (public.club_of_event(event_id) = public.my_club());
drop policy if exists club_isolation on public.club_event_participants;
create policy club_isolation on public.club_event_participants as restrictive for all to authenticated
  using (public.club_of_event(event_id) = public.my_club()) with check (public.club_of_event(event_id) = public.my_club());
drop policy if exists club_isolation on public.club_event_price_log;
create policy club_isolation on public.club_event_price_log as restrictive for all to authenticated
  using (public.club_of_event(event_id) = public.my_club()) with check (public.club_of_event(event_id) = public.my_club());
drop policy if exists club_isolation on public.club_events;
create policy club_isolation on public.club_events as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.club_settings;
create policy club_isolation on public.club_settings as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.clubs;
create policy club_isolation on public.clubs as restrictive for all to authenticated
  using (id = public.my_club()) with check (id = public.my_club());
drop policy if exists club_isolation on public.coach_groups;
create policy club_isolation on public.coach_groups as restrictive for all to authenticated
  using (public.club_of_group(group_id) = public.my_club()) with check (public.club_of_group(group_id) = public.my_club());
drop policy if exists club_isolation on public.data_requests;
create policy club_isolation on public.data_requests as restrictive for all to authenticated
  using (public.club_of_user(user_id) = public.my_club()) with check (public.club_of_user(user_id) = public.my_club());
drop policy if exists club_isolation on public.equipment_bundle_runs;
create policy club_isolation on public.equipment_bundle_runs as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.equipment_bundle_status;
create policy club_isolation on public.equipment_bundle_status as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.equipment_bundles;
create policy club_isolation on public.equipment_bundles as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.equipment_catalog;
create policy club_isolation on public.equipment_catalog as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.equipment_issues;
create policy club_isolation on public.equipment_issues as restrictive for all to authenticated
  using (public.club_of_order(order_id) = public.my_club()) with check (public.club_of_order(order_id) = public.my_club());
drop policy if exists club_isolation on public.equipment_legacy_bundles;
create policy club_isolation on public.equipment_legacy_bundles as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.equipment_order_events;
create policy club_isolation on public.equipment_order_events as restrictive for all to authenticated
  using (public.club_of_order(order_id) = public.my_club()) with check (public.club_of_order(order_id) = public.my_club());
drop policy if exists club_isolation on public.equipment_order_lines;
create policy club_isolation on public.equipment_order_lines as restrictive for all to authenticated
  using (public.club_of_order(order_id) = public.my_club()) with check (public.club_of_order(order_id) = public.my_club());
drop policy if exists club_isolation on public.equipment_order_status_history;
create policy club_isolation on public.equipment_order_status_history as restrictive for all to authenticated
  using (public.club_of_order(order_id) = public.my_club()) with check (public.club_of_order(order_id) = public.my_club());
drop policy if exists club_isolation on public.equipment_orders;
create policy club_isolation on public.equipment_orders as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.extra_activity;
create policy club_isolation on public.extra_activity as restrictive for all to authenticated
  using (public.club_of_extra_session(session_id) = public.my_club()) with check (public.club_of_extra_session(session_id) = public.my_club());
drop policy if exists club_isolation on public.extra_bookings;
create policy club_isolation on public.extra_bookings as restrictive for all to authenticated
  using (public.club_of_extra_session(session_id) = public.my_club()) with check (public.club_of_extra_session(session_id) = public.my_club());
drop policy if exists club_isolation on public.extra_session_groups;
create policy club_isolation on public.extra_session_groups as restrictive for all to authenticated
  using (public.club_of_extra_session(session_id) = public.my_club()) with check (public.club_of_extra_session(session_id) = public.my_club());
drop policy if exists club_isolation on public.extra_session_players;
create policy club_isolation on public.extra_session_players as restrictive for all to authenticated
  using (public.club_of_extra_session(session_id) = public.my_club()) with check (public.club_of_extra_session(session_id) = public.my_club());
drop policy if exists club_isolation on public.extra_sessions;
create policy club_isolation on public.extra_sessions as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.fee_discount_log;
create policy club_isolation on public.fee_discount_log as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.first_wave_children;
create policy club_isolation on public.first_wave_children as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.groups;
create policy club_isolation on public.groups as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.individual_bookings;
create policy club_isolation on public.individual_bookings as restrictive for all to authenticated
  using (public.club_of_ind_session(session_id) = public.my_club()) with check (public.club_of_ind_session(session_id) = public.my_club());
drop policy if exists club_isolation on public.individual_regulars;
create policy club_isolation on public.individual_regulars as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.individual_sessions;
create policy club_isolation on public.individual_sessions as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.individual_skips;
create policy club_isolation on public.individual_skips as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.individual_slot_members;
create policy club_isolation on public.individual_slot_members as restrictive for all to authenticated
  using (public.club_of_ind_template(template_id) = public.my_club()) with check (public.club_of_ind_template(template_id) = public.my_club());
drop policy if exists club_isolation on public.individual_templates;
create policy club_isolation on public.individual_templates as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.link_requests;
create policy club_isolation on public.link_requests as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.location_admins;
create policy club_isolation on public.location_admins as restrictive for all to authenticated
  using (public.club_of_user(user_id) = public.my_club()) with check (public.club_of_user(user_id) = public.my_club());
drop policy if exists club_isolation on public.match_activity;
create policy club_isolation on public.match_activity as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.match_fees;
create policy club_isolation on public.match_fees as restrictive for all to authenticated
  using (public.club_of_match(match_id) = public.my_club()) with check (public.club_of_match(match_id) = public.my_club());
drop policy if exists club_isolation on public.match_invitations;
create policy club_isolation on public.match_invitations as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.match_mark_snapshots;
create policy club_isolation on public.match_mark_snapshots as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.match_payments;
create policy club_isolation on public.match_payments as restrictive for all to authenticated
  using (public.club_of_match(match_id) = public.my_club()) with check (public.club_of_match(match_id) = public.my_club());
drop policy if exists club_isolation on public.match_players;
create policy club_isolation on public.match_players as restrictive for all to authenticated
  using (public.club_of_match(match_id) = public.my_club()) with check (public.club_of_match(match_id) = public.my_club());
drop policy if exists club_isolation on public.match_reminder_log;
create policy club_isolation on public.match_reminder_log as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.match_revisions;
create policy club_isolation on public.match_revisions as restrictive for all to authenticated
  using (public.club_of_match(match_id) = public.my_club()) with check (public.club_of_match(match_id) = public.my_club());
drop policy if exists club_isolation on public.match_staff;
create policy club_isolation on public.match_staff as restrictive for all to authenticated
  using (public.club_of_match(match_id) = public.my_club()) with check (public.club_of_match(match_id) = public.my_club());
drop policy if exists club_isolation on public.matches;
create policy club_isolation on public.matches as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.own_visits;
create policy club_isolation on public.own_visits as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.parental_consent_events;
create policy club_isolation on public.parental_consent_events as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.parental_consents;
create policy club_isolation on public.parental_consents as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.payment_info;
create policy club_isolation on public.payment_info as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.payments;
create policy club_isolation on public.payments as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.player_group_history;
create policy club_isolation on public.player_group_history as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.player_guardians;
create policy club_isolation on public.player_guardians as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.player_jersey_history;
create policy club_isolation on public.player_jersey_history as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.player_profile_history;
create policy club_isolation on public.player_profile_history as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.player_profiles;
create policy club_isolation on public.player_profiles as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.player_skills;
create policy club_isolation on public.player_skills as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.player_status_log;
create policy club_isolation on public.player_status_log as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.players;
create policy club_isolation on public.players as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.point_events;
create policy club_isolation on public.point_events as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.points_ledger;
create policy club_isolation on public.points_ledger as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.points_ledger_audit;
create policy club_isolation on public.points_ledger_audit as restrictive for all to authenticated
  using (public.club_of_points_ledger(ledger_id) = public.my_club()) with check (public.club_of_points_ledger(ledger_id) = public.my_club());
drop policy if exists club_isolation on public.points_rule_versions;
create policy club_isolation on public.points_rule_versions as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.prices;
create policy club_isolation on public.prices as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.records;
create policy club_isolation on public.records as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.rules;
create policy club_isolation on public.rules as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.seasons;
create policy club_isolation on public.seasons as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.service_payments;
create policy club_isolation on public.service_payments as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.session_guests;
create policy club_isolation on public.session_guests as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.sessions;
create policy club_isolation on public.sessions as restrictive for all to authenticated
  using (public.club_of_group(group_id) = public.my_club()) with check (public.club_of_group(group_id) = public.my_club());
drop policy if exists club_isolation on public.skills;
create policy club_isolation on public.skills as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.subscriptions;
create policy club_isolation on public.subscriptions as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.tournament_fees;
create policy club_isolation on public.tournament_fees as restrictive for all to authenticated
  using (public.club_of_tournament(tournament_id) = public.my_club()) with check (public.club_of_tournament(tournament_id) = public.my_club());
drop policy if exists club_isolation on public.tournament_payments;
create policy club_isolation on public.tournament_payments as restrictive for all to authenticated
  using (public.club_of_player(player_id) = public.my_club()) with check (public.club_of_player(player_id) = public.my_club());
drop policy if exists club_isolation on public.tournaments;
create policy club_isolation on public.tournaments as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.training_log;
create policy club_isolation on public.training_log as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.trials;
create policy club_isolation on public.trials as restrictive for all to authenticated
  using (club_id = public.my_club()) with check (club_id = public.my_club());
drop policy if exists club_isolation on public.users;
-- Свою строку пользователь видит всегда (выбор роли, ник), даже без клуба; чужие — только своего клуба. Сменить себе клуб нельзя.
create policy club_isolation on public.users as restrictive for all to authenticated
  using (id = public.current_user_id() or club_id = public.my_club())
  with check (club_id is not distinct from public.club_of_user(id) or club_id = public.my_club());
drop policy if exists club_isolation on public.weekly_schedule;
create policy club_isolation on public.weekly_schedule as restrictive for all to authenticated
  using (public.club_of_group(group_id) = public.my_club()) with check (public.club_of_group(group_id) = public.my_club());
