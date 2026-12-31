-- Откат 0482 (#951, третья пачка): вернуть прежний search_path у 21 функции. Тела остаются со схемой: они работают при любом пути поиска.
-- Данные и права не меняются. Применять только после решения владельца.
begin;
alter function public.camp_assert_admin() set search_path = public;
alter function public.camp_documents_can_read(uuid) set search_path = public;
alter function public.camp_is_confirmed(uuid, uuid) set search_path = public;
alter function public.camp_participant_mine(uuid) set search_path = public;
alter function public.club_event_assert_admin() set search_path = public;
alter function public.consent_current_version(text) set search_path = public, pg_temp;
alter function public.consent_new_model_for(uuid, uuid) set search_path = public, pg_temp;
alter function public.eq_assert_admin() set search_path = public;
alter function public.event_assert_admin() set search_path = public;
alter function public.event_assert_staff() set search_path = public;
alter function public.has_consent(uuid, uuid, text) set search_path = public, pg_temp;
alter function public.ind_assert_admin() set search_path = public;
alter function public.match_assert_fees(uuid) set search_path = public, pg_temp;
alter function public.parent_access_ok(uuid, uuid) set search_path = public, pg_temp;
alter function public.parental_consent_link_check(uuid, uuid) set search_path = public, pg_temp;
alter function public.pcl_parent_ok(uuid) set search_path = public, pg_temp;
alter function public.player_team_of(uuid) set search_path = public;
alter function public.public_player_card(text) set search_path = public, pg_temp;
alter function public.rsvp_assert_staff(uuid) set search_path = public;
alter function public.sdc_check_access(uuid) set search_path = public, pg_temp;
alter function public.tl_assert_admin() set search_path = public;
commit;
