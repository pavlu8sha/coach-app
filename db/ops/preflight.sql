-- Состояние миграций 0001–0492 в текущей базе. Только чтение, ничего не меняет.
-- Статусы:
--   APPLIED     — текущее состояние миграции подтверждено, применять не нужно.
--   SUPERSEDED  — миграция заменена последующей, повторно применять не нужно.
--   NOT_APPLIED — нужного состояния нет; саму миграцию вслепую не запускать.
--   UNKNOWN     — по текущим объектам состояние достоверно определить нельзя.
-- Статус описывает текущее состояние объектов, а не историю выполнения миграции.
-- Не применяйте все NOT_APPLIED подряд: сначала проверьте зависимости и порядок миграций.
with m(migration, applied) as (values
  ('0324_camp_diary', coalesce((
    exists(select from pg_namespace n where n.oid=to_regnamespace('diary')
      and not has_schema_privilege('anon',n.oid,'usage,create')
      and not has_schema_privilege('authenticated',n.oid,'usage,create')
      and not has_schema_privilege('service_role',n.oid,'usage,create'))
    and (select count(*)=14 from pg_class c where c.relnamespace=to_regnamespace('diary') and c.relkind='r')
    and not exists(select from pg_proc p where p.pronamespace=to_regnamespace('diary') and
      (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute')))
    and (select count(*)=14 from pg_class c where c.relnamespace=to_regnamespace('diary') and c.relkind='r' and c.relrowsecurity
      and not has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
    and (select count(*)=3 from pg_trigger t where t.tgrelid in (to_regclass('diary.audit'),to_regclass('diary.snapshots'),to_regclass('diary.publications'))
      and t.tgname='immutable' and t.tgenabled='O' and t.tgfoid=to_regprocedure('diary.immutable()'))
    and (select count(*)=6 from pg_proc p where p.oid in (to_regprocedure('public.camp_diary_list()'),
      to_regprocedure('public.camp_diary_write(uuid,integer,uuid,text,jsonb)'),to_regprocedure('public.camp_diary_read(uuid)'),
      to_regprocedure('public.camp_diary_family(uuid)'),to_regprocedure('public.camp_diary_consent(uuid,boolean)'),to_regprocedure('public.camp_diary_pending(uuid)'))
      and p.prosecdef and p.proconfig=array['search_path=""'] and has_function_privilege('authenticated',p.oid,'execute')
      and not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('service_role',p.oid,'execute'))
    and exists(select from pg_proc p where p.oid=to_regprocedure('public.camp_diary_apply(uuid,text,date,text,text,uuid,boolean)')
      and p.prosecdef and p.proconfig=array['search_path=""']
      and not has_function_privilege('authenticated',p.oid,'execute') and not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('service_role',p.oid,'execute'))
    and exists(select from pg_proc where oid=to_regprocedure('public.camp_diary_list()')
      and md5(replace(prosrc,chr(13)||chr(10),chr(10)))='816c164ab520feb26153f4c0bb1d3e48')
    and exists(select from pg_proc where oid=to_regprocedure('public.camp_diary_family(uuid)')
      and md5(replace(prosrc,chr(13)||chr(10),chr(10)))='35dd812497f3f6d71c53c9b3ac4bf40a')
    and exists(select from pg_proc where oid=to_regprocedure('diary.eligible(uuid,uuid)') and proconfig=array['search_path=""'])
    and exists(select from pg_proc where oid=to_regprocedure('diary.warning_summary(uuid)') and proconfig=array['search_path=""'])
    and exists(select from pg_proc p where p.oid=to_regprocedure('public.renew_notifications(uuid,uuid)')
      and p.prosecdef and p.proconfig=array['search_path=public']
      and md5(replace(p.prosrc,chr(13)||chr(10),chr(10)))='735ac9600c10862d82cbe6fc4dac52af'
      and has_function_privilege('service_role',p.oid,'execute') and not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('authenticated',p.oid,'execute'))
    and exists(select from pg_proc p where p.oid=to_regprocedure('public.renew_notifications_v2(uuid,uuid,bigint)')
      and p.prosecdef and p.proconfig=array['search_path=""']
      and md5(replace(p.prosrc,chr(13)||chr(10),chr(10)))='df3dd5e39bca5ad85d26636060582995'
      and has_function_privilege('service_role',p.oid,'execute') and not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('authenticated',p.oid,'execute'))
  ),false)),
  ('0001_init',                    coalesce((to_regclass('public.clubs') is not null and to_regclass('public.players') is not null and to_regclass('public.groups') is not null), false)),
  ('0002_rls',                     coalesce((to_regprocedure('public.is_admin()') is not null), false)),
  ('0003_legacy_domains',          coalesce((to_regclass('public.equipment_orders') is not null and to_regclass('public.payments') is not null), false)),
  ('0004_rls_legacy',              coalesce((to_regprocedure('public.is_coach_of_subscription(uuid)') is not null), false)),
  ('0005_players_fields',          coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'players' and column_name = 'extras')), false)),
  ('0006_equipment_optional_date', coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'equipment_orders' and column_name = 'ordered_on' and is_nullable = 'YES')), false)),
  ('0007_tournaments',             coalesce((to_regclass('public.tournaments') is not null), false)),
  ('0008_individual',              coalesce((to_regclass('public.individual_sessions') is not null), false)),
  ('0009_schedule_training_log',   coalesce((to_regclass('public.training_log') is not null), false)),
  ('0010_camps_settings',          coalesce((to_regclass('public.camp_payments') is not null), false)),
  ('0011_attendance_import',       coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sessions' and column_name = 'source_key')), false)),
  ('0012_rating_rules',            coalesce((to_regclass('public.rules') is not null and to_regclass('public.point_events') is not null), false)),
  ('0013_groups_guardian_read',    coalesce((to_regprocedure('public.is_guardian_in_group(uuid)') is not null), false)),
  ('0014_link_requests',           coalesce((to_regclass('public.link_requests') is not null), false)),
  ('0015_consent',                 coalesce((to_regclass('public.consent_versions') is not null), false)),
  ('0016_rate_limits',             coalesce((to_regprocedure('public.rate_limit_hit(text,integer,integer)') is not null), false)),
  ('0017_link_cancel_retry',       coalesce((to_regprocedure('public.cancel_link(uuid)') is not null), false)),
  ('0018_coach_attendance',        coalesce((to_regprocedure('public.open_session(uuid,date)') is not null), false)),
  ('0019_coach_matches',           coalesce((to_regprocedure('public.save_match(uuid,uuid,date,text,integer,integer,jsonb)') is not null), false)),
  ('0020_coach_points_contacts',   coalesce((to_regprocedure('public.award_bonus(uuid,integer,text)') is not null), false)),
  ('0021_consent_coach_contacts',  coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'consent_versions' and column_name = 'coach_contacts')), false)),
  ('0022_user_role',               coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'users' and column_name = 'chosen_role')), false)),
  ('0023_prices_debt',             coalesce((to_regprocedure('public.debtors(date)') is not null), false)),
  ('0024_narrow_matches_schedule_read', coalesce((to_regprocedure('public.can_see_team(uuid,text)') is not null), false)),
  ('0025_consent_controls',        coalesce((to_regclass('public.data_requests') is not null), false)),
  ('0026_notifications',           coalesce((to_regclass('public.notifications') is not null), false)),
  ('0027_match_scoring_admin',     coalesce((to_regprocedure('public.delete_match(uuid)') is not null), false)),
  ('0028_child_access',            coalesce((to_regclass('public.child_codes') is not null), false)),
  ('0029_child_code_hardening',    coalesce((to_regprocedure('public.create_child_code(uuid)') is not null and pg_get_functiondef(to_regprocedure('public.create_child_code(uuid)')) like '%gen_random_uuid%'), false)),
  ('0030_revoke_trigger_function', coalesce((select not has_function_privilege('authenticated', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure('public.notify_data_request()')), false)),
  ('0031_notifications_v2',        coalesce((to_regprocedure('public.enqueue_to_guardians(uuid,text,text)') is not null), false)),
  ('0032_debt_writeoff_month',     coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'subscriptions' and column_name = 'written_off')), false)),
  ('0033_attendance_stats',        coalesce((to_regprocedure('public.attendance_stats(date,date)') is not null and to_regprocedure('public.match_stats(date,date,text)') is not null), false)),
  ('0034_individual_admin',        coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'individual_sessions' and column_name = 'goalkeepers')), false)),
  ('0035_extra_sessions',          coalesce((to_regclass('public.extra_sessions') is not null), false)),
  ('0036_equipment_admin',         coalesce((to_regclass('public.equipment_issues') is not null), false)),
  ('0037_camps_admin',             coalesce((to_regprocedure('public.camp_save(uuid,text,text,date,date,numeric,date,date,boolean)') is not null), false)),
  ('0038_training_log_admin',      coalesce((to_regprocedure('public.tl_add(date,text,text,text,time,time,text,boolean)') is not null), false)),
  ('0039_bot_leads',               coalesce((to_regclass('public.lead_drafts') is not null), false)),
  ('0040_points_start',            coalesce((to_regprocedure('public.points_start()') is not null), false)),
  ('0041_match_tournament_labels', coalesce((to_regprocedure('public.match_tournaments()') is not null), false)),
  ('0042_coach_all_groups',        coalesce((to_regprocedure('public.trainer_attendance(date,date)') is not null), false)),
  ('0043_match_staff',             coalesce((to_regprocedure('public.trainer_stats(date,date)') is not null), false)),
  ('0044_lead_submit_app',         coalesce((to_regprocedure('public.lead_submit_app(text,text,integer,text,text,boolean)') is not null), false)),
  ('0045_booking_parents',         coalesce((to_regprocedure('public.booking_signup(text,uuid,uuid)') is not null), false)),
  ('0046_club_photos',             coalesce((to_regprocedure('public.club_photo_set(text,text)') is not null), false)),
  ('0047_ind_no_autobook',         coalesce((pg_get_functiondef(to_regprocedure('public.ind_create_session(date,time,boolean,text)')) not like '%individual_regulars%' or pg_get_functiondef(to_regprocedure('public.ind_create_session(date,time,boolean,text,time)')) not like '%individual_regulars%'), false)),
  ('0048_can_see_team_group_suffix', coalesce((pg_get_functiondef(to_regprocedure('public.can_see_team(uuid,text)')) like '%-[ABC]$%'), false)),
  ('0049_rename_u12_match_team',   coalesce(case when to_regclass('public.matches') is not null and to_regclass('public.groups') is not null then (xpath('/row/v/text()', query_to_xml('select not exists (select 1 from public.matches m where m.team = ''U12'' and exists (select 1 from public.groups g where g.club_id = m.club_id and g.name = ''Ortachala U12'')) as v', false, true, '')))[1]::text = 'true' end, false)),
  ('0050_ind_goalkeepers_backfill', coalesce(case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'individual_sessions' and column_name = 'goalkeepers') then (xpath('/row/v/text()', query_to_xml('select not exists (select 1 from public.individual_sessions where external_id like ''%-GK'' and not goalkeepers) as v', false, true, '')))[1]::text = 'true' end, false)),
  ('0051_events',                  coalesce((to_regprocedure('public.event_create(text,text,text,date,numeric,uuid)') is not null), false)),
  ('0052_ind_change_type',         coalesce((pg_get_functiondef(to_regprocedure('public.ind_edit_session(uuid,date,time,text,boolean)')) like '%goalkeepers = new_gk%' or pg_get_functiondef(to_regprocedure('public.ind_edit_session(uuid,date,time,text,boolean,time)')) like '%goalkeepers = new_gk%'), false)),
  ('0053_event_fees',              coalesce((to_regprocedure('public.event_pay(uuid,uuid[],numeric,date,text,text)') is not null), false)),
  ('0054_match_fees',              coalesce((to_regprocedure('public.match_pay(uuid,uuid[],numeric,date,text,text)') is not null), false)),
  ('0055_match_team_base_name',    coalesce((pg_get_functiondef(to_regprocedure('public.save_match(uuid,uuid,date,text,integer,integer,jsonb)')) like '%regexp_replace%'), false)),
  ('0056_coach_ind_marks',         coalesce((to_regprocedure('public.ind_roster_list(date,date)') is not null), false)),
  ('0057_coach_extra_marks',       coalesce((to_regprocedure('public.extra_roster_list(date,date)') is not null), false)),
  ('0058_parent_dues',             coalesce((to_regprocedure('public.parent_dues()') is not null), false)),
  ('0059_payment_for_month',       coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'payments' and column_name = 'pay_month')), false)),
  ('0060_event_roster_stats_kind', coalesce((to_regprocedure('public.match_stats(date,date,text)') is not null), false)),
  ('0061_coach_match_fees',       coalesce((to_regprocedure('public.match_assert_fees(uuid)') is not null), false)),
  ('0062_tl_edit_session',         coalesce((to_regprocedure('public.tl_edit_session(date,text,time,time,time,text)') is not null), false)),
  ('0063_parent_tournaments',      coalesce((to_regprocedure('public.my_tournaments()') is not null), false)),
  ('0064_parent_calendar',         coalesce((to_regprocedure('public.parent_calendar(uuid,date,date)') is not null), false)),
  ('0065_link_search_rate_limit',  coalesce((pg_get_functiondef(to_regprocedure('public.search_players_for_link(text)')) like '%link_search%'), false)),
  ('0066_link_flood_limits',       coalesce((to_regclass('public.link_notify_log') is not null), false)),
  ('0067_export_points_start',     coalesce((pg_get_functiondef(to_regprocedure('public.export_my_data()')) like '%points_start%' or pg_get_functiondef(to_regprocedure('public.export_my_data()')) like '%points_ledger%'), false)),
  ('0068_notify_bonus_points_start', coalesce((pg_get_functiondef(to_regprocedure('public.notify_bonus()')) like '%points_start%'), false)),
  ('0069_booking_cancel_started',  coalesce((pg_get_functiondef(to_regprocedure('public.booking_cancel(text,uuid,uuid)')) like '%session already started%'), false)),
  ('0076_event_roster_remove_paid', coalesce((pg_get_functiondef(to_regprocedure('public.event_roster_remove(uuid,uuid)')) like '%tournament_fees where tournament_id = t and player_id = pid and paid%'), false)),
  ('0070_extra_session_time',      coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'extra_sessions' and column_name = 'starts_time')), false)),
  ('0071_imported_paid_materialize', coalesce((pg_get_functiondef(to_regprocedure('public.event_pay(uuid,uuid[],numeric,date,text,text)')) like '%Оплата из импорта%'), false)),
  ('0072_pay_dedupe_ids',          coalesce((pg_get_functiondef(to_regprocedure('public.event_pay(uuid,uuid[],numeric,date,text,text)')) like '%uids%'), false)),
  ('0073_extra_paid_amount_check', coalesce((select bool_or(position('bad amount' in prosrc) > 0) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'extra_set_paid'), false)),
  ('0074_camp_participant_amount_floor', coalesce((pg_get_functiondef(to_regprocedure('public.camp_update_participant(uuid,uuid,numeric,text,text,text)')) like '%amount below paid%'), false)),
  ('0075_booking_board_extra_time', coalesce((pg_get_functiondef(to_regprocedure('public.booking_board()')) like '%starts_time%'), false)),
  ('0077_payment_author',          coalesce((exists (select 1 from pg_trigger where tgname = 'payments_stamp_author' and not tgisinternal)), false)),
  ('0078_cash_report',             coalesce((to_regprocedure('public.cash_report(date,date,text,uuid,text)') is not null), false)),
  ('0079_training_log_coach_read', coalesce((exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'training_log' and policyname = 'training_log_coach_read')), false)),
  ('0080_stats_own_groups',        coalesce((pg_get_functiondef(to_regprocedure('public.match_stats(date,date,text)')) like '%with mine as%' and pg_get_functiondef(to_regprocedure('public.attendance_stats(date,date)')) like '%adm or s.group_id%'), false)),
  ('0081_match_stats_drop_old_overload', coalesce((to_regprocedure('public.match_stats(date,date)') is null), false)),
  ('0082_match_stats_category_coach', coalesce((pg_get_functiondef(to_regprocedure('public.match_stats(date,date,text)')) like '%tournament_label%'), false)),
  ('0083_service_payments',        coalesce((to_regclass('public.service_payments') is not null and to_regprocedure('public.service_payment_add(text,uuid,uuid,numeric,date,text,uuid)') is not null), false)),
  ('0084_cash_report_service',     coalesce((pg_get_functiondef(to_regprocedure('public.cash_report(date,date,text,uuid,text)')) like '%service_payments%'), false)),
  ('0085_location_admins',         coalesce((to_regclass('public.location_admins') is not null and to_regprocedure('public.is_location_admin(text)') is not null), false)),
  ('0086_cash_day_service',        coalesce(to_regprocedure('public.cash_day_service(date)') is not null, false)),
  ('0087_link_search_volatile',    coalesce((select provolatile = 'v' from pg_proc where oid = to_regprocedure('public.search_players_for_link(text)')), false)),
  ('0088_booking_board_ends_at',   coalesce((pg_get_functiondef(to_regprocedure('public.booking_board()')) like '%ends_time%'), false)),
  ('0089_user_club',               coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'users' and column_name = 'club_id')), false)),
  ('0090_ind_autocreate',          coalesce((to_regclass('public.individual_templates') is not null and to_regprocedure('public.ind_autocreate(date)') is not null and to_regprocedure('public.ind_slot_member_set(uuid,uuid,date,boolean)') is not null), false)),
  -- 0091 перекрыта 0094 (event_list снова считает только tournament_fees), поэтому проверка на match_players стала ложной: смотрим только на наличие функции
  ('0091_event_list_players_count', coalesce((to_regprocedure('public.event_list()') is not null), false)),
  ('0092_ind_autocreate_window',   coalesce((pg_get_functiondef(to_regprocedure('public.ind_autocreate(date)')) like '%generate_series%'), false)),
  ('0093_discount_without_payment', coalesce((pg_get_functiondef(to_regprocedure('public.debtors(date)')) not like '%pm.amt, 0) > 0)%'), false)),
  ('0094_event_roster_championship_only', coalesce((pg_get_functiondef(to_regprocedure('public.event_roster(uuid)')) not like '%match_players%'), false)),
  ('0095_cash_day_service_time',   coalesce((pg_get_functiondef(to_regprocedure('public.cash_day_service(date)')) like '%''recorded_at''%'), false)),
  ('0096_consent_lawyer_2026_11',  coalesce(case when to_regclass('public.consent_versions') is not null then (xpath('/row/v/text()', query_to_xml('select exists (select 1 from public.consent_versions where version = ''lawyer-2026-11-v1'') as v', false, true, '')))[1]::text = 'true' end, false)),
  ('0097_payment_cancels',         coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'payments' and column_name = 'cancels')), false)),
  ('0098_equipment_order_status',  coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'equipment_orders' and column_name = 'status')), false)),
  ('0099_payment_info',            coalesce((exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'payment_info')), false)),
  ('0100_debt_closure_reason',     coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'subscriptions' and column_name = 'closed_kind')), false)),
  ('0101_camp_guests',             coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'camp_participants' and column_name = 'guest_name')), false)),
  ('0102_extra_cap_number_info',   coalesce((to_regprocedure('public.extra_cap(uuid)') is not null), false)),
  ('0103_event_status',            coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name = 'status')), false)),
  ('0104_player_status_pause',     coalesce((to_regclass('public.player_status_log') is not null), false)),
  ('0105_paused_months_not_due',   coalesce((to_regproc('public.player_paused_month') is not null), false)),
  ('0106_friendly_match_without_group', coalesce((to_regproc('public.save_match_team') is not null), false)),
  ('0107_equipment_status_backfill', coalesce((to_regprocedure('public.eq_order_fully_issued(uuid)') is not null), false)),
  ('0108_location_admin_equipment_issue', coalesce((exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'equipment_issues' and policyname = 'equipment_issues_location_read')), false)),
  ('0109_fee_discount_reason',     coalesce((to_regclass('public.fee_discount_log') is not null and to_regprocedure('public.event_discount(uuid,uuid,numeric,text)') is not null and to_regprocedure('public.match_discount(uuid,uuid,numeric,text)') is not null), false)),
  ('0110_location_admin_report_own', coalesce((pg_get_functiondef(to_regprocedure('public.cash_report(date,date,text,uuid,text)')) like '%recorded_by = current_user_id()%'), false)),
  ('0111_club_articles',           coalesce((to_regclass('public.club_articles') is not null and to_regproc('public.club_article_save') is not null and exists (select 1 from pg_trigger where tgname = 'club_articles_stamp' and not tgisinternal)), false)),
  ('0112_lead_not_for_child',      coalesce((pg_get_functiondef(to_regprocedure('public.lead_submit_app(text,text,integer,text,text,boolean)')) like '%child_links%'), false)),
  ('0113_club_articles_admin_only', coalesce((pg_get_functiondef(to_regproc('public.club_article_save')) not like '%is_any_coach%'), false)),
  ('0114_club_article_sections',   coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_articles' and column_name = 'section')), false)),
  ('0115_parent_first_attendance', coalesce((to_regprocedure('public.parent_first_attendance(uuid)') is not null), false)),
  ('0116_parent_calendar_no_dup_log', coalesce((pg_get_functiondef(to_regprocedure('public.parent_calendar(uuid,date,date)')) like '%distinct on (tl.held_on%'), false)),
  ('0117_points_rule_versions',    coalesce((to_regclass('public.points_rule_versions') is not null and to_regproc('public.points_rules_save') is not null), false)),
  ('0118_points_ledger',           coalesce((to_regclass('public.points_ledger') is not null and to_regclass('public.points_ledger_audit') is not null and to_regproc('public.points_ledger_apply') is not null), false)),
  ('0119_settings_defaults', coalesce((pg_get_functiondef(to_regprocedure('public.ind_cap(uuid,boolean)')) like '%then 7 else 6%'), false)),
  ('0120_session_class_group_history', coalesce((to_regclass('public.player_group_history') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sessions' and column_name = 'class') and to_regproc('public.open_session_special') is not null), false)),
  ('0121_points_for_training', coalesce((to_regproc('public.points_reconcile_group_session') is not null and exists (select 1 from pg_trigger where tgname = 'points_attendance_sync' and not tgisinternal) and (pg_get_functiondef(to_regprocedure('public.mark_attendance(uuid,jsonb)')) like '%roster incomplete%')), false)),
  ('0122_points_for_matches', coalesce((to_regproc('public.points_reconcile_match') is not null and to_regclass('public.match_revisions') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'matches' and column_name = 'technical') and to_regproc('public.set_match_technical') is not null), false)),
  ('0123_points_manual', coalesce((to_regproc('public.points_manual_award') is not null and to_regproc('public.points_manual_cancel') is not null and to_regproc('public.points_manual_status') is not null), false)),
  ('0124_points_series', coalesce((to_regproc('public.points_reconcile_series') is not null and to_regproc('public.points_series_info') is not null and exists (select 1 from pg_trigger where tgname = 'points_series_attendance_sync' and not tgisinternal)), false)),
  ('0125_equipment_order_edit_lines', coalesce((to_regprocedure('public.eq_edit_line(uuid,text,integer)') is not null and to_regprocedure('public.eq_add_line(uuid,text,text,integer)') is not null and to_regprocedure('public.eq_delete_line(uuid)') is not null and to_regprocedure('public.eq_set_order_date(uuid,date)') is not null), false)),
  ('0126_points_group_benchmark', coalesce((to_regproc('public.points_group_benchmark') is not null), false)),
  ('0127_points_consistency', coalesce((to_regproc('public.points_consistency') is not null), false)),
  ('0128_subscription_month_auto', coalesce((to_regproc('public.subscription_month_auto') is not null and to_regproc('public.subscription_month_missing') is not null), false)),
  ('0129_points_test_mode', coalesce((to_regproc('public.points_consistency_run') is not null), false)),
  ('0130_notify_points_ledger', coalesce((to_regproc('public.notify_points_ledger') is not null), false)),
  ('0131_points_exceptions_floor', coalesce((select position('floor_day' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.points_consistency_run(boolean)')), false)),
  ('0132_equipment_status_auto_issued', coalesce((exists (select 1 from pg_trigger where tgname = 'equipment_issues_sync_status' and not tgisinternal)), false)),
  ('0133_equipment_status_follows_lines', coalesce((exists (select 1 from pg_trigger where tgname = 'equipment_lines_sync_status' and not tgisinternal)), false)),
  ('0134_match_rsvp_base', coalesce((to_regclass('public.match_invitations') is not null and to_regproc('public.match_rsvp_publish') is not null), false)),
  ('0135_points_benchmark_place', coalesce((select position('''place''' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.points_group_benchmark(uuid,date)')), false)),
  ('0136_match_rsvp_reschedule_marks', coalesce((to_regclass('public.match_mark_snapshots') is not null), false)),
  ('0137_match_rsvp_notifications', coalesce((to_regproc('public.rsvp_auto_reminders') is not null and to_regproc('public.rsvp_answer_by_telegram') is not null), false)),
  ('0138_extra_cap_validation', coalesce((pg_get_functiondef(to_regprocedure('public.extra_cap(uuid)')) like '%invalid setting extra.cap%'), false)),
  ('0139_match_rsvp_change_notices', coalesce((to_regproc('public.rsvp_notify_players') is not null), false)),
  ('0140_match_rsvp_reminder_window', coalesce((select prosrc ~ '25 hours|r\.last_h' from pg_proc where oid = to_regprocedure('public.rsvp_auto_reminders()')), false)),
  ('0141_booking_integrity', coalesce((to_regproc('public.ind_regulars_overflow') is not null), false)),
  ('0142_extra_sessions_model', coalesce((to_regproc('public.extra_cancel_session') is not null), false)),
  ('0143_regulars_overflow_active_only', coalesce((select position('p.status' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.ind_regulars_overflow(date)')), false)),
  ('0144_notification_directions', coalesce((to_regproc('public.notify_pref_set') is not null), false)),
  ('0145_booking_cancellations', coalesce((to_regproc('public.booking_cancel_refund') is not null), false)),
  ('0146_extra_targets', coalesce((to_regproc('public.extra_target_group') is not null), false)),
  ('0148_booking_notifications', coalesce((to_regproc('public.booking_family_notice') is not null), false)),
  ('0149_booking_waitlist', coalesce((to_regproc('public.waitlist_claim') is not null), false)),
  ('0150_individual_times', coalesce((to_regproc('public.booking_conflicts') is not null), false)),
  ('0151_first_wave', coalesce((to_regproc('public.first_wave_friday') is not null), false)),
  ('0152_waitlist_bot_button', coalesce((to_regproc('public.waitlist_claim_by_telegram') is not null), false)),
  ('0153_champ_guest_match_fee', coalesce((to_regproc('public.guest_match_fee') is not null), false)),
  ('0155_champ_guest_covered_elsewhere', coalesce((to_regproc('public.champ_guest_ids') is not null), false)),
  ('0154_cash_find_players', coalesce((to_regproc('public.cash_find_players') is not null), false)),
  ('0156_cash_day_match_event_payments', coalesce((select position('match_payments' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.cash_day_service(date)')), false)),
  ('0157_eq_add_payment_date_guard', coalesce((select bool_and(position('bad date' in prosrc) > 0) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'eq_add_payment'), false)), -- с 0188 у функции пятый параметр (request_id), поэтому проверяется по имени
  ('0147_status_log_read_any_coach', coalesce((exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'player_status_log' and policyname = 'player_status_log_read' and qual like '%is_any_coach%')), false)),
  ('0158_booking_telegram', coalesce((to_regproc('public.booking_signup_by_telegram') is not null and to_regproc('public.waitlist_join_by_telegram') is not null and to_regproc('public.booking_options_by_telegram') is not null), false)),
  ('0159_consent_model', coalesce((to_regclass('public.parental_consents') is not null and to_regclass('public.parental_consent_events') is not null and to_regclass('public.consent_doc_versions') is not null and to_regproc('public.my_data_consent_ok') is not null and to_regproc('public.consent_doc_versions_no_delete') is not null and coalesce((select position('not in force yet' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.consent_doc_versions_keep_open()')), false)), false)),
  ('0160_camp_self_signup', coalesce((to_regproc('public.camp_parent_register') is not null and to_regproc('public.camp_public') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'camps' and column_name = 'capacity') and to_regclass('public.camp_participant_events') is not null and to_regclass('public.camp_cancel_terms') is not null), false)),
  ('0161_camp_applications', coalesce((to_regclass('public.camp_applications') is not null and to_regproc('public.camp_apply') is not null and to_regproc('public.camp_application_decide') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'camp_participants' and column_name = 'owner_user_id')), false)),
  ('0162_consent_record', coalesce((to_regproc('public.accept_consent') is not null and to_regproc('public.revoke_parent_consent') is not null and exists (select 1 from pg_trigger where tgname = 'consent_links_lock' and not tgisinternal) and coalesce((select position('pg_advisory_xact_lock_shared' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.parental_consent_event_guard()')), false)), false)),
  ('0173_consent_access', coalesce((to_regprocedure('public.parent_access_ok(uuid,uuid)') is not null and to_regclass('public.consent_test_parents') is not null and exists (select 1 from pg_trigger where tgname = 'consent_mode_guard' and not tgisinternal) and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'consent_doc_versions' and column_name = 'coach_contacts')), false)),
  ('0178_guest_visits', coalesce((to_regclass('public.session_guests') is not null and to_regproc('public.session_guest_add') is not null and to_regproc('public.session_guest_set_paid') is not null and to_regproc('public.session_guest_remove') is not null and to_regproc('public.guest_visit_fee') is not null and exists (select 1 from pg_trigger where tgname = 'points_session_guests_sync' and not tgisinternal) and coalesce((select position('session_guests' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.points_reconcile_group_session(uuid)')), false) and coalesce((select position('''visit''' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.cash_report(date,date,text,uuid,text)')), false) and coalesce((select position('''visit''' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.cash_day_service(date)')), false) and coalesce((select position('session_guests' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.parent_calendar(uuid,date,date)')), false) and coalesce((select position('session_guests' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.parent_dues()')), false)), false)),
  ('0175_consent_camp_broadcast_audience', (exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_broadcast_audience(uuid,text,text)') and prosrc like '%parent_access_ok%') and exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_broadcast_targets(uuid,text,text)') and prosrc like '%camp_broadcast_audience%'))),
  ('0165_camp_history_immutable', coalesce((select count(*) = 5 from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('camp_payments_immutable', 'camp_payments_no_truncate', 'camp_payments_insert_guard', 'camp_participants_no_delete', 'camp_participants_no_truncate')) and coalesce((select not has_table_privilege('authenticated', c.oid, 'delete') and not has_table_privilege('service_role', c.oid, 'update') from pg_class c where c.oid = to_regclass('public.camp_payments')), false) and coalesce((select not has_table_privilege('authenticated', c.oid, 'update') from pg_class c where c.oid = to_regclass('public.camp_tariffs')), false), false)),
  ('0166_camp_edit_cancel', coalesce((to_regproc('public.camp_parent_update') is not null and to_regproc('public.camp_parent_cancel') is not null and to_regproc('public.camp_refund') is not null and to_regclass('public.camp_participant_replacements') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'camp_participant_events' and column_name = 'terms_text') and (select count(*) = 2 from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('camp_participant_replacements_no_change', 'camp_participant_replacements_no_truncate')) and exists (select 1 from pg_trigger t join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any(t.tgattr) where t.tgname = 'camp_participants_log' and a.attname = 'amount')), false)),
  ('0167_camp_notifications', coalesce((to_regproc('public.camp_notify_enabled') is not null and (select count(*) = 2 from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('camp_participant_events_notify', 'camp_applications_notify'))), false)),
  ('0168_match_duration_setting', coalesce((select has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure('public.match_duration_minutes()')), false)),
  ('0169_camp_documents', coalesce((to_regclass('public.camp_documents') is not null and to_regproc('public.camp_document_begin') is not null and to_regproc('public.camp_document_finish') is not null and to_regproc('public.camp_document_path') is not null and (select count(*) = 2 from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('camp_documents_no_delete', 'camp_documents_no_truncate'))), false)),
  ('0170_camp_broadcasts', coalesce((to_regclass('public.camp_broadcasts') is not null and to_regproc('public.camp_broadcast_send') is not null and (select count(*) = 4 from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('camp_broadcasts_immutable', 'camp_broadcasts_no_truncate', 'camp_broadcast_messages_immutable', 'camp_broadcast_messages_no_truncate'))), false)),
  ('0171_individual_template_admin', coalesce((select not has_table_privilege('authenticated', c.oid, 'delete') and has_table_privilege('authenticated', c.oid, 'insert') and has_table_privilege('authenticated', c.oid, 'update') from pg_class c where c.oid = to_regclass('public.individual_templates')), false)),
  ('0172_camp_broadcast_audience', coalesce((to_regproc('public.camp_broadcast_audience') is not null and to_regproc('public.camp_broadcast_recipients') is not null), false)),
  ('0174_booking_cancel_notice', coalesce((pg_get_functiondef(to_regprocedure('public.booking_cancel(text,uuid,uuid)')) like '%Отмена записи на занятие%' and pg_get_functiondef(to_regprocedure('public.booking_signup(text,uuid,uuid)')) not like '%Индивидуальные / Дополнительные%'), false)),
  ('0176_consent_claim_check', (exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'notifications' and column_name = 'player_ids') and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'notifications' and column_name = 'consent_check_attempts') and exists (select 1 from pg_proc where oid = to_regprocedure('public.claim_notifications(integer)') and position('parent_access_ok' in prosrc) > 0) and to_regprocedure('public.camp_broadcast_player_ids(uuid,uuid)') is not null)),
  ('0177_ind_autocreate_topic_offset', coalesce((position($$/ 7 + 2) % array_length$$ in pg_get_functiondef(to_regprocedure('public.ind_autocreate(date)'))) > 0), false)),
  ('0179_payment_history_guard', coalesce((
    (select count(*) = 16 from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in (
      'payments_history_guard', 'payments_history_no_truncate', 'payments_history_audit',
      'match_payments_history_guard', 'match_payments_history_no_truncate', 'match_payments_history_audit',
      'tournament_payments_history_guard', 'tournament_payments_history_no_truncate', 'tournament_payments_history_audit',
      'service_payments_history_guard', 'service_payments_history_no_truncate', 'service_payments_history_audit',
      'subscriptions_closed_no_delete', 'players_delete_audit', 'match_fees_player_cascade_guard', 'tournament_fees_player_cascade_guard'))
    and to_regprocedure('public.payment_history_guard()') is not null
    and to_regprocedure('public.payment_history_audit()') is not null
    and to_regprocedure('public.subscription_closure_guard()') is not null
    and to_regprocedure('public.player_delete_audit()') is not null
    and to_regprocedure('public.fee_player_cascade_guard()') is not null
    and coalesce((select not has_table_privilege('authenticated', c.oid, 'delete') from pg_class c where c.oid = to_regclass('public.players')), false)
  ), false)),
  -- #1209: 0180 содержит только REVOKE. Без стандартных выдач Supabase
  -- все 30 запретов могут выполняться уже на 0149. APPLIED означает, что
  -- целевые права выполнены; по ACL нельзя установить историю запуска файла.
  -- Не подменяем проверку прав номером соседней миграции.
  ('0180_function_acl', coalesce((
    select bool_and(case when to_regprocedure('public.' || s) is null then false
                         else not has_function_privilege('anon', to_regprocedure('public.' || s), 'execute') end)
    from unnest(array['apply_match_points(uuid)', 'award_bonus(uuid,integer,text)', 'cancel_link(uuid)', 'debt_start()', 'debtors(date)', 'decide_link(uuid,boolean)', 'delete_match(uuid)', 'erase_parent(uuid)', 'export_my_data()', 'group_parents(uuid)', 'mark_attendance(uuid,jsonb)', 'open_session(uuid,date)', 'parent_debts()', 'recalc_match_points(uuid)', 'reject_data_request(uuid,text)', 'request_data_deletion()', 'request_link(uuid,text)', 'retry_link(uuid)', 'revoke_bonus(uuid)', 'revoke_consent(uuid)', 'rule_for(uuid,text,date)', 'save_match(uuid,uuid,date,text,integer,integer,jsonb)', 'search_players_for_link(text)', 'tariff_for(uuid,uuid,date)', 'tbilisi_day(timestamptz)']) s
  ) and (
    select bool_and(case when to_regprocedure('public.' || s) is null then false
                         else not has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') end)
    from unnest(array['apply_match_points(uuid)', 'debt_start()', 'points_rules_for(uuid,date)', 'rule_for(uuid,text,date)', 'tariff_for(uuid,uuid,date)']) s
  ), false)),
  ('0435_schedule_holiday_manual_resume', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)')
      and position('holiday = false' in p.prosrc) > 0 and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.sdc_holiday_resume(uuid,date)')
      and position('moved_from' in p.prosrc) > 0 and p.prosecdef and p.proconfig = array['search_path=""']
      and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0181_roster_on_date', coalesce((to_regprocedure('public.points_player_on_roster(uuid,date)') is not null and position('points_player_on_roster' in pg_get_functiondef(to_regprocedure('public.mark_attendance(uuid,jsonb)'))) > 0), false)),
  ('0184_notifications_queue_stall', coalesce((to_regprocedure('public.release_notifications(uuid[],uuid)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'notifications' and column_name = 'claim_token') and exists (select 1 from pg_proc where oid = to_regprocedure('public.claim_notifications(integer)') and position('stalled' in prosrc) > 0 and position('parent_access_ok' in prosrc) > 0)), false)),
  ('0185_equipment_order_foundation', coalesce((to_regclass('public.equipment_order_events') is not null and to_regprocedure('public.eq_cancel_order(uuid,text)') is not null and to_regprocedure('public.eq_restore_order(uuid,text)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'equipment_orders' and column_name = 'status_before_cancel') and (select count(*) = 5 from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('equipment_orders_guard', 'equipment_lines_cancelled_freeze', 'equipment_issues_cancelled_freeze', 'equipment_order_events_immutable', 'equipment_order_events_no_truncate'))), false)),
  ('0186_points_legacy_off', coalesce((exists (select 1 from pg_trigger where tgrelid = to_regclass('public.point_events') and tgname = 'point_events_archive_freeze' and not tgisinternal) and not exists (select 1 from pg_trigger where tgrelid = to_regclass('public.point_events') and tgname = 'point_events_notify') and to_regprocedure('public.save_match_tech(uuid,uuid,text,date,text,integer,integer,jsonb,boolean)') is not null and not coalesce((select has_function_privilege('authenticated', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure('public.award_bonus(uuid,integer,text)')), true) and position('points_ledger' in pg_get_functiondef(to_regprocedure('public.export_my_data()'))) > 0), false)),
  ('0183_player_training_history', coalesce((to_regprocedure('public.player_training_history(uuid,date,date)') is not null and has_function_privilege('authenticated', to_regprocedure('public.player_training_history(uuid,date,date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.player_training_history(uuid,date,date)'), 'execute')), false)),
  ('0187_camp_broadcast_participants', coalesce((to_regprocedure('public.camp_broadcast_participant_ids(uuid,uuid)') is not null and to_regprocedure('public.camp_broadcast_unreachable_participants(uuid)') is not null and exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_broadcast_send(uuid,text,text,integer,text)') and position('camp_broadcast_participant_ids' in prosrc) > 0) and exists (select 1 from pg_constraint where conrelid = to_regclass('public.camp_broadcasts') and conname = 'camp_broadcasts_kind_check' and position('participants' in pg_get_constraintdef(oid)) > 0)), false)),
  ('0190_camp_audit_fixes', coalesce(exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_pay(uuid,numeric,text,date,text,text)') and position('not registered' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_update_participant(uuid,uuid,numeric,text,text,text)') and position('cancelled by parent' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_broadcast_send(uuid,text,text,integer,text)') and position('stored' in prosrc) > 0), false)),
  ('0182_camp_tariff_reprice', coalesce((to_regprocedure('public.camp_tariff_reprice_preview(uuid,text,numeric)') is not null and to_regprocedure('public.camp_tariff_reprice_counts(uuid,numeric,numeric)') is not null and pg_get_function_result(to_regprocedure('public.camp_tariff_save(uuid,text,numeric,boolean)')) = 'jsonb'), false)),
  ('0188_equipment_payment_journal', coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'service_payments' and column_name = 'op') and to_regprocedure('public.eq_reverse_payment(uuid,text,uuid)') is not null and to_regprocedure('public.eq_refund(uuid,numeric,date,text,text,uuid)') is not null and to_regprocedure('public.eq_add_payment(uuid,numeric,date,text,uuid)') is not null and (select count(*) = 4 from pg_trigger where tgrelid = to_regclass('public.service_payments') and not tgisinternal and tgenabled = 'O' and tgname in ('service_payments_insert_guard', 'service_payments_paid_sync', 'service_payments_history_guard', 'service_payments_history_audit')) and not has_table_privilege('service_role', to_regclass('public.service_payments'), 'insert') and not has_table_privilege('authenticated', to_regclass('public.equipment_orders'), 'update')), false)),
  ('0189_equipment_opening_balance', coalesce(case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'service_payments' and column_name = 'op') and to_regclass('public.equipment_orders') is not null then (xpath('/row/v/text()', query_to_xml('select not exists (select 1 from public.equipment_orders o where o.paid <> coalesce((select sum(sp.amount) from public.service_payments sp where sp.kind = ''equipment'' and sp.ref_id = o.id), 0)) as v', false, true, '')))[1]::text = 'true' end, false)),
  ('0191_camp_change_log', coalesce(to_regclass('public.camp_change_log') is not null and (select count(*) = 2 from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('camps_change_log', 'camp_tariffs_change_log')) and coalesce((select not has_table_privilege('authenticated', c.oid, 'update') and not has_table_privilege('authenticated', c.oid, 'delete') and not has_table_privilege('authenticated', c.oid, 'insert') from pg_class c where c.oid = to_regclass('public.camps')), false), false)),
  ('0192_coach_remove_match_player', coalesce(to_regprocedure('public.remove_match_player(uuid,uuid)') is not null and has_function_privilege('authenticated', to_regprocedure('public.remove_match_player(uuid,uuid)'), 'execute'), false)),
  ('0193_match_group_team', coalesce(to_regprocedure('public.set_match_team_group(uuid,uuid,boolean)') is not null and has_function_privilege('authenticated', to_regprocedure('public.set_match_team_group(uuid,uuid,boolean)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.set_match_team_group(uuid,uuid,boolean)'), 'execute'), false)),
  ('0194_parent_calendar_history_lifecycle', coalesce((select p.prosrc like '%lifecycle_status%' and p.prosrc like '%points_group_at%' from pg_proc p where p.oid = to_regprocedure('public.parent_calendar(uuid,date,date)')), false)),
  ('0195_event_create_admin_only', coalesce(exists (select 1 from pg_proc where oid = to_regprocedure('public.event_create(text,text,text,date,numeric,uuid)') and position('event_assert_staff' in prosrc) = 0 and position('is_admin()' in prosrc) > 0), false)),
  ('0196_extra_cancel_attended', coalesce(exists (select 1 from pg_proc where oid = to_regprocedure('public.extra_cancel_session(uuid,text)') and position('attendance marked' in prosrc) > 0) and has_function_privilege('authenticated', to_regprocedure('public.extra_cancel_session(uuid,text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.extra_cancel_session(uuid,text)'), 'execute'), false)),
  ('0197_match_fees_sync_played', coalesce(to_regprocedure('public.match_fees_sync_played(uuid)') is not null and has_function_privilege('authenticated', to_regprocedure('public.match_fees_sync_played(uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.match_fees_sync_played(uuid)'), 'execute'), false)),
  ('0198_link_search_words', coalesce(to_regprocedure('public.link_search_norm(text)') is not null and exists (select 1 from pg_proc where oid = to_regprocedure('public.search_players_for_link(text)') and position('link_search_norm' in prosrc) > 0), false)),
  ('0199_link_guardian_cap', coalesce(exists (select 1 from pg_proc where oid = to_regprocedure('public.decide_link(uuid,boolean)') and position('guardian limit reached' in prosrc) > 0), false)),
  ('0200_pay_per_visit', coalesce(to_regclass('public.own_visits') is not null and to_regprocedure('public.own_visit_set_paid(uuid,uuid,boolean,text,numeric,date)') is not null and has_function_privilege('authenticated', to_regprocedure('public.own_visit_set_paid(uuid,uuid,boolean,text,numeric,date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.own_visit_set_paid(uuid,uuid,boolean,text,numeric,date)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.own_visit_fee(uuid)'), 'execute'), false)),
  ('0201_guest_visit_own_fee', coalesce(exists (select 1 from pg_proc where oid = to_regprocedure('public.session_guest_add(uuid,uuid)') and position('own_visit_fee' in prosrc) > 0), false)),
  ('0202_club_events', coalesce(to_regclass('public.club_events') is not null and to_regprocedure('public.club_event_create(text,text,date,time,text,numeric,timestamp,integer,uuid[],text)') is not null and to_regprocedure('public.club_event_current_club()') is not null and has_function_privilege('authenticated', to_regprocedure('public.club_event_create(text,text,date,time,text,numeric,timestamp,integer,uuid[],text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.club_event_create(text,text,date,time,text,numeric,timestamp,integer,uuid[],text)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.club_event_assert_admin()'), 'execute') and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.club_events') and tgname = 'club_events_no_delete' and tgenabled <> 'D') and exists (select 1 from pg_policy where polrelid = to_regclass('public.club_events') and polname = 'club_events_admin_read'), false)),
  ('0203_eq_create_order_idempotent', coalesce(to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)') is not null and to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric)') is null and has_function_privilege('authenticated', to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)'), 'execute'), false)),
  ('0204_club_event_participants', coalesce(to_regclass('public.club_event_participants') is not null and to_regprocedure('public.club_event_participant_add(uuid,uuid,boolean)') is not null and to_regprocedure('public.club_event_group_add(uuid,uuid)') is not null and to_regprocedure('public.club_event_participant_set_price(uuid,numeric,text)') is not null and has_function_privilege('authenticated', to_regprocedure('public.club_event_participant_add(uuid,uuid,boolean)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.club_event_participant_add(uuid,uuid,boolean)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.club_event_seat_guard(public.club_events)'), 'execute') and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.club_event_participants') and tgname = 'club_event_participants_no_delete' and tgenabled <> 'D') and exists (select 1 from pg_proc where oid = to_regprocedure('public.club_event_update(uuid,jsonb,text,boolean)') and position('capacity_below_active' in prosrc) > 0), false)),
  ('0205_eq_bundle_model', coalesce((select count(*) = 5 from information_schema.columns where table_schema = 'public' and table_name = 'equipment_orders' and column_name in ('discount_forfeited', 'manual_adjustment', 'bundle_adjustment', 'discount_state', 'legacy_bundle_id')) and to_regclass('public.equipment_bundles') is not null and to_regclass('public.equipment_bundle_status') is not null and to_regclass('public.equipment_bundle_runs') is not null and to_regclass('public.equipment_bundle_steps') is not null and to_regclass('public.equipment_legacy_bundles') is not null and to_regprocedure('public.eq_bundle_calc(jsonb)') is not null and to_regprocedure('public.eq_bundle_preview(uuid)') is not null and to_regprocedure('public.eq_bundle_recalc(uuid,text)') is not null and to_regprocedure('public.eq_forfeit_reset(uuid,text)') is not null and has_function_privilege('authenticated', to_regprocedure('public.eq_bundle_recalc(uuid,text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_bundle_recalc(uuid,text)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_bundle_run(uuid,text,boolean,text)'), 'execute') and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.equipment_orders') and tgname = 'equipment_orders_zresidual' and tgenabled <> 'D') and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.equipment_orders') and tgname = 'equipment_orders_guard' and tgenabled <> 'D') and exists (select 1 from pg_proc where oid = to_regprocedure('public.eq_orders_guard()') and position('recalc' in prosrc) > 0) and not exists (select 1 from pg_proc where oid = to_regprocedure('public.eq_edit_order(uuid,text,text,boolean,text,numeric)') and position('total below paid' in prosrc) > 0), false)),
  ('0206_visit_month_guests', coalesce(exists (select 1 from pg_proc where oid = to_regprocedure('public.player_visit_month(uuid,date)') and position('session_guests' in prosrc) > 0), false)),
  ('0207_eq_freeze_2c', coalesce(to_regprocedure('public.eq_freeze_2c(jsonb)') is not null and to_regprocedure('public.eq_freeze_2c_fp()') is not null and not has_function_privilege('anon', to_regprocedure('public.eq_freeze_2c(jsonb)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_freeze_2c(jsonb)'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.eq_freeze_2c(jsonb)'), 'execute') and case when to_regclass('public.equipment_bundle_steps') is null then false else coalesce((xpath('/row/c/text()', query_to_xml('select count(*) as c from public.equipment_bundle_steps where step = ''freeze_2c''', false, true, '')))[1]::text = '1', false) end, false)),
  ('0208_eq_auto_recalc', coalesce(to_regprocedure('public.eq_restore_preview(uuid)') is not null and to_regprocedure('public.eq_restore_order(uuid,text,text)') is not null and to_regprocedure('public.eq_bundle_recalc(uuid,text,text)') is not null and to_regprocedure('public.eq_bundle_auto(uuid,text)') is not null and to_regprocedure('public.eq_bundle_run(uuid,text,boolean,text,uuid)') is not null and has_function_privilege('authenticated', to_regprocedure('public.eq_restore_preview(uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_restore_preview(uuid)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_bundle_auto(uuid,text)'), 'execute') and exists (select 1 from pg_proc where oid = to_regprocedure('public.eq_cancel_order(uuid,text)') and position('eq_bundle_auto' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)') and position('eq_bundle_auto' in prosrc) > 0), false)),
  ('0209_player_profile_attributes', coalesce(to_regclass('public.player_profiles') is not null and to_regclass('public.player_profile_history') is not null and to_regclass('public.player_jersey_history') is not null and to_regprocedure('public.player_team(text)') is not null and to_regprocedure('public.current_season_start(date)') is not null and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.player_profiles') and tgname = 'player_profiles_jersey_guard' and tgenabled <> 'D') and exists (select 1 from pg_policy where polrelid = to_regclass('public.player_profiles') and polname = 'player_profiles_read') and has_function_privilege('authenticated', to_regprocedure('public.player_team(text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.player_team(text)'), 'execute') and to_regprocedure('public.player_save(uuid,uuid,jsonb,jsonb)') is not null and has_function_privilege('authenticated', to_regprocedure('public.player_save(uuid,uuid,jsonb,jsonb)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.player_save(uuid,uuid,jsonb,jsonb)'), 'execute'), false)),
  ('0210_club_event_payments', coalesce(to_regprocedure('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)') is not null and to_regprocedure('public.service_payments_event_guard()') is not null and has_function_privilege('authenticated', to_regprocedure('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.service_payments_event_guard()'), 'execute') and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.service_payments') and tgname = 'service_payments_event_guard' and tgenabled <> 'D') and exists (select 1 from pg_constraint where conrelid = to_regclass('public.service_payments') and conname = 'service_payments_kind_check' and position('''event''' in pg_get_constraintdef(oid)) > 0) and exists (select 1 from pg_constraint where conrelid = to_regclass('public.service_payments') and conname = 'service_payments_event_op_check') and exists (select 1 from pg_proc where oid = to_regprocedure('public.cash_report(date,date,text,uuid,text)') and position('Мероприятие' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.cash_day_service(date)') and position('Мероприятие' in prosrc) > 0) and case when to_regclass('public.club_events') is null then false else coalesce((xpath('/row/c/text()', query_to_xml('select count(*) as c from public.service_payments sp where sp.kind = ''event'' and not exists (select 1 from public.club_events e where e.id = sp.ref_id)', false, true, '')))[1]::text = '0', false) end, false)),
  ('0211_club_event_delete_draft', coalesce(to_regprocedure('public.club_event_delete_draft(uuid)') is not null and to_regprocedure('public.club_event_deleted_frozen()') is not null and has_function_privilege('authenticated', to_regprocedure('public.club_event_delete_draft(uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.club_event_delete_draft(uuid)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.club_event_deleted_frozen()'), 'execute') and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.club_events') and tgname = 'club_events_deleted_frozen' and tgenabled <> 'D') and exists (select 1 from pg_constraint where conrelid = to_regclass('public.club_events') and conname = 'club_events_status_check' and position('''deleted''' in pg_get_constraintdef(oid)) > 0), false)),
  ('0212_set_my_role_confirm', coalesce(to_regprocedure('public.set_my_role(text)') is not null and exists (select 1 from pg_proc where oid = to_regprocedure('public.set_my_role(text)') and position('profile_missing' in prosrc) > 0) and has_function_privilege('authenticated', to_regprocedure('public.set_my_role(text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.set_my_role(text)'), 'execute'), false)),
  ('0213_own_visits_backfill', coalesce(to_regprocedure('public.own_visits_backfill(uuid)') is not null and not has_function_privilege('authenticated', to_regprocedure('public.own_visits_backfill(uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.own_visits_backfill(uuid)'), 'execute') and exists (select 1 from pg_proc where oid = to_regprocedure('public.player_set_pay_mode(uuid, text, date)') and position('own_visits_backfill' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.own_visits_backfill(uuid)') and position('for update' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.attendance_own_visit_sync()') and position('for share' in prosrc) > 0), false)),
  ('0214_payment_idempotency', coalesce(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'payments' and column_name = 'request_id') and to_regclass('public.payments_request_uq') is not null and to_regprocedure('public.payment_add(uuid,uuid,numeric,date,text,date)') is not null and has_function_privilege('authenticated', to_regprocedure('public.payment_add(uuid,uuid,numeric,date,text,date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.payment_add(uuid,uuid,numeric,date,text,date)'), 'execute'), false)),
  ('0215_my_children', coalesce(to_regprocedure('public.my_children()') is not null and has_function_privilege('authenticated', to_regprocedure('public.my_children()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.my_children()'), 'execute') and exists (select 1 from pg_proc where oid = to_regprocedure('public.my_children()') and position('parent_access_ok' in prosrc) > 0), false)),
  ('0216_payment_set_method', coalesce(to_regprocedure('public.payment_set_method(uuid,text,text)') is not null and has_function_privilege('authenticated', to_regprocedure('public.payment_set_method(uuid,text,text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.payment_set_method(uuid,text,text)'), 'execute') and exists (select 1 from pg_proc where oid = to_regprocedure('public.payment_set_method(uuid,text,text)') and position('payments_history_audit' in prosrc) > 0), false)),
  ('0217_link_screens', coalesce(to_regprocedure('public.my_link_requests()') is not null and to_regprocedure('public.my_pending_consents()') is not null and has_function_privilege('authenticated', to_regprocedure('public.my_link_requests()'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.my_pending_consents()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.my_link_requests()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.my_pending_consents()'), 'execute'), false)),
  ('0218_parent_tg_username', coalesce(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'users' and column_name = 'telegram_username') and to_regprocedure('public.group_parent_usernames(uuid)') is not null and has_function_privilege('authenticated', to_regprocedure('public.group_parent_usernames(uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.group_parent_usernames(uuid)'), 'execute'), false)),
  ('0219_player_group_since', coalesce(to_regprocedure('public.player_group_since(uuid,date,boolean)') is not null and has_function_privilege('authenticated', to_regprocedure('public.player_group_since(uuid,date,boolean)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.player_group_since(uuid,date,boolean)'), 'execute'), false)),
  ('0220_notifications_finish_lease', coalesce(to_regprocedure('public.finish_notification(uuid,boolean,text,boolean,uuid)') is not null and to_regprocedure('public.finish_notification(uuid,boolean,text,boolean)') is null and to_regprocedure('public.renew_notifications(uuid,uuid)') is not null and has_function_privilege('service_role', to_regprocedure('public.finish_notification(uuid,boolean,text,boolean,uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.finish_notification(uuid,boolean,text,boolean,uuid)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.finish_notification(uuid,boolean,text,boolean,uuid)'), 'execute') and has_function_privilege('service_role', to_regprocedure('public.renew_notifications(uuid,uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.renew_notifications(uuid,uuid)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.renew_notifications(uuid,uuid)'), 'execute') and coalesce((select p.prosecdef and p.proconfig @> array['search_path=public'] from pg_proc p where p.oid = to_regprocedure('public.finish_notification(uuid,boolean,text,boolean,uuid)')), false) and coalesce((select p.prosecdef and p.proconfig @> array['search_path=public'] from pg_proc p where p.oid = to_regprocedure('public.renew_notifications(uuid,uuid)')), false), false)),
  ('0221_visit_discount', coalesce(to_regprocedure('public.session_guest_discount(uuid,uuid,numeric,text)') is not null and has_function_privilege('authenticated', to_regprocedure('public.session_guest_discount(uuid,uuid,numeric,text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.session_guest_discount(uuid,uuid,numeric,text)'), 'execute') and exists (select 1 from pg_constraint where conrelid = to_regclass('public.fee_discount_log') and conname = 'fee_discount_log_kind_check' and position('visit' in pg_get_constraintdef(oid)) > 0), false)),
  ('0222_is_admin_pg_temp_hardening', coalesce((select p.prosecdef and (p.proconfig @> array['search_path=public, pg_temp'] or p.proconfig = array['search_path=""']) and position('public.users' in p.prosrc) > 0 and position('public.current_user_id()' in p.prosrc) > 0 from pg_proc p where p.oid = to_regprocedure('public.is_admin()')), false)),
  ('0223_match_rating_points', coalesce(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'match_players' and column_name = 'performance_rating') and to_regprocedure('public.match_rating_check(uuid)') is not null and position('performance_rating' in (select p.prosrc from pg_proc p where p.oid = to_regprocedure('public.points_reconcile_match(uuid)'))) > 0 and position('performance_rating' in (select p.prosrc from pg_proc p where p.oid = to_regprocedure('public.save_match(uuid,uuid,date,text,integer,integer,jsonb)'))) > 0, false)),
  ('0224_points_rules_match_rating', coalesce(case when to_regclass('public.points_rule_versions') is not null and to_regclass('public.clubs') is not null then (xpath('/row/v/text()', query_to_xml('select exists (select 1 from public.points_rule_versions v where v.effective_from = date ''2026-12-01'') and not exists (select 1 from public.points_rule_versions v where v.effective_from = date ''2026-12-01'' and v.params #>> ''{match,model}'' is distinct from ''rating'') and not exists (select 1 from public.clubs c where not exists (select 1 from public.points_rule_versions v where v.club_id = c.id and v.effective_from = date ''2026-12-01'')) as v', false, true, '')))[1]::text = 'true' end, false)),
  ('0225_remove_match_player_club', coalesce((select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.remove_match_player(uuid,uuid)'), to_regprocedure('public.save_match(uuid,uuid,date,text,integer,integer,jsonb)'), to_regprocedure('public.set_match_technical(uuid,boolean)'), to_regprocedure('public.delete_match(uuid)')) and p.prosecdef and position('uclub := club_event_current_club()' in p.prosrc) > 0 and position('uclub is distinct from' in p.prosrc) > 0 and p.proconfig @> array['search_path=public, pg_temp'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.is_any_coach()') and p.prosecdef and (p.proconfig @> array['search_path=public, pg_temp'] or p.proconfig = array['search_path=""']) and position('public.coach_groups' in p.prosrc) > 0 and position('public.current_user_id()' in p.prosrc) > 0 and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_event_current_club()') and p.prosecdef and (p.proconfig @> array['search_path=public, pg_temp'] or p.proconfig = array['search_path=""']) and position('public.users' in p.prosrc) > 0 and position('public.clubs' in p.prosrc) > 0 and position('public.current_user_id()' in p.prosrc) > 0 and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.save_match_team(text,date,text,integer,integer,jsonb)') and p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'] and position('club := club_event_current_club()' in p.prosrc) > 0 and position('order by c.id' in p.prosrc) = 0 and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')), false)),
  ('0226_match_rsvp_fee', coalesce(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'matches' and column_name = 'fee') and to_regprocedure('public.rsvp_fee_assign(uuid,uuid[])') is not null and to_regprocedure('public.match_rsvp_create_draft(uuid,text,text,text,timestamptz,text,text,text,uuid,numeric)') is not null, false)),
  ('0227_match_unified_pr2', coalesce((select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.match_rsvp_cancel(uuid,text)'), to_regprocedure('public.match_rsvp_reschedule(uuid,timestamptz,text,text)'), to_regprocedure('public.match_rsvp_update(uuid,jsonb)'), to_regprocedure('public.save_match(uuid,uuid,date,text,integer,integer,jsonb)')) and p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'] and ((p.proname in ('match_rsvp_cancel', 'match_rsvp_reschedule', 'match_rsvp_update') and position('only admin can cancel or reschedule' in p.prosrc) > 0) or (p.proname = 'save_match' and position('match is a draft' in p.prosrc) > 0)) and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')), false)),
  ('0228_own_visits_boundaries', coalesce(exists (select 1 from pg_proc where oid = to_regprocedure('public.own_visits_backfill(uuid)') and position('''training''' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.player_set_pay_mode(uuid, text, date)') and position('club_event_current_club' in prosrc) > 0) and (select count(*) = 3 from pg_proc p where p.oid in (to_regprocedure('public.own_visits_backfill(uuid)'), to_regprocedure('public.attendance_own_visit_sync()'), to_regprocedure('public.player_set_pay_mode(uuid, text, date)')) and p.prosecdef and p.proconfig in (array['search_path=public, pg_temp'], array['search_path=""'])), false)),
  ('0229_pay_mode_until', coalesce(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'players' and column_name = 'pay_mode_until') and to_regprocedure('public.player_per_visit_day(uuid,date)') is not null and exists (select 1 from pg_proc where oid = to_regprocedure('public.player_set_pay_mode(uuid, text, date)') and position('pay_mode_until' in prosrc) > 0) and (select count(*) = 7 from pg_proc p where p.oid in (to_regprocedure('public.player_per_visit_month(uuid,date)'), to_regprocedure('public.player_per_visit_day(uuid,date)'), to_regprocedure('public.own_visits_backfill(uuid)'), to_regprocedure('public.attendance_own_visit_sync()'), to_regprocedure('public.player_set_pay_mode(uuid,text,date)'), to_regprocedure('public.session_guest_add(uuid,uuid)'), to_regprocedure('public.player_visit_month(uuid,date)')) and p.prosecdef and p.proconfig in (array['search_path=public, pg_temp'], array['search_path=""'])) and has_function_privilege('authenticated', to_regprocedure('public.player_set_pay_mode(uuid,text,date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.player_set_pay_mode(uuid,text,date)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.player_per_visit_month(uuid,date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.player_per_visit_month(uuid,date)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.player_per_visit_day(uuid,date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.player_per_visit_day(uuid,date)'), 'execute'), false)),
  ('0230_next_month_due', coalesce(to_regprocedure('public.debt_month_limit(uuid,boolean,date)') is not null and exists (select 1 from pg_proc where oid = to_regprocedure('public.debtors(date)') and position('debt_month_limit' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.parent_debts()') and position('debt_month_limit' in prosrc) > 0) and (select count(*) = 3 from pg_proc p where p.oid in (to_regprocedure('public.debt_month_limit(uuid,boolean,date)'), to_regprocedure('public.debtors(date)'), to_regprocedure('public.parent_debts()')) and p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']) and not has_function_privilege('authenticated', to_regprocedure('public.debt_month_limit(uuid,boolean,date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.debt_month_limit(uuid,boolean,date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.debtors(date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.parent_debts()'), 'execute'), false)),
  ('0231_camp_refund_idempotency', coalesce(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'camp_payments' and column_name = 'request_id') and to_regclass('public.camp_payments_request_uq') is not null and coalesce(to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid)'), to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)')) is not null and to_regprocedure('public.camp_refund(uuid,numeric,date,text)') is null and has_function_privilege('authenticated', coalesce(to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid)'), to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)')), 'execute') and not has_function_privilege('anon', coalesce(to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid)'), to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)')), 'execute') and (select p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'] from pg_proc p where p.oid = coalesce(to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid)'), to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)'))), false)),
  ('0232_fee_pay_serialization', coalesce((select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.event_pay(uuid,uuid[],numeric,date,text,text)'), to_regprocedure('public.match_pay(uuid,uuid[],numeric,date,text,text)')) and p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'] and position('for update' in lower(p.prosrc)) > 0 and position('order by x' in lower(p.prosrc)) > 0 and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('public', p.oid, 'execute')), false)),
  ('0233_match_fee_played_only', coalesce(to_regprocedure('public.match_fees_apply_played(uuid)') is not null and exists (select 1 from pg_proc where oid = to_regprocedure('public.save_match(uuid,uuid,date,text,integer,integer,jsonb)') and position('match_fees_apply_played' in prosrc) > 0) and not has_function_privilege('authenticated', to_regprocedure('public.match_fees_apply_played(uuid)'), 'execute'), false)),
  ('0234_match_fee_set_started', coalesce((select p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'] and position('match not started' in p.prosrc) > 0 and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('public', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure('public.match_fee_set_started(uuid,numeric)')), false)),
  ('0236_revoke_consent_idempotent', coalesce((select p.prosecdef and p.proconfig @> array['search_path=""'] and position('changed' in p.prosrc) > 0 and position('public.current_user_id()' in p.prosrc) > 0 and position('public.consent_new_model_for(' in p.prosrc) > 0 and position('public.player_guardians' in p.prosrc) > 0 and position('public.revoke_parent_consent(' in p.prosrc) > 0 and position('public.link_requests' in p.prosrc) > 0 and position('public.audit_log' in p.prosrc) > 0 and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('public', p.oid, 'execute') from pg_proc p where p.oid = to_regprocedure('public.revoke_consent(uuid)')), false)),
  ('0237_eq_sizes_location', coalesce(to_regclass('public.equipment_sizes') is not null and (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.equipment_sizes')) and not has_table_privilege('authenticated', to_regclass('public.equipment_sizes'), 'select') and not has_table_privilege('anon', to_regclass('public.equipment_sizes'), 'select') and (select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.eq_kit_sizes()'), to_regprocedure('public.eq_sizes_save(text,text[])'), to_regprocedure('public.eq_size_assert(uuid,text,text)'), to_regprocedure('public.eq_player_location(uuid)')) and p.prosecdef and p.proconfig = array['search_path=""']) and to_regprocedure('public.eq_kit_sizes()') is not null and to_regprocedure('public.eq_sizes_save(text,text[])') is not null and to_regprocedure('public.eq_size_assert(uuid,text,text)') is not null and to_regprocedure('public.eq_player_location(uuid)') is not null and has_function_privilege('authenticated', to_regprocedure('public.eq_kit_sizes()'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.eq_sizes_save(text,text[])'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_kit_sizes()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_sizes_save(text,text[])'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_size_assert(uuid,text,text)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_player_location(uuid)'), 'execute'), false)),
  ('0238_eq_parent_order', coalesce(to_regclass('public.equipment_order_batches') is not null and (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.equipment_order_batches')) and not has_table_privilege('authenticated', to_regclass('public.equipment_order_batches'), 'select') and not has_table_privilege('anon', to_regclass('public.equipment_order_batches'), 'select') and (select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.eq_parent_create_order(uuid,jsonb,text,text,uuid)'), to_regprocedure('public.eq_parent_create_batch(jsonb,uuid)'), to_regprocedure('public.eq_parent_make_order(uuid,jsonb,text,text,uuid)'), to_regprocedure('public.eq_parent_batch_key(uuid,uuid)')) and p.prosecdef and p.proconfig = array['search_path=""']) and has_function_privilege('authenticated', to_regprocedure('public.eq_parent_create_order(uuid,jsonb,text,text,uuid)'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.eq_parent_create_batch(jsonb,uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_parent_create_order(uuid,jsonb,text,text,uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_parent_create_batch(jsonb,uuid)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_parent_make_order(uuid,jsonb,text,text,uuid)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_parent_batch_key(uuid,uuid)'), 'execute'), false)),
  ('0239_camp_service_role_privileges', coalesce(to_regclass('public.camps') is not null and to_regclass('public.camp_applications') is not null and has_table_privilege('service_role', to_regclass('public.camps'), 'select') and has_table_privilege('service_role', to_regclass('public.camp_applications'), 'select') and not has_table_privilege('service_role', to_regclass('public.camps'), 'insert,update,delete,truncate') and not has_table_privilege('service_role', to_regclass('public.camp_applications'), 'insert,update,delete,truncate'), false)),
  ('0240_owner_foundation', coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('owner_private.grants')) and not exists (select 1 from (select 'schema:' || r from pg_namespace n cross join unnest(array['anon', 'authenticated', 'service_role']) r where n.nspname = 'owner_private' and (has_schema_privilege(r, n.oid, 'usage') or has_schema_privilege(r, n.oid, 'create')) union all select 'schema:PUBLIC' from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a where n.nspname = 'owner_private' and a.grantee = 0 union all select 'table:' || c.relname || ':' || r from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r where n.nspname = 'owner_private' and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f') and (has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate,references,trigger') or has_any_column_privilege(r, c.oid, 'select,insert,update,references')) union all select 'table:' || c.relname || ':PUBLIC' from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where n.nspname = 'owner_private' and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f') and a.grantee = 0 union all select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r where n.nspname = 'owner_private' and has_function_privilege(r, p.oid, 'execute') union all select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where n.nspname = 'owner_private' and a.grantee = 0 union all select 'column:' || c.relname || '.' || a.attname || ':PUBLIC' from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace, aclexplode(a.attacl) x where n.nspname = 'owner_private' and a.attnum > 0 and not a.attisdropped and a.attacl is not null and x.grantee = 0 union all select 'public.owner_me:' || r from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid = to_regprocedure('public.owner_me()') and has_function_privilege(r, p.oid, 'execute') union all select 'public.owner_me:PUBLIC' from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = to_regprocedure('public.owner_me()') and a.grantee = 0) q) and (select count(*) = 6 from pg_proc p where p.oid in (to_regprocedure('owner_private.is_owner(uuid)'), to_regprocedure('owner_private.require_owner(uuid)'), to_regprocedure('owner_private.grants_guard()'), to_regprocedure('owner_private.grants_truncate_guard()'), to_regprocedure('owner_private.grants_audit()'), to_regprocedure('public.owner_me()')) and p.prosecdef and p.proconfig = array['search_path=""']) and (select count(*) = 3 from pg_trigger t where t.tgrelid = to_regclass('owner_private.grants') and not t.tgisinternal) and has_function_privilege('authenticated', to_regprocedure('public.owner_me()'), 'execute'), false)),
  ('0241_eq_order_alerts', coalesce(to_regclass('public.equipment_sewing_batches') is not null and (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.equipment_sewing_batches')) and not has_table_privilege('authenticated', to_regclass('public.equipment_sewing_batches'), 'select') and not has_table_privilege('anon', to_regclass('public.equipment_sewing_batches'), 'select') and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'equipment_orders' and column_name = 'digest_sent_at') and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'equipment_order_lines' and column_name = 'sewing_batch_id') and (select count(*) = 8 from pg_proc p where p.oid in (to_regprocedure('public.eq_digest_run()'), to_regprocedure('public.eq_sewing_summary()'), to_regprocedure('public.eq_sewing_mark(uuid[],uuid)'), to_regprocedure('public.eq_sewing_unmark(uuid)'), to_regprocedure('public.eq_digest_enabled(uuid)'), to_regprocedure('public.eq_notify_each_enabled(uuid)'), to_regprocedure('public.eq_notify_each_order()'), to_regprocedure('public.eq_sewing_lines_reset()')) and p.prosecdef and p.proconfig in (array['search_path=public, pg_temp'], array['search_path=""'])) and has_function_privilege('service_role', to_regprocedure('public.eq_digest_run()'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_digest_run()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_digest_run()'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.eq_sewing_summary()'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.eq_sewing_mark(uuid[],uuid)'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.eq_sewing_unmark(uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_sewing_summary()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_sewing_mark(uuid[],uuid)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_sewing_unmark(uuid)'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.eq_sewing_summary()'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_digest_enabled(uuid)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_notify_each_order()'), 'execute') and exists (select 1 from pg_trigger where tgname = 'equipment_orders_notify_each' and tgrelid = to_regclass('public.equipment_orders')) and exists (select 1 from pg_trigger where tgname = 'equipment_lines_sewing_reset' and tgrelid = to_regclass('public.equipment_order_lines')), false)),
  ('0242_owner_income', coalesce((select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.owner_income_summary(date,date)'), to_regprocedure('public.owner_income_list(date,date,text,integer,integer)'), to_regprocedure('owner_private.income_guard(date,date)'), to_regprocedure('owner_private.income_rows(uuid[],date,date)')) and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']) and coalesce(has_function_privilege('authenticated', to_regprocedure('public.owner_income_summary(date,date)'), 'execute'), false) and coalesce(has_function_privilege('authenticated', to_regprocedure('public.owner_income_list(date,date,text,integer,integer)'), 'execute'), false) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid in (to_regprocedure('public.owner_income_summary(date,date)'), to_regprocedure('public.owner_income_list(date,date,text,integer,integer)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid in (to_regprocedure('owner_private.income_guard(date,date)'), to_regprocedure('owner_private.income_rows(uuid[],date,date)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid in (to_regprocedure('public.owner_income_summary(date,date)'), to_regprocedure('public.owner_income_list(date,date,text,integer,integer)'), to_regprocedure('owner_private.income_guard(date,date)'), to_regprocedure('owner_private.income_rows(uuid[],date,date)')) and a.grantee = 0), false)),
  ('0243_owner_income_breakdown', coalesce((select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.owner_income_breakdown(date,date,date,date)'), to_regprocedure('owner_private.income_dims(uuid[],date,date)')) and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']) and coalesce(has_function_privilege('authenticated', to_regprocedure('public.owner_income_breakdown(date,date,date,date)'), 'execute'), false) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid = to_regprocedure('public.owner_income_breakdown(date,date,date,date)') and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)') and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid in (to_regprocedure('public.owner_income_breakdown(date,date,date,date)'), to_regprocedure('owner_private.income_dims(uuid[],date,date)')) and a.grantee = 0), false)),
  ('0244_camp_broadcast_unregistered', coalesce(exists (select 1 from pg_constraint where conrelid = to_regclass('public.camp_broadcasts') and conname = 'camp_broadcasts_kind_check' and position('unregistered' in pg_get_constraintdef(oid)) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_broadcast_check(uuid,text,text)') and position('unregistered' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_broadcast_audience(uuid,text,text)') and position('unregistered' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_broadcast_preview(uuid,text,text)') and position('unregistered' in prosrc) > 0) and exists (select 1 from pg_proc where oid = to_regprocedure('public.camp_broadcast_send(uuid,text,text,integer,text)') and position('stored' in prosrc) > 0 and position('camp_broadcast_check' in prosrc) > 0) and has_function_privilege('authenticated', to_regprocedure('public.camp_broadcast_preview(uuid,text,text)'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.camp_broadcast_send(uuid,text,text,integer,text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.camp_broadcast_preview(uuid,text,text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.camp_broadcast_send(uuid,text,text,integer,text)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.camp_broadcast_check(uuid,text,text)'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.camp_broadcast_audience(uuid,text,text)'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.camp_broadcast_check(uuid,text,text)'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.camp_broadcast_audience(uuid,text,text)'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.camp_broadcast_preview(uuid,text,text)'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.camp_broadcast_send(uuid,text,text,integer,text)'), 'execute') and not exists (select 1 from pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) a where pr.oid in (to_regprocedure('public.camp_broadcast_check(uuid,text,text)'), to_regprocedure('public.camp_broadcast_audience(uuid,text,text)'), to_regprocedure('public.camp_broadcast_preview(uuid,text,text)'), to_regprocedure('public.camp_broadcast_send(uuid,text,text,integer,text)')) and a.grantee = 0 and a.privilege_type = 'EXECUTE') and not has_function_privilege('anon', to_regprocedure('public.camp_broadcast_check(uuid,text,text)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.camp_broadcast_audience(uuid,text,text)'), 'execute'), false)),
  ('0245_eq_parent_edit_cancel', coalesce((select pg_get_constraintdef(c.oid) like '%''edit''%' and pg_get_constraintdef(c.oid) like '%''sewing_mark''%' and pg_get_constraintdef(c.oid) like '%''sewing_unmark''%' from pg_constraint c where c.conrelid = to_regclass('public.equipment_order_events') and c.conname = 'equipment_order_events_event_check') and (select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.eq_parent_edit_order(uuid,jsonb,text,text)'), to_regprocedure('public.eq_parent_cancel_order(uuid,text)'), to_regprocedure('public.eq_parent_lock_order(uuid,boolean)'), to_regprocedure('public.eq_parent_lines_snapshot(uuid)')) and p.prosecdef and p.proconfig = array['search_path=""']) and (select bool_and(has_function_privilege(r, to_regprocedure(f.fn), 'execute') = (r = 'authenticated' and f.pub)) from (values ('public.eq_parent_edit_order(uuid,jsonb,text,text)', true), ('public.eq_parent_cancel_order(uuid,text)', true), ('public.eq_parent_lock_order(uuid,boolean)', false), ('public.eq_parent_lines_snapshot(uuid)', false)) f(fn, pub) cross join unnest(array['public', 'anon', 'authenticated', 'service_role']) r), false)),
  ('0246_eq_digest_admin_orders', coalesce(to_regprocedure('public.eq_digest_run()') is not null and pg_get_functiondef(to_regprocedure('public.eq_digest_run()')) not like '%source = ''parent''%' and has_function_privilege('service_role', to_regprocedure('public.eq_digest_run()'), 'execute') and not has_function_privilege('authenticated', to_regprocedure('public.eq_digest_run()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_digest_run()'), 'execute'), false)),
  ('0247_definer_batch1', coalesce((select count(*) = 26 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible') and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']), false)),
  ('0248_player_added_date', coalesce((select count(*) = 5 from pg_proc p where p.oid in (to_regprocedure('public.debtors(date)'), to_regprocedure('public.parent_debts()'), to_regprocedure('public.create_subscription_month(date)'), to_regprocedure('public.subscription_month_auto(date)'), to_regprocedure('public.points_player_on_roster(uuid,date)')) and position('player_added' in p.prosrc) > 0) and to_regprocedure('public.player_added_day(uuid)') is not null and to_regprocedure('public.player_added_month(uuid)') is not null, false)),
  ('0249_eq_admin_edit_journal', coalesce((select count(*) = 6 from pg_proc p where p.oid in (to_regprocedure('public.eq_edit_order(uuid,text,text,boolean,text,numeric)'), to_regprocedure('public.eq_edit_line(uuid,text,int)'), to_regprocedure('public.eq_add_line(uuid,text,text,int)'), to_regprocedure('public.eq_delete_line(uuid)'), to_regprocedure('public.eq_edit_snapshot(uuid)'), to_regprocedure('public.eq_admin_edit_log(uuid,text,jsonb)')) and p.prosecdef and p.proconfig = array['search_path=""']) and (select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.eq_edit_order(uuid,text,text,boolean,text,numeric)'), to_regprocedure('public.eq_edit_line(uuid,text,int)'), to_regprocedure('public.eq_add_line(uuid,text,text,int)'), to_regprocedure('public.eq_delete_line(uuid)')) and position('eq_admin_edit_log' in p.prosrc) > 0) and (select bool_and(has_function_privilege(r, to_regprocedure(f.fn), 'execute') = (r = 'authenticated' and f.pub)) from (values ('public.eq_edit_order(uuid,text,text,boolean,text,numeric)', true), ('public.eq_edit_line(uuid,text,int)', true), ('public.eq_add_line(uuid,text,text,int)', true), ('public.eq_delete_line(uuid)', true), ('public.eq_edit_snapshot(uuid)', false), ('public.eq_admin_edit_log(uuid,text,jsonb)', false)) f(fn, pub) cross join unnest(array['public', 'anon', 'authenticated', 'service_role']) r), false)),
  ('0250_owner_expenses', coalesce((to_regclass('owner_private.expenses') is not null and to_regclass('owner_private.expense_categories') is not null and (select count(*) = 12 from pg_proc p where p.oid in (to_regprocedure('public.owner_expense_categories()'), to_regprocedure('public.owner_expense_category_save(uuid,text)'), to_regprocedure('public.owner_expense_category_archive(uuid,boolean)'), coalesce(to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)')), to_regprocedure('public.owner_expense_update(uuid,uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_void(uuid,text)'), to_regprocedure('public.owner_expense_list(date,date,uuid,text,boolean,integer,integer)'), to_regprocedure('public.owner_expense_summary(date,date)'), to_regprocedure('owner_private.expense_club()'), to_regprocedure('owner_private.expense_period(date,date)'), to_regprocedure('owner_private.expense_to_json(owner_private.expenses)'), to_regprocedure('owner_private.expense_check(uuid,uuid,uuid,date,numeric,text,text,text)')) and p.prosecdef and p.proconfig = array['search_path=""']) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid in (to_regprocedure('public.owner_expense_categories()'), to_regprocedure('public.owner_expense_category_save(uuid,text)'), to_regprocedure('public.owner_expense_category_archive(uuid,boolean)'), coalesce(to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)')), to_regprocedure('public.owner_expense_update(uuid,uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_void(uuid,text)'), to_regprocedure('public.owner_expense_list(date,date,uuid,text,boolean,integer,integer)'), to_regprocedure('public.owner_expense_summary(date,date)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p where p.oid in (to_regprocedure('public.owner_expense_categories()'), to_regprocedure('public.owner_expense_category_save(uuid,text)'), to_regprocedure('public.owner_expense_category_archive(uuid,boolean)'), coalesce(to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)')), to_regprocedure('public.owner_expense_update(uuid,uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_void(uuid,text)'), to_regprocedure('public.owner_expense_list(date,date,uuid,text,boolean,integer,integer)'), to_regprocedure('public.owner_expense_summary(date,date)')) and not has_function_privilege('authenticated', p.oid, 'execute')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid in (to_regprocedure('owner_private.expense_club()'), to_regprocedure('owner_private.expense_period(date,date)'), to_regprocedure('owner_private.expense_to_json(owner_private.expenses)'), to_regprocedure('owner_private.expense_check(uuid,uuid,uuid,date,numeric,text,text,text)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid in (to_regprocedure('public.owner_expense_categories()'), to_regprocedure('public.owner_expense_category_save(uuid,text)'), to_regprocedure('public.owner_expense_category_archive(uuid,boolean)'), coalesce(to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)')), to_regprocedure('public.owner_expense_update(uuid,uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_void(uuid,text)'), to_regprocedure('public.owner_expense_list(date,date,uuid,text,boolean,integer,integer)'), to_regprocedure('public.owner_expense_summary(date,date)'), to_regprocedure('owner_private.expense_club()'), to_regprocedure('owner_private.expense_period(date,date)'), to_regprocedure('owner_private.expense_to_json(owner_private.expenses)'), to_regprocedure('owner_private.expense_check(uuid,uuid,uuid,date,numeric,text,text,text)')) and a.grantee = 0) and not exists (select 1 from unnest(array[to_regclass('owner_private.expenses'), to_regclass('owner_private.expense_categories')]) t(o) cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr where has_table_privilege(r, t.o, pr))), false)),
  ('0251_player_joined_on', coalesce(to_regprocedure('public.player_added_day(uuid)') is not null and exists (select 1 from pg_attribute where attrelid = to_regclass('public.players') and attname = 'joined_on' and not attisdropped) and position('joined_on' in pg_get_functiondef(to_regprocedure('public.player_added_day(uuid)'))) > 0, false)),
  ('0252_eq_sewing_skip_issued', coalesce(to_regprocedure('public.eq_sewing_summary()') is not null and regexp_replace(lower(pg_get_functiondef(to_regprocedure('public.eq_sewing_summary()'))), '\s+', ' ', 'g') like '%and not exists (select 1 from public.equipment_issues i where i.order_id = l.order_id and i.kit = l.kit)%' and has_function_privilege('authenticated', to_regprocedure('public.eq_sewing_summary()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_sewing_summary()'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.eq_sewing_summary()'), 'execute'), false)),
  ('0253_roster_by_group_history', coalesce(to_regprocedure('public.group_roster_on_date(uuid,date)') is not null and has_function_privilege('authenticated', to_regprocedure('public.group_roster_on_date(uuid,date)'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.group_roster_on_date(uuid,date)'), 'execute') and position('points_group_at' in pg_get_functiondef(to_regprocedure('public.mark_attendance(uuid,jsonb)'))) > 0, false)),
  ('0254_eq_parent_orders', coalesce((select count(*) = 1 from pg_proc p where p.oid = to_regprocedure('public.eq_parent_orders(uuid)') and p.prosecdef and p.proconfig = array['search_path=""'] and p.provolatile = 's') and (select bool_and(has_function_privilege(r, to_regprocedure('public.eq_parent_orders(uuid)'), 'execute') = (r = 'authenticated')) from unnest(array['public', 'anon', 'authenticated', 'service_role']) r), false)),
  ('0255_guest_joined_date', coalesce((select position('else p.joined_on' in lower(pr.prosrc)) > 0 from pg_proc pr where pr.oid = to_regprocedure('public.player_added_day(uuid)')), false)),
  ('0256_owner_expense_templates', coalesce((to_regclass('owner_private.expense_templates') is not null and exists (select 1 from pg_attribute a where a.attrelid = to_regclass('owner_private.expenses') and a.attname = 'template_id' and not a.attisdropped) and (select count(*) = 7 from pg_proc p where p.oid in (to_regprocedure('public.owner_expense_templates(boolean)'), to_regprocedure('public.owner_expense_template_save(uuid,text,uuid,numeric,text,text,text)'), to_regprocedure('public.owner_expense_template_archive(uuid,boolean)'), to_regprocedure('public.owner_expense_template_delete(uuid)'), coalesce(to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)')), to_regprocedure('owner_private.expense_template_check(uuid,uuid,uuid,numeric,text,text,text)'), to_regprocedure('owner_private.expense_template_to_json(owner_private.expense_templates)')) and p.prosecdef and p.proconfig = array['search_path=""']) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid in (to_regprocedure('public.owner_expense_templates(boolean)'), to_regprocedure('public.owner_expense_template_save(uuid,text,uuid,numeric,text,text,text)'), to_regprocedure('public.owner_expense_template_archive(uuid,boolean)'), to_regprocedure('public.owner_expense_template_delete(uuid)'), coalesce(to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)'))) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p where p.oid in (to_regprocedure('public.owner_expense_templates(boolean)'), to_regprocedure('public.owner_expense_template_save(uuid,text,uuid,numeric,text,text,text)'), to_regprocedure('public.owner_expense_template_archive(uuid,boolean)'), to_regprocedure('public.owner_expense_template_delete(uuid)'), coalesce(to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)'))) and not has_function_privilege('authenticated', p.oid, 'execute')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid in (to_regprocedure('owner_private.expense_template_check(uuid,uuid,uuid,numeric,text,text,text)'), to_regprocedure('owner_private.expense_template_to_json(owner_private.expense_templates)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid in (to_regprocedure('public.owner_expense_templates(boolean)'), to_regprocedure('public.owner_expense_template_save(uuid,text,uuid,numeric,text,text,text)'), to_regprocedure('public.owner_expense_template_archive(uuid,boolean)'), to_regprocedure('public.owner_expense_template_delete(uuid)'), coalesce(to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)')), to_regprocedure('owner_private.expense_template_check(uuid,uuid,uuid,numeric,text,text,text)'), to_regprocedure('owner_private.expense_template_to_json(owner_private.expense_templates)')) and a.grantee = 0) and not exists (select 1 from unnest(array[to_regclass('owner_private.expense_templates')]) t(o) cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr where has_table_privilege(r, t.o, pr))), false)),
  ('0257_owner_salaries', coalesce((to_regclass('owner_private.salary_accruals') is not null and to_regclass('owner_private.salary_payments') is not null and (select count(*) = 13 from pg_proc p where p.oid in (to_regprocedure('public.owner_salary_staff()'), coalesce(to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text)'), to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)')), to_regprocedure('public.owner_salary_accrual_void(uuid,text)'), coalesce(to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text)'), to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)')), to_regprocedure('public.owner_salary_payment_void(uuid,text)'), to_regprocedure('public.owner_salary_summary(date,date)'), to_regprocedure('public.owner_salary_detail(text,date,date)'), to_regprocedure('owner_private.salary_known(uuid)'), to_regprocedure('owner_private.salary_staff_name(uuid,text)'), to_regprocedure('owner_private.salary_accrual_to_json(owner_private.salary_accruals)'), to_regprocedure('owner_private.salary_payment_to_json(owner_private.salary_payments)'), to_regprocedure('owner_private.salary_totals(uuid,text,date,date)'), to_regprocedure('owner_private.salary_check_months(date,date)')) and p.prosecdef and p.proconfig = array['search_path=""']) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid in (to_regprocedure('public.owner_salary_staff()'), coalesce(to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text)'), to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)')), to_regprocedure('public.owner_salary_accrual_void(uuid,text)'), coalesce(to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text)'), to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)')), to_regprocedure('public.owner_salary_payment_void(uuid,text)'), to_regprocedure('public.owner_salary_summary(date,date)'), to_regprocedure('public.owner_salary_detail(text,date,date)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p where p.oid in (to_regprocedure('public.owner_salary_staff()'), coalesce(to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text)'), to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)')), to_regprocedure('public.owner_salary_accrual_void(uuid,text)'), coalesce(to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text)'), to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)')), to_regprocedure('public.owner_salary_payment_void(uuid,text)'), to_regprocedure('public.owner_salary_summary(date,date)'), to_regprocedure('public.owner_salary_detail(text,date,date)')) and not has_function_privilege('authenticated', p.oid, 'execute')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid in (to_regprocedure('owner_private.salary_known(uuid)'), to_regprocedure('owner_private.salary_staff_name(uuid,text)'), to_regprocedure('owner_private.salary_accrual_to_json(owner_private.salary_accruals)'), to_regprocedure('owner_private.salary_payment_to_json(owner_private.salary_payments)'), to_regprocedure('owner_private.salary_totals(uuid,text,date,date)'), to_regprocedure('owner_private.salary_check_months(date,date)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid in (to_regprocedure('public.owner_salary_staff()'), coalesce(to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text)'), to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)')), to_regprocedure('public.owner_salary_accrual_void(uuid,text)'), coalesce(to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text)'), to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)')), to_regprocedure('public.owner_salary_payment_void(uuid,text)'), to_regprocedure('public.owner_salary_summary(date,date)'), to_regprocedure('public.owner_salary_detail(text,date,date)'), to_regprocedure('owner_private.salary_known(uuid)'), to_regprocedure('owner_private.salary_staff_name(uuid,text)'), to_regprocedure('owner_private.salary_accrual_to_json(owner_private.salary_accruals)'), to_regprocedure('owner_private.salary_payment_to_json(owner_private.salary_payments)'), to_regprocedure('owner_private.salary_totals(uuid,text,date,date)'), to_regprocedure('owner_private.salary_check_months(date,date)')) and a.grantee = 0) and not exists (select 1 from unnest(array[to_regclass('owner_private.salary_accruals'), to_regclass('owner_private.salary_payments')]) t(o) cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr where has_table_privilege(r, t.o, pr))), false)),
  ('0258_pay_rates', coalesce((to_regclass('owner_private.pay_rates') is not null and (select count(*) = 5 from pg_proc p where p.oid in (to_regprocedure('public.owner_pay_rate_add(text,text,numeric,date)'), to_regprocedure('public.owner_pay_rate_void(uuid,text)'), to_regprocedure('public.owner_pay_rates()'), to_regprocedure('owner_private.pay_rate_on(uuid,text,text,date)'), to_regprocedure('owner_private.pay_rate_to_json(owner_private.pay_rates,boolean)')) and p.prosecdef and p.proconfig = array['search_path=""']) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid in (to_regprocedure('public.owner_pay_rate_add(text,text,numeric,date)'), to_regprocedure('public.owner_pay_rate_void(uuid,text)'), to_regprocedure('public.owner_pay_rates()')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p where p.oid in (to_regprocedure('public.owner_pay_rate_add(text,text,numeric,date)'), to_regprocedure('public.owner_pay_rate_void(uuid,text)'), to_regprocedure('public.owner_pay_rates()')) and not has_function_privilege('authenticated', p.oid, 'execute')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid in (to_regprocedure('owner_private.pay_rate_on(uuid,text,text,date)'), to_regprocedure('owner_private.pay_rate_to_json(owner_private.pay_rates,boolean)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from unnest(array[to_regclass('owner_private.pay_rates')]) t(o) cross join unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['select', 'insert', 'update', 'delete']) pr where has_table_privilege(r, t.o, pr))), false)),
  ('0259_salary_calc', coalesce((to_regclass('owner_private.salary_accruals') is not null and to_regclass('owner_private.salary_accruals_source_uq') is not null and (select count(*) = 5 from pg_attribute a where a.attrelid = to_regclass('owner_private.salary_accruals') and a.attname in ('source', 'source_key', 'work_date', 'rate_amount', 'rate_valid_from') and not a.attisdropped) and (select count(*) = 5 from pg_proc p where p.oid in (to_regprocedure('public.owner_salary_calc_preview(date)'), to_regprocedure('public.owner_salary_calc_apply(date)'), to_regprocedure('owner_private.salary_calc_check_month(date)'), to_regprocedure('owner_private.salary_calc_rows(uuid,date)'), to_regprocedure('owner_private.salary_calc_basis(text,date,text,numeric,date)')) and p.prosecdef and p.proconfig = array['search_path=""']) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid in (to_regprocedure('public.owner_salary_calc_preview(date)'), to_regprocedure('public.owner_salary_calc_apply(date)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p where p.oid in (to_regprocedure('public.owner_salary_calc_preview(date)'), to_regprocedure('public.owner_salary_calc_apply(date)')) and not has_function_privilege('authenticated', p.oid, 'execute')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid in (to_regprocedure('owner_private.salary_calc_check_month(date)'), to_regprocedure('owner_private.salary_calc_rows(uuid,date)'), to_regprocedure('owner_private.salary_calc_basis(text,date,text,numeric,date)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid in (to_regprocedure('public.owner_salary_calc_preview(date)'), to_regprocedure('public.owner_salary_calc_apply(date)'), to_regprocedure('owner_private.salary_calc_check_month(date)'), to_regprocedure('owner_private.salary_calc_rows(uuid,date)'), to_regprocedure('owner_private.salary_calc_basis(text,date,text,numeric,date)')) and a.grantee = 0)), false)),
  ('0260_eq_parent_notify', coalesce((select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.eq_notify_parent_enabled(uuid)'), to_regprocedure('public.eq_notify_parent_send(uuid,text,uuid,boolean)'), to_regprocedure('public.eq_notify_parent_status()'), to_regprocedure('public.eq_notify_parent_event()')) and p.prosecdef and p.proconfig = array['search_path=""']) and not exists (select 1 from pg_proc p cross join unnest(array['public', 'anon', 'authenticated', 'service_role']) r where p.oid in (to_regprocedure('public.eq_notify_parent_enabled(uuid)'), to_regprocedure('public.eq_notify_parent_send(uuid,text,uuid,boolean)'), to_regprocedure('public.eq_notify_parent_status()'), to_regprocedure('public.eq_notify_parent_event()')) and has_function_privilege(r, p.oid, 'execute')) and exists (select 1 from pg_trigger t where t.tgname = 'equipment_status_notify_parent' and t.tgrelid = to_regclass('public.equipment_order_status_history') and not t.tgisinternal) and exists (select 1 from pg_trigger t where t.tgname = 'equipment_events_notify_parent' and t.tgrelid = to_regclass('public.equipment_order_events') and not t.tgisinternal), false)),
  ('0261_match_tournaments_ids', coalesce((
    to_regprocedure('public.match_tournaments(uuid[])') is not null
    and to_regprocedure('public.match_tournaments()') is not null
    and not (select p.prosecdef from pg_proc p where p.oid = to_regprocedure('public.match_tournaments(uuid[])'))
    and not (select p.prosecdef from pg_proc p where p.oid = to_regprocedure('public.match_tournaments()'))
    and (select p.proconfig @> array['search_path=public'] from pg_proc p where p.oid = to_regprocedure('public.match_tournaments(uuid[])'))
    and (select p.proconfig @> array['search_path=public'] from pg_proc p where p.oid = to_regprocedure('public.match_tournaments()'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_tournaments(uuid[])') and position('p_match_ids' in p.prosrc) > 0 and position('select distinct' in lower(p.prosrc)) > 0)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_tournaments()') and position('match_tournaments(null::uuid[])' in lower(p.prosrc)) > 0)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_tournaments(uuid[])') and has_function_privilege('authenticated', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_tournaments()') and has_function_privilege('authenticated', p.oid, 'execute'))
    and not exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_tournaments(uuid[])') and has_function_privilege('anon', p.oid, 'execute'))
    and not exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_tournaments()') and has_function_privilege('anon', p.oid, 'execute'))
    and not exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_tournaments(uuid[])') and has_function_privilege('public', p.oid, 'execute'))
    and not exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_tournaments()') and has_function_privilege('public', p.oid, 'execute'))
  ), false)),
  ('0262_parent_match_totals', coalesce((
    to_regprocedure('public.parent_match_totals()') is not null
    and not (select p.prosecdef from pg_proc p where p.oid = to_regprocedure('public.parent_match_totals()'))
    and (select p.provolatile = 's' from pg_proc p where p.oid = to_regprocedure('public.parent_match_totals()'))
    and (select p.proconfig @> array['search_path=public'] from pg_proc p where p.oid = to_regprocedure('public.parent_match_totals()'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.parent_match_totals()') and position('my_children' in p.prosrc) > 0 and position('match_players' in p.prosrc) > 0)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.parent_match_totals()') and has_function_privilege('authenticated', p.oid, 'execute'))
    and not exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.parent_match_totals()') and has_function_privilege('anon', p.oid, 'execute'))
    and not exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.parent_match_totals()') and has_function_privilege('public', p.oid, 'execute'))
    and to_regclass('public.match_players_player_id_idx') is not null
  ), false)),
  ('0263_eq_sewing_sent', coalesce(to_regprocedure('public.eq_sewing_summary()') is not null and regexp_replace(lower(pg_get_functiondef(to_regprocedure('public.eq_sewing_summary()'))), '\s+', ' ', 'g') like '%), sentl as (%' and regexp_replace(lower(pg_get_functiondef(to_regprocedure('public.eq_sewing_summary()'))), '\s+', ' ', 'g') like '%''sent'', coalesce(%' and has_function_privilege('authenticated', to_regprocedure('public.eq_sewing_summary()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_sewing_summary()'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.eq_sewing_summary()'), 'execute'), false)),
  ('0264_owner_income_subscriptions', coalesce((to_regprocedure('public.owner_income_subscriptions(date)') is not null and (select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = to_regprocedure('public.owner_income_subscriptions(date)')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid = to_regprocedure('public.owner_income_subscriptions(date)') and has_function_privilege(r, p.oid, 'execute')) and has_function_privilege('authenticated', to_regprocedure('public.owner_income_subscriptions(date)'), 'execute') and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = to_regprocedure('public.owner_income_subscriptions(date)') and a.grantee = 0)), false)),
  ('0265_salary_period_close', coalesce((
    to_regclass('owner_private.salary_period_closes') is not null
    and (select count(*) = 8 from pg_proc p where p.oid in (to_regprocedure('public.owner_salary_close_preview(date)'), to_regprocedure('public.owner_salary_close(date,boolean)'), to_regprocedure('public.owner_salary_closes()'), to_regprocedure('public.owner_salary_close_detail(date)'), to_regprocedure('owner_private.salary_close_check_month(date)'), to_regprocedure('owner_private.salary_period_open(uuid,date)'), to_regprocedure('owner_private.salary_close_snapshot(uuid,date)'), to_regprocedure('owner_private.salary_close_to_json(owner_private.salary_period_closes)')) and p.prosecdef and p.proconfig = array['search_path=""'])
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.owner_salary_calc_apply(date)') and position('salary_period_open' in p.prosrc) > 0)
    and exists (select 1 from pg_proc p where p.oid = coalesce(to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text)'), to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)')) and position('salary_period_open' in p.prosrc) > 0)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.owner_salary_accrual_void(uuid,text)') and position('salary_period_open' in p.prosrc) > 0)
    and has_function_privilege('authenticated', to_regprocedure('public.owner_salary_close(date,boolean)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_salary_close(date,boolean)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_salary_close(date,boolean)'), 'execute')
    and not has_table_privilege('authenticated', to_regclass('owner_private.salary_period_closes'), 'select')
  ), false)),
  ('0266_eq_admin_created_notice', coalesce(to_regprocedure('public.eq_notify_parent_created()') is not null and exists (select 1 from pg_trigger t where t.tgname = 'equipment_admin_created_notice' and not t.tgisinternal and t.tgrelid = to_regclass('public.equipment_orders') and t.tgdeferrable and t.tginitdeferred) and not has_function_privilege('authenticated', to_regprocedure('public.eq_notify_parent_created()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_notify_parent_created()'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.eq_notify_parent_created()'), 'execute'), false)),
  ('0267_owner_report', coalesce((
    to_regclass('owner_private.report_sources') is not null
    and (select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.owner_report_summary(date,date)'), to_regprocedure('public.owner_report_set_complete(boolean)')) and p.prosecdef and p.proconfig = array['search_path=""'])
    and has_function_privilege('authenticated', to_regprocedure('public.owner_report_summary(date,date)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.owner_report_set_complete(boolean)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_report_summary(date,date)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_report_summary(date,date)'), 'execute')
    and not has_table_privilege('authenticated', to_regclass('owner_private.report_sources'), 'select')
  ), false)),
  ('0268_eq_notify_each_family', coalesce(to_regprocedure('public.eq_notify_each_order()') is not null and position('sib uuid[]' in pg_get_functiondef(to_regprocedure('public.eq_notify_each_order()'))) > 0 and not has_function_privilege('authenticated', to_regprocedure('public.eq_notify_each_order()'), 'execute') and not has_function_privilege('anon', to_regprocedure('public.eq_notify_each_order()'), 'execute') and not has_function_privilege('service_role', to_regprocedure('public.eq_notify_each_order()'), 'execute'), false)),
  ('0269_owner_event_budget', coalesce((
    to_regclass('owner_private.event_budget_lines') is not null and to_regclass('owner_private.expense_targets') is not null
    and (select count(*) = 7 from pg_proc p where p.oid in (to_regprocedure('public.owner_event_budget(text,uuid)'), to_regprocedure('public.owner_budget_line_save(text,uuid,uuid,text,text,numeric)'), to_regprocedure('public.owner_budget_line_archive(uuid,boolean)'), to_regprocedure('public.owner_expense_link(uuid,text,uuid,uuid)'), to_regprocedure('public.owner_expense_unlink(uuid)'), to_regprocedure('public.owner_event_expense_add(text,uuid,uuid,uuid,date,numeric,text,text,text)'), to_regprocedure('public.owner_budget_expense_candidates(date,date)')) and p.prosecdef and p.proconfig = array['search_path=""'])
    and has_function_privilege('authenticated', to_regprocedure('public.owner_event_budget(text,uuid)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.owner_event_expense_add(text,uuid,uuid,uuid,date,numeric,text,text,text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_event_budget(text,uuid)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_event_budget(text,uuid)'), 'execute')
    and not has_table_privilege('authenticated', to_regclass('owner_private.event_budget_lines'), 'select')
    and not has_table_privilege('authenticated', to_regclass('owner_private.expense_targets'), 'select')
  ), false)),
  ('0270_event_cancel_delete', coalesce(to_regprocedure('public.event_cancel(uuid,text)') is not null and to_regprocedure('public.event_restore(uuid)') is not null and to_regprocedure('public.event_delete(uuid)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name = 'cancel_reason') and exists (select 1 from pg_trigger t where t.tgname = 'tournament_payments_cancelled_guard' and not t.tgisinternal) and not has_function_privilege('anon', to_regprocedure('public.event_cancel(uuid,text)'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.event_delete(uuid)'), 'execute'), false)),
  ('0271_player_photo', coalesce(to_regclass('public.player_photos') is not null and to_regprocedure('public.player_photo_get(uuid)') is not null and to_regprocedure('public.player_photo_set(uuid,text)') is not null and to_regprocedure('public.player_photo_remove(uuid)') is not null and not has_table_privilege('authenticated', to_regclass('public.player_photos'), 'select') and not has_function_privilege('anon', to_regprocedure('public.player_photo_get(uuid)'), 'execute') and has_function_privilege('authenticated', to_regprocedure('public.player_photo_set(uuid,text)'), 'execute'), false)),
  ('0272_owner_directions', coalesce((
    to_regprocedure('public.owner_direction_report(date,date)') is not null
    and (select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = to_regprocedure('public.owner_direction_report(date,date)'))
    and has_function_privilege('authenticated', to_regprocedure('public.owner_direction_report(date,date)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_direction_report(date,date)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_direction_report(date,date)'), 'execute')
  ), false)),
  ('0273_player_card_link', coalesce(to_regclass('public.player_card_links') is not null and to_regprocedure('public.player_card_link_create(uuid,jsonb)') is not null and to_regprocedure('public.player_card_link_set(uuid,jsonb)') is not null and to_regprocedure('public.player_card_link_revoke(uuid)') is not null and to_regprocedure('public.player_card_link_regen(uuid)') is not null and to_regprocedure('public.player_card_link_get(uuid)') is not null and to_regprocedure('public.public_player_card(text)') is not null and not has_table_privilege('authenticated', to_regclass('public.player_card_links'), 'select') and not has_function_privilege('anon', to_regprocedure('public.player_card_link_create(uuid,jsonb)'), 'execute') and has_function_privilege('anon', to_regprocedure('public.public_player_card(text)'), 'execute'), false)),
  ('0274_match_series', coalesce(to_regprocedure('public.match_rsvp_create_series(uuid,uuid,jsonb,numeric)') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'matches' and column_name = 'series_id') and to_regprocedure('public.match_rsvp_publish_series(uuid[])') is not null and to_regprocedure('public.rsvp_notify_series(uuid[])') is not null and position('app.rsvp_series' in pg_get_functiondef(to_regprocedure('public.rsvp_matches_notify()'))) > 0, false)),
  ('0275_owner_other_income', coalesce((
    to_regclass('owner_private.other_income') is not null
    and coalesce(to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid)'), to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)')) is not null
    and to_regprocedure('public.owner_other_income_void(uuid,text)') is not null
    and to_regprocedure('public.owner_other_income_list(date,date,boolean)') is not null
    and has_function_privilege('authenticated', coalesce(to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid)'), to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)')), 'execute')
    and not has_function_privilege('anon', coalesce(to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid)'), to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)')), 'execute')
    and not has_function_privilege('public', coalesce(to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid)'), to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)')), 'execute')
    and not has_table_privilege('authenticated', to_regclass('owner_private.other_income'), 'select')
    and pg_get_functiondef(to_regprocedure('public.owner_report_summary(date,date)')) like '%other_income%'
    and pg_get_functiondef(to_regprocedure('public.owner_direction_report(date,date)')) like '%other_income%'
    and pg_get_functiondef(to_regprocedure('public.owner_event_budget(text,uuid)')) like '%other_income%'
  ), false)),
  ('0277_owner_income_services', coalesce((to_regprocedure('public.owner_income_services(date)') is not null and (select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = to_regprocedure('public.owner_income_services(date)')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid = to_regprocedure('public.owner_income_services(date)') and has_function_privilege(r, p.oid, 'execute')) and has_function_privilege('authenticated', to_regprocedure('public.owner_income_services(date)'), 'execute') and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = to_regprocedure('public.owner_income_services(date)') and a.grantee = 0)), false)),
  ('0323_parent_payment_history', coalesce((to_regprocedure('public.parent_payment_history(uuid,integer,integer,text)') is not null and (select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] and p.prosrc like '%original.id = mp.cancels%' and p.prosrc like '%original.id = tp.cancels%' from pg_proc p where p.oid = to_regprocedure('public.parent_payment_history(uuid,integer,integer,text)')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid = to_regprocedure('public.parent_payment_history(uuid,integer,integer,text)') and has_function_privilege(r, p.oid, 'execute')) and has_function_privilege('authenticated', to_regprocedure('public.parent_payment_history(uuid,integer,integer,text)'), 'execute') and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = to_regprocedure('public.parent_payment_history(uuid,integer,integer,text)') and a.grantee = 0)), false)),
  ('0342_link_pending_limit_lock', coalesce((select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.request_link(uuid,text)'), to_regprocedure('public.retry_link(uuid)')) and p.prosecdef and p.proconfig = array['search_path=""'] and position('link_pending_limit' in p.prosrc) > 0 and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')), false)),
  ('0349_group_has_subscription', coalesce((exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'groups' and column_name = 'has_subscription' and is_nullable = 'YES' and column_default is null)
    and coalesce((select p.prosrc like '%has_subscription%' from pg_proc p where p.oid = to_regprocedure('public.create_subscription_month(date)')), false) and coalesce((select p.prosrc like '%has_subscription%' from pg_proc p where p.oid = to_regprocedure('public.subscription_month_auto(date)')), false) and coalesce((select p.prosrc like '%has_subscription%' from pg_proc p where p.oid = to_regprocedure('public.subscription_month_missing(date)')), false) and coalesce((select p.prosrc like '%has_subscription%' from pg_proc p where p.oid = to_regprocedure('public.debtors(date)')), false) and coalesce((select p.prosrc like '%has_subscription%' from pg_proc p where p.oid = to_regprocedure('public.parent_debts()')), false) and coalesce((select p.prosrc like '%has_subscription%' from pg_proc p where p.oid = to_regprocedure('public.club_dues()')), false) and coalesce((select p.prosrc like '%has_subscription%' from pg_proc p where p.oid = to_regprocedure('public.own_visits_backfill(uuid)')), false) and coalesce((select p.prosrc like '%has_subscription%' from pg_proc p where p.oid = to_regprocedure('public.attendance_own_visit_sync()')), false) and coalesce((select p.prosrc like '%has_subscription%' from pg_proc p where p.oid = to_regprocedure('public.debt_reminder_plan(uuid,date)')), false)), false)),
  ('0279_player_jersey_duplicates', coalesce((
    to_regprocedure('public.player_team(text)') is not null
    and to_regprocedure('public.player_profiles_before_write()') is not null
    and to_regclass('public.player_jersey_history_open_number') is null
    and case when to_regprocedure('public.player_team(text)') is null then false else
      (xpath('/row/r/text()', query_to_xml($q$select concat_ws('|', coalesce(public.player_team('Индивидуальные'),'~'), coalesce(public.player_team('Вратарская группа'),'~'), coalesce(public.player_team('Isani'),'~'), coalesce(public.player_team(' Ortachala U9 '),'~'), coalesce(public.player_team('U10-A'),'~'), coalesce(public.player_team('U13-B'),'~'), coalesce(public.player_team('U13-A'),'~')) as r$q$, false, true, '')))[1]::text
      = '~|~|ISANI|ORTACHALA U9|U10|U13-B/C|U13-A' end
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.player_profiles_before_write()') and position('already taken' in prosrc) = 0)
  ), false)),
  ('0280_schedule_day_change', coalesce((
    to_regclass('public.schedule_day_changes') is not null
    and to_regclass('public.schedule_day_change_log') is not null
    and to_regprocedure('public.schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)') is not null
    and to_regprocedure('public.schedule_day_change_clear(uuid,date,uuid,boolean)') is not null
    and to_regprocedure('public.schedule_day_change_preview(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text)') is not null
    and to_regprocedure('public.schedule_day_changes_list(uuid,date,date)') is not null
    and not has_table_privilege('authenticated', to_regclass('public.schedule_day_changes'), 'insert')
    and not has_table_privilege('authenticated', to_regclass('public.schedule_day_changes'), 'select')
    and has_function_privilege('authenticated', to_regprocedure('public.schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)'), 'execute')
    and pg_get_functiondef(to_regprocedure('public.parent_calendar(uuid,date,date)')) like '%schedule_day_changes%'
    and pg_get_functiondef(to_regprocedure('public.parent_calendar(uuid,date,date)')) like '%parent_access_ok%'
    and pg_get_functiondef(to_regprocedure('public.open_session(uuid,date)')) like '%schedule_day_changes%'
  ), false))
,
  ('0281_event_roster_remove_cancelled', coalesce((
    to_regprocedure('public.tournament_fee_delete_guard()') is not null
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.tournament_fees') and tgname = 'tournament_fees_payments_guard' and not tgisinternal)
    and not exists (select 1 from pg_constraint where contype = 'f' and conrelid = to_regclass('public.tournament_payments') and confrelid = to_regclass('public.tournament_fees'))
    and exists (select 1 from pg_constraint where contype = 'f' and conname = 'tournament_payments_player_fk' and conrelid = to_regclass('public.tournament_payments'))
    and pg_get_functiondef(to_regprocedure('public.event_roster_remove(uuid,uuid)')) like '%<> 0%'
    and not has_function_privilege('authenticated', to_regprocedure('public.tournament_fee_delete_guard()'), 'execute')
  ), false))
,
  ('0284_cash_handover', coalesce((
    to_regclass('owner_private.cash_handovers') is not null
    and to_regclass('owner_private.cash_handover_items') is not null
    and to_regclass('owner_private.cash_holder_assignments') is not null
    and to_regclass('owner_private.cash_receivers') is not null
    and to_regprocedure('owner_private.cash_receiver_club()') is not null
    and not has_table_privilege('authenticated', to_regclass('owner_private.cash_receivers'), 'select')
    and to_regprocedure('owner_private.cash_sources(uuid)') is not null
    and to_regprocedure('public.cash_handover_create(jsonb,text,uuid)') is not null
    and (to_regprocedure('public.cash_handover_cancel(uuid)') is not null or to_regprocedure('public.cash_handover_cancel(uuid,uuid)') is not null)
    and to_regprocedure('public.cash_handover_decide(uuid,boolean,jsonb,text,uuid)') is not null
    and to_regprocedure('public.cash_handover_assign(text,uuid,uuid,text)') is not null
    and to_regprocedure('public.cash_handover_my_balance()') is not null
    and to_regprocedure('public.cash_handover_owner_overview(text)') is not null
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.cash_handover_create(jsonb,text,uuid)') and prosecdef and proconfig = array['search_path=""'])
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.cash_handover_decide(uuid,boolean,jsonb,text,uuid)') and prosecdef and proconfig = array['search_path=""'])
    and has_function_privilege('authenticated', to_regprocedure('public.cash_handover_create(jsonb,text,uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.cash_handover_create(jsonb,text,uuid)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.cash_handover_create(jsonb,text,uuid)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('owner_private.cash_sources(uuid)'), 'execute')
    and not has_table_privilege('authenticated', to_regclass('owner_private.cash_handovers'), 'select')
    and not has_table_privilege('service_role', to_regclass('owner_private.cash_handovers'), 'insert')
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('owner_private.cash_handovers') and tgname = 'cash_handovers_guard' and not tgisinternal)
  ), false))
,
  ('0325_cash_refund_issue', coalesce((
    to_regclass('owner_private.cash_refund_fundings') is not null
    and to_regclass('owner_private.cash_refund_allocations') is not null
    and to_regclass('owner_private.cash_settlement_entries') is not null
    and not has_table_privilege('authenticated', to_regclass('owner_private.cash_refund_fundings'), 'select')
    and not has_table_privilege('authenticated', to_regclass('owner_private.cash_settlement_entries'), 'select')
    and to_regprocedure('owner_private.cash_returns(uuid)') is not null
    and to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)') is not null
    and to_regprocedure('public.cash_refund_void(uuid,text,uuid)') is not null
    and to_regprocedure('public.cash_refund_registry()') is not null
    and to_regprocedure('public.cash_handover_cancel(uuid,uuid)') is not null
    and to_regprocedure('public.cash_handover_cancel(uuid)') is null
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)') and prosecdef and proconfig = array['search_path=""'])
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.cash_handover_cancel(uuid,uuid)') and prosecdef and proconfig = array['search_path=""'])
    and has_function_privilege('authenticated', to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('owner_private.cash_returns(uuid)'), 'execute')
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('owner_private.cash_refund_fundings') and tgname = 'cash_refund_fundings_guard')
  ), false))
,
  ('0326_cash_settlement', coalesce((
    to_regprocedure('public.cash_settlement_repay(numeric,text,uuid)') is not null
    and to_regprocedure('public.cash_settlement_void(uuid,text,uuid)') is not null
    and to_regprocedure('public.cash_settlement_overview()') is not null
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.cash_settlement_repay(numeric,text,uuid)') and prosecdef and proconfig = array['search_path=""'])
    and has_function_privilege('authenticated', to_regprocedure('public.cash_settlement_repay(numeric,text,uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.cash_settlement_repay(numeric,text,uuid)'), 'execute')
    and to_regclass('owner_private.cash_settlement_entries') is not null
    and exists (select 1 from pg_attribute where attrelid = to_regclass('owner_private.cash_settlement_entries') and attname = 'ref_entry_id' and not attisdropped)
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.cash_refund_void(uuid,text,uuid)') and position('cash_settle:' in prosrc) > 0)
  ), false))
,
  ('0278_owner_request_id', coalesce((
    exists (select 1 from pg_attribute a where a.attrelid = to_regclass('owner_private.expenses') and a.attname = 'request_id' and not a.attisdropped)
    and exists (select 1 from pg_index x where x.indexrelid = to_regclass('owner_private.expenses_request_uq') and x.indisunique and x.indrelid = to_regclass('owner_private.expenses'))
    and exists (select 1 from pg_attribute a where a.attrelid = to_regclass('owner_private.salary_accruals') and a.attname = 'request_id' and not a.attisdropped)
    and exists (select 1 from pg_index x where x.indexrelid = to_regclass('owner_private.salary_accruals_request_uq') and x.indisunique and x.indrelid = to_regclass('owner_private.salary_accruals'))
    and exists (select 1 from pg_attribute a where a.attrelid = to_regclass('owner_private.salary_payments') and a.attname = 'request_id' and not a.attisdropped)
    and exists (select 1 from pg_index x where x.indexrelid = to_regclass('owner_private.salary_payments_request_uq') and x.indisunique and x.indrelid = to_regclass('owner_private.salary_payments'))
    and exists (select 1 from pg_attribute a where a.attrelid = to_regclass('owner_private.other_income') and a.attname = 'request_id' and not a.attisdropped)
    and exists (select 1 from pg_index x where x.indexrelid = to_regclass('owner_private.other_income_request_uq') and x.indisunique and x.indrelid = to_regclass('owner_private.other_income'))
    and to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)') is not null
    and position('duplicate' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)'))) > 0
    and position('pg_advisory_xact_lock' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)'))) > 0
    and has_function_privilege('authenticated', to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text,uuid)'), 'execute')
    and to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)') is not null
    and position('duplicate' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)'))) > 0
    and position('pg_advisory_xact_lock' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)'))) > 0
    and has_function_privilege('authenticated', to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text,uuid)'), 'execute')
    and to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)') is not null
    and position('duplicate' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)'))) > 0
    and position('pg_advisory_xact_lock' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)'))) > 0
    and has_function_privilege('authenticated', to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text,uuid)'), 'execute')
    and to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)') is not null
    and position('duplicate' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)'))) > 0
    and position('pg_advisory_xact_lock' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)'))) > 0
    and has_function_privilege('authenticated', to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text,uuid)'), 'execute')
    and to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)') is not null
    and position('duplicate' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)'))) > 0
    and position('pg_advisory_xact_lock' in (select prosrc from pg_proc where oid = to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)'))) > 0
    and has_function_privilege('authenticated', to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid,uuid)'), 'execute')
    and to_regprocedure('public.owner_expense_add(uuid,date,numeric,text,text,text)') is null
    and to_regprocedure('public.owner_expense_add_from_template(uuid,uuid,date,numeric,text,text,text)') is null
    and to_regprocedure('public.owner_salary_accrual_add(text,date,text,numeric,text)') is null
    and to_regprocedure('public.owner_salary_payment_add(text,date,numeric,text,date,text)') is null
    and to_regprocedure('public.owner_other_income_add(date,numeric,text,text,text,text,uuid,uuid)') is null
  ), false))
,
  ('0276_owner_income_import_not_money', coalesce((
    -- точные предикаты (комментарии функций отброшены) и права, а не общее вхождение слова import
    position('mp.method is distinct from ''import''' in regexp_replace(regexp_replace((select prosrc from pg_proc where oid = to_regprocedure('owner_private.income_rows(uuid[],date,date)')), '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')) > 0
    and position('tp.method is distinct from ''import''' in regexp_replace(regexp_replace((select prosrc from pg_proc where oid = to_regprocedure('owner_private.income_rows(uuid[],date,date)')), '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')) > 0
    and position('paid_flags_info' in regexp_replace(regexp_replace((select prosrc from pg_proc where oid = to_regprocedure('public.owner_income_summary(date,date)')), '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')) > 0
    and position('p.method is distinct from ''import''' in regexp_replace(regexp_replace((select prosrc from pg_proc where oid = to_regprocedure('public.owner_income_summary(date,date)')), '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')) > 0
    and position('m.method is distinct from ''import''' in regexp_replace(regexp_replace((select prosrc from pg_proc where oid = to_regprocedure('public.cash_report(date,date,text,uuid,text)')), '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')) > 0
    and position('t.method is distinct from ''import''' in regexp_replace(regexp_replace((select prosrc from pg_proc where oid = to_regprocedure('public.cash_report(date,date,text,uuid,text)')), '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')) > 0
    and position('mp.method is distinct from ''import''' in regexp_replace(regexp_replace((select prosrc from pg_proc where oid = to_regprocedure('public.cash_day_service(date)')), '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')) > 0
    and position('tp.method is distinct from ''import''' in regexp_replace(regexp_replace((select prosrc from pg_proc where oid = to_regprocedure('public.cash_day_service(date)')), '/\*.*?\*/', '', 'g'), '--[^\n]*', '', 'g')) > 0
    and has_function_privilege('authenticated', to_regprocedure('public.owner_income_summary(date,date)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_income_summary(date,date)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.owner_income_summary(date,date)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.cash_report(date,date,text,uuid,text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.cash_report(date,date,text,uuid,text)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.cash_report(date,date,text,uuid,text)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.cash_day_service(date)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.cash_day_service(date)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.cash_day_service(date)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('owner_private.income_rows(uuid[],date,date)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('owner_private.income_rows(uuid[],date,date)'), 'execute')
    and not has_function_privilege('service_role', to_regprocedure('owner_private.income_rows(uuid[],date,date)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('owner_private.income_rows(uuid[],date,date)'), 'execute')
  ), false)),
  ('0436_session_move_expected', coalesce((
    (select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.session_special_delete(uuid,boolean,uuid,text)'), to_regprocedure('public.session_move_relink(uuid,date,boolean,uuid,text)'))
      and position('smv_expect' in p.prosrc) > 0 and p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.smv_expect(uuid,uuid,text,date)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'execute'))
  ), false)),
  ('0283_player_card_link_theme', coalesce((
    to_regclass('public.player_card_links') is not null and to_regprocedure('public.player_card_link_theme(uuid,text)') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'player_card_links' and column_name = 'theme')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'player_card_links' and column_name = 'show_last_name')
    and pg_get_functiondef(to_regprocedure('public.public_player_card(text)')) like '%show_last_name%'
  ), false)),
  ('0282_fee_pay_request_id', coalesce((
    to_regclass('public.fee_pay_requests') is not null
    and (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.fee_pay_requests'))
    and (select count(*) = 3 from pg_proc p where p.oid in (to_regprocedure('public.match_pay_req(uuid,uuid,uuid[],numeric,date,text,text)'), to_regprocedure('public.event_pay_req(uuid,uuid,uuid[],numeric,date,text,text)'), to_regprocedure('public.fee_pay_request_run(uuid,text,uuid,uuid[],numeric,date,text,text)'))
         and p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'] and not has_function_privilege('anon', p.oid, 'execute'))
    and has_function_privilege('authenticated', to_regprocedure('public.match_pay_req(uuid,uuid,uuid[],numeric,date,text,text)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.event_pay_req(uuid,uuid,uuid[],numeric,date,text,text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.fee_pay_request_run(uuid,text,uuid,uuid[],numeric,date,text,text)'), 'execute')
  ), false)),
  ('0285_consent_lawyer_v2_en', coalesce(case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'consent_versions' and column_name = 'coach_contacts') then (xpath('/row/v/text()', query_to_xml('select (select count(*) = 2 from public.consent_versions where version in (''lawyer-2026-11-v2'', ''lawyer-2026-11-v2-en'') and active and coach_contacts) as v', false, true, '')))[1]::text = 'true' end, false)),
  ('0399_consent_lawyer_v2_ka', coalesce(case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'consent_versions' and column_name = 'coach_contacts') then (xpath('/row/v/text()', query_to_xml('select (select count(*) = 2 from public.consent_versions where version in (''lawyer-2026-11-v2-ka'', ''club-2026-12-v1-ka'') and active and coach_contacts) as v', false, true, '')))[1]::text = 'true' end, false)),
  ('0327_club_dues_home_branch', exists (
    select 1 from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.club_dues_home_branch()')
     and (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='club_dues_home_branch')=1
     and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='sql')
     and not p.prosecdef and p.provolatile='s' and not p.proretset and not p.proisstrict
     and p.proconfig=array['search_path=""'] and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype
     and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='74c6fa3e1666b9ba2c3dabe1108917b290a6f0b550c500da8777503654fa80e7'
     and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
     and not pg_catalog.has_function_privilege('anon',p.oid,'execute') and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
     and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
       where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
         (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))))),
  ('0286_club_dues', coalesce((
    to_regprocedure('public.club_dues()') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.club_dues()'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.club_dues()'), 'execute')
    and pg_get_functiondef(to_regprocedure('public.club_dues()')) like '%is_admin()%'
    and pg_get_functiondef(to_regprocedure('public.club_dues()')) like '%club_event_current_club()%'
  ), false)),
  ('0314_attendance_stats_exit', coalesce((
    pg_get_functiondef(to_regprocedure('public.attendance_stats(date,date)')) like '%m.d <= m.ends_on%'
    and pg_get_functiondef(to_regprocedure('public.attendance_stats(date,date)')) like '%m.exit_state is distinct from ''inactive''%'
  ), false)),
  ('0287_attendance_stats_group_dates', coalesce((
    to_regprocedure('public.attendance_stats(date,date)') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.attendance_stats(date,date)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.attendance_stats(date,date)'), 'execute')
    and pg_get_functiondef(to_regprocedure('public.attendance_stats(date,date)')) like '%points_group_at%'
    and pg_get_functiondef(to_regprocedure('public.attendance_stats(date,date)')) like '%roster_access_ok%'
    and pg_get_functiondef(to_regprocedure('public.attendance_stats(date,date)')) like '%club_event_current_club()%'
  ), false)),
  ('0288_debt_reminders', coalesce((
    to_regclass('public.debt_reminders') is not null and to_regclass('public.debt_reminder_recipients') is not null
    and to_regprocedure('public.debt_reminder_send(date,text,text,uuid[],uuid)') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.debt_reminder_send(date,text,text,uuid[],uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.debt_reminder_send(date,text,text,uuid[],uuid)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.debt_reminder_preview(date)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.debt_reminder_log(date)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.debt_reminder_recipients_list(uuid)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.debt_reminder_plan(uuid,date)'), 'execute')
    and not has_table_privilege('authenticated', to_regclass('public.debt_reminders'), 'select')
  ), false)),
  ('0289_ind_session_capacity', coalesce((
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'individual_sessions' and column_name = 'capacity')
    and to_regprocedure('public.ind_session_cap(uuid)') is not null
    and to_regprocedure('public.ind_set_capacity(uuid,integer)') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.ind_set_capacity(uuid,integer)'), 'execute')
    and pg_get_functiondef(to_regprocedure('public.ind_set_capacity(uuid,integer)')) like '%club_event_current_club()%'
    and not has_function_privilege('authenticated', to_regprocedure('public.ind_session_cap(uuid)'), 'execute')
    and pg_get_functiondef(to_regprocedure('public.ind_book(uuid,uuid)')) like '%ind_session_cap(s)%'
    and pg_get_functiondef(to_regprocedure('public.booking_board()')) like '%ind_session_cap(s.id)%'
  ), false)),
  ('0290_rates_by_role', coalesce((
    to_regclass('owner_private.pay_rate_events') is not null
    and exists (select 1 from pg_attribute where attrelid = to_regclass('owner_private.pay_rate_events') and attname = 'accrual_id' and not attisdropped)
    and to_regprocedure('public.owner_pay_rate_event_set(text,text,numeric,text)') is not null
    and to_regprocedure('public.owner_pay_rate_event_void(uuid,text)') is not null
    and to_regprocedure('public.owner_salary_calc_events(date)') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.owner_pay_rate_event_set(text,text,numeric,text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.owner_pay_rate_event_set(text,text,numeric,text)'), 'execute')
    and pg_get_functiondef(to_regprocedure('public.match_staff_set(uuid,jsonb)')) like '%Тренер на стажировке%'
    and pg_get_functiondef(to_regprocedure('public.owner_pay_rate_add(text,text,numeric,date)')) like '%match_operator%'
    and pg_get_functiondef(to_regprocedure('owner_private.salary_calc_rows(uuid,date)')) like '%pay_rate_events%'
  ), false)),
  ('0291_debt_reminder_no_access', coalesce((
    to_regprocedure('public.debt_reminder_plan(uuid,date)') is not null
    and pg_get_functiondef(to_regprocedure('public.debt_reminder_plan(uuid,date)')) like '%no_access%'
    and not has_function_privilege('authenticated', to_regprocedure('public.debt_reminder_plan(uuid,date)'), 'execute')
    and exists (select 1 from pg_constraint where conrelid = to_regclass('public.debt_reminder_recipients')
                and conname = 'debt_reminder_recipients_reason_check' and pg_get_constraintdef(oid) like '%no_access%')
  ), false)),
  ('0437_subscription_thanks', coalesce((
    to_regclass('public.subscription_thanks') is not null
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.subscription_thanks_event()') and p.prosecdef and p.proconfig = array['search_path=""']
      and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.payments') and tgname = 'subscription_thanks_ins' and tgdeferrable and tginitdeferred)
    and (select count(*) from pg_trigger where tgrelid = to_regclass('public.club_settings') and tgname in ('subscription_thanks_off_set', 'subscription_thanks_off_del')) = 2
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.club_setting_history_key(text)') and position('payments.thanks' in prosrc) > 0)
  ), false)),
  ('0292_parent_all_dues', coalesce((
    to_regprocedure('public.parent_dues()') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.parent_dues()'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.parent_dues()'), 'execute')
    and pg_get_functiondef(to_regprocedure('public.parent_dues()')) like '%''club_event''%'
    and pg_get_functiondef(to_regprocedure('public.parent_dues()')) like '%match_fees%'
    and pg_get_functiondef(to_regprocedure('public.parent_dues()')) like '%tournament_fees%'
    and pg_get_functiondef(to_regprocedure('public.parent_dues()')) like '%parent_access_ok%'
    and to_regprocedure('public.notify_payment()') is null
    and not exists (select 1 from pg_trigger where tgname = 'payments_notify' and not tgisinternal)
  ), false)),
  ('0293_booking_notice_button', coalesce((
    to_regprocedure('public.booking_family_notice(uuid,text,text,uuid,uuid[],text,text)') is not null
    and pg_get_functiondef(to_regprocedure('public.booking_family_notice(uuid,text,text,uuid,uuid[],text,text)')) like '%booking_extra_invite%'
    and pg_get_functiondef(to_regprocedure('public.booking_family_notice(uuid,text,text,uuid,uuid[],text,text)')) like '%''bs:''%'
    and pg_get_functiondef(to_regprocedure('public.booking_family_notice(uuid,text,text,uuid,uuid[],text,text)')) like '%r.pids)%'
    and pg_get_functiondef(to_regprocedure('public.booking_family_notice(uuid,text,text,uuid,uuid[],text,text)')) like '%not (n.id = any(prev))%'
  ), false)),
  ('0319_trial_journey', coalesce((
    to_regprocedure('public.my_trials()') is not null
    and to_regprocedure('public.lead_submit_trial(uuid,text,text,integer,text,text,boolean)') is not null
    and to_regclass('public.trial_submission_receipts') is not null
    and to_regprocedure('public.trial_move(uuid,integer,text,jsonb)') is not null
    and to_regprocedure('public.trial_reminders()') is not null
    and not has_function_privilege('authenticated',to_regprocedure('public.trial_reminders()'),'execute')
    and exists(select from information_schema.columns where table_schema = 'public' and table_name = 'trials' and column_name='revision')
  ),false)),
  ('0321_club_settings_audit', coalesce((
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_settings'
      and column_name = 'changed_at' and data_type = 'timestamp with time zone')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_setting_write(uuid,text,text,text)')
      and p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_setting_history(uuid,bigint,integer)')
      and p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated',p.oid,'execute')
      and not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('service_role',p.oid,'execute'))
    and exists (select 1 from pg_class t join pg_namespace n on n.oid=t.relnamespace
      where n.nspname='club_settings_private' and t.relname='audit_actor' and t.relkind='r'
      and t.relrowsecurity and not has_table_privilege('authenticated',t.oid,'select,insert,update,delete')
      and not has_table_privilege('service_role',t.oid,'select,insert,update,delete'))
    and (select count(*) from pg_trigger where tgrelid = to_regclass('public.club_settings')
      and tgname in ('club_setting_stamp','club_setting_audit') and tgenabled in ('O','A')) = 2
  ),false)),
  ('0340_player_lifecycle', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.player_set_status(uuid,text,date,date,text)')
      and p.prosecdef and p.proconfig = array['search_path=public, pg_temp'] and p.prosrc like '%reason required%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.player_exit_preview(uuid)')
      and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.eq_parent_make_order(uuid,jsonb,text,text,uuid)')
      and p.prosrc like '%player not active%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.my_children()')
      and pg_get_function_result(p.oid) like '%status text%' and p.prosecdef and p.proconfig = array['search_path=""']
      and position('public.parent_access_ok(g.user_id, g.player_id)' in p.prosrc) > 0
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute'))
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.players') and tgname = 'players_status_guard' and tgenabled in ('O','A'))
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.match_invitations') and tgname = 'match_invitations_former_guard' and tgenabled in ('O','A'))
  ),false)),
  ('0294_camp_signup_notify_toggle', coalesce((
    to_regprocedure('public.camp_signup_notify_enabled(uuid)') is not null
    and not has_function_privilege('authenticated', to_regprocedure('public.camp_signup_notify_enabled(uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.camp_signup_notify_enabled(uuid)'), 'execute')
    and not has_function_privilege('service_role', to_regprocedure('public.camp_signup_notify_enabled(uuid)'), 'execute')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_signup_notify_enabled(uuid)')
      and p.prosecdef and p.proconfig = array['search_path=""']
      and p.prosrc like '%camps.notifySignup%' and p.prosrc like '%public.camp_notify_enabled(c)%')
    and exists (select 1 from pg_proc h where h.oid = to_regprocedure('public.camp_enqueue_signup_admins(uuid,text,uuid)')
      and h.prosecdef and h.proconfig = array['search_path=""']
      and h.prosrc like '%u.club_id = c%' and h.prosrc like '%u.is_admin%'
      and not has_function_privilege('authenticated', h.oid, 'execute')
      and not has_function_privilege('anon', h.oid, 'execute')
      and not has_function_privilege('service_role', h.oid, 'execute'))
    and pg_get_functiondef(to_regprocedure('public.camp_notify_event()')) like '%public.camp_enqueue_signup_admins(c.club_id,%'
    and pg_get_functiondef(to_regprocedure('public.camp_notify_event()')) like '%camp_signup_notify_enabled%'
    and pg_get_functiondef(to_regprocedure('public.camp_notify_event()')) like '%camp_notify_enabled(c.club_id)%'
  ), false)),
  ('0295_trainer_registry', coalesce((
    (select count(*) = 2 from pg_class where oid in (to_regclass('public.trainers'),to_regclass('public.trainer_groups'))
      and relrowsecurity
      and not has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_table_privilege('service_role',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
    and (select count(*) = 5 from pg_proc p where p.oid in (
      to_regprocedure('public.trainer_list(boolean)'),to_regprocedure('public.trainer_save(uuid,integer,text,uuid[])'),
      to_regprocedure('public.trainer_set_status(uuid,integer,text)'),to_regprocedure('public.trainer_account(text)'),
      to_regprocedure('public.trainer_link_user(uuid,integer,uuid)'))
      and p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated',p.oid,'execute')
      and not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('service_role',p.oid,'execute')
      and not exists (select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                      where a.privilege_type='EXECUTE' and a.grantee not in (p.proowner,(select oid from pg_roles where rolname = 'authenticated'))))
  ), false)),
  ('0317_coach_workspace', exists (
    select from pg_proc p where p.oid=to_regprocedure('public.coach_workspace(boolean)')
      and (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='coach_workspace') = 1
      and p.prokind='f' and p.prolang=(select oid from pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.proconfig=array['search_path=""']
      and p.proowner=(select proowner from pg_proc where oid=to_regprocedure('public.trainer_list(boolean)'))
      and p.prorettype='pg_catalog.jsonb'::regtype and p.pronargdefaults=1
      and p.proargnames=array['p_audit']
      and pg_get_expr(p.proargdefaults,0)='false'
      and encode(sha256(convert_to(replace(replace(replace(p.prosrc,'tbilisi_day((select public.club_tz()), ','tbilisi_day('),'(select public.club_tz())','''Asia/Tbilisi'''),chr(13),''),'UTF8')),'hex') =
          '3f33cc14811721f6339a15094a3e5c2276edb444dd663cee4639bd61ab0bd5df'
      and has_function_privilege('authenticated',p.oid,'execute')
      and not has_function_privilege('anon',p.oid,'execute')
      and not has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and
          (a.grantor<>p.proowner or (a.grantee<>p.proowner and
            (a.grantee is distinct from (select oid from pg_roles where rolname='authenticated') or a.is_grantable))))
      and (
      (select count(*) = 2 from pg_class c
        where c.oid in (to_regclass('public.trainers'), to_regclass('public.trainer_groups'))
          and c.relkind = 'r' and c.relrowsecurity
          and c.relowner = (select proowner from pg_proc where oid = to_regprocedure('public.trainer_list(boolean)'))
          and not has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          and not has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
      and not exists (
        select from (values
          ('public.trainers', 'id',            'uuid'::regtype, true),
          ('public.trainers', 'club_id',       'uuid'::regtype, true),
          ('public.trainers', 'user_id',       'uuid'::regtype, false),
          ('public.trainers', 'display_name',  'text'::regtype, true),
          ('public.trainers', 'status',        'text'::regtype, true),
          ('public.trainer_groups', 'id',         'uuid'::regtype, true),
          ('public.trainer_groups', 'club_id',    'uuid'::regtype, true),
          ('public.trainer_groups', 'trainer_id', 'uuid'::regtype, true),
          ('public.trainer_groups', 'group_id',   'uuid'::regtype, true),
          ('public.trainer_groups', 'valid_from', 'date'::regtype, true),
          ('public.trainer_groups', 'valid_to',   'date'::regtype, false)
        ) expected(rel, col, typ, required)
        where not exists (select from pg_attribute a where a.attrelid = to_regclass(expected.rel)
          and a.attname = expected.col and a.attnum > 0 and not a.attisdropped
          and a.atttypid = expected.typ and a.attnotnull = expected.required))
      and not exists (
        select from (values
          ('public.trainers', 'public.users', array['user_id']::name[], array['id']::name[]),
          ('public.trainer_groups', 'public.trainers', array['club_id','trainer_id']::name[], array['club_id','id']::name[]),
          ('public.trainer_groups', 'public.groups', array['club_id','group_id']::name[], array['club_id','id']::name[])
        ) expected(source, target, own_cols, target_cols)
        where not exists (
          select from pg_constraint fk
          where fk.conrelid = to_regclass(expected.source) and fk.confrelid = to_regclass(expected.target)
            and fk.contype='f' and fk.convalidated and not fk.condeferrable
            and array(select a.attname from unnest(fk.conkey) with ordinality k(num,ord)
              join pg_attribute a on a.attrelid=fk.conrelid and a.attnum=k.num order by k.ord) = expected.own_cols
            and array(select a.attname from unnest(fk.confkey) with ordinality k(num,ord)
              join pg_attribute a on a.attrelid=fk.confrelid and a.attnum=k.num order by k.ord) = expected.target_cols))
      and exists (
        select from pg_index i where i.indrelid=to_regclass('public.trainers')
          and i.indisunique and i.indisvalid and i.indisready and i.indislive
          and i.indnatts=2 and i.indnkeyatts=2
          and pg_get_expr(i.indpred,i.indrelid)='(user_id IS NOT NULL)'
          and array(select a.attname from unnest(i.indkey) with ordinality k(num,ord)
            join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.num order by k.ord)
            = array['club_id','user_id']::name[])
    )
  )),
  ('0296_attendance_preserve_history', coalesce((
    exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.attendance')
      and t.tgname = 'attendance_no_new_excused' and t.tgenabled in ('O', 'A') and not t.tgisinternal
      and t.tgfoid = to_regprocedure('public.attendance_no_new_excused()'))
    and pg_get_functiondef(to_regprocedure('public.mark_attendance(uuid,jsonb)')) like '%then continue; end if;%'
  ), false)),
  ('0297_parent_calendar_additions', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute')
      and p.prosrc like '%parent_access_ok%' and p.prosrc like '%club_event_participants%' and p.prosrc like '%camp_participants%'
      from pg_proc p where p.oid = to_regprocedure('public.parent_calendar_additions(uuid,date,date)')
  ), false)),
  ('0298_child_calendar', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute')
      and p.prosrc like '%child_links%' and p.prosrc like '%is_self_player%'
      and to_regprocedure('calendar_private.child_calendar_rows(uuid,date,date)') is not null
      and not has_function_privilege('authenticated', to_regprocedure('calendar_private.child_calendar_rows(uuid,date,date)'), 'execute')
      from pg_proc p where p.oid = to_regprocedure('public.child_calendar(date,date)')
  ), false)),
  ('0299_player_training_history_start', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.player_training_history_start(uuid)')
      and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'])
    and has_function_privilege('authenticated', to_regprocedure('public.player_training_history_start(uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.player_training_history_start(uuid)'), 'execute')
    and not has_function_privilege('service_role', to_regprocedure('public.player_training_history_start(uuid)'), 'execute')
  ), false)),
  ('0438_parent_event_signup', coalesce((
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'club_events' and column_name in ('parent_signup', 'cancel_deadline')) = 2
    and (select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.club_event_signup_set(uuid,boolean,timestamp without time zone)'), to_regprocedure('public.parent_events()'),
        to_regprocedure('public.parent_event_join(uuid,uuid)'), to_regprocedure('public.parent_event_leave(uuid,uuid)'))
      and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0300_training_log_rpc_club_scope', coalesce((
    to_regprocedure('public.tl_legacy_admin_club()') is not null
    and not has_function_privilege('anon', to_regprocedure('public.tl_legacy_admin_club()'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.tl_legacy_admin_club()'), 'execute')
    and not has_function_privilege('service_role', to_regprocedure('public.tl_legacy_admin_club()'), 'execute')
    and (select count(*) = 3 from pg_proc p where p.oid in (
      to_regprocedure('public.tl_add(date,text,text,text,time,time,text,boolean)'),
      to_regprocedure('public.tl_confirm(date,text,text,time,time,text,text[])'),
      to_regprocedure('public.tl_edit_session(date,text,time,time,time,text)'))
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%public.tl_legacy_admin_club()%')
  ), false)),
  ('0301_camp_pay_idempotency', coalesce((
    to_regclass('public.camp_payments_request_uq') is not null
    and to_regprocedure('public.camp_pay(uuid,numeric,text,date,text,text)') is not null
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_pay(uuid,numeric,text,date,text,text,uuid)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prorettype = 'jsonb'::regtype
      and p.prosrc like '%on conflict (recorded_by, request_id)%'
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute'))
  ), false)),
  ('0302_match_lifecycle_delete_guards', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.assert_empty_match_draft(public.matches)')
      and p.prosrc like '%draft has related data%' and not has_function_privilege('authenticated', p.oid, 'execute'))
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.matches')
      and t.tgname = 'matches_lifecycle_guard_del' and t.tgenabled = 'O'
      and pg_get_functiondef(t.tgfoid) like '%public.assert_empty_match_draft(old)%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.set_match_technical(uuid,boolean)')
      and p.prosrc like '%for update%' and p.prosrc like '%match is a draft%' and p.prosrc like '%match is cancelled%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.delete_match(uuid)')
      and p.prosrc like '%for update%' and p.prosrc like '%public.assert_empty_match_draft(mt)%')
  ), false)),
  ('0303_serialize_fee_mutations', coalesce((
    (select count(*) = 10 from pg_proc p where p.oid in (
      to_regprocedure('public.event_discount(uuid,uuid,numeric,text)'),
      to_regprocedure('public.match_discount(uuid,uuid,numeric,text)'),
      to_regprocedure('public.event_cancel_payment(uuid)'),
      to_regprocedure('public.match_cancel_payment(uuid)'),
      to_regprocedure('public.event_set_fee(uuid,numeric)'),
      to_regprocedure('public.match_set_fee(uuid,numeric)'),
      to_regprocedure('public.event_roster_remove(uuid,uuid)'),
      to_regprocedure('public.match_fee_remove(uuid,uuid)'),
      to_regprocedure('public.rsvp_fee_drop(uuid,uuid[])'),
      to_regprocedure('public.rsvp_fee_resync(uuid,numeric,numeric)'))
      -- 0442 переводит match_cancel_payment и event_cancel_payment на пустой search_path
      and p.prosecdef and (p.proconfig @> array['search_path=public, pg_temp'] or p.proconfig = array['search_path=""']) and p.prosrc like '%for update%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.event_set_fee(uuid,numeric)')
      and p.prosrc like '%for no key update%')
  ), false)),
  ('0304_explicit_champ_guest_fees', coalesce((
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'matches' and column_name = 'guest_fee')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'match_fees' and column_name = 'is_champ_guest')
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.matches') and tgname = 'guard_champ_guest_match_input' and tgenabled in ('O', 'A'))
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.match_fees') and tgname = 'guard_champ_guest_fee_input' and tgenabled in ('O', 'A'))
    and to_regprocedure('public.match_guest_fee_assign(uuid,numeric)') is not null
    and to_regprocedure('public.match_rsvp_create_guest_series(uuid,uuid,jsonb,numeric)') is not null
    and to_regprocedure('public.match_rsvp_create_guest_draft(uuid,text,text,text,timestamptz,text,text,text,uuid,numeric)') is not null
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.save_match(uuid,uuid,date,text,int,int,jsonb)')
      and p.prosrc like '%champ_guest_sync%')
  ), false)),
  ('0305_parent_historical_paid_status', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.parent_dues_with_payment_status()')
      and p.prosecdef and p.provolatile = 's'
      and p.proargnames @> array['confirmed_paid', 'historical_paid']::text[]
      and p.prosrc like '%parent_access_ok%' and p.prosrc like '%parent_debt_enabled%'
      and not has_function_privilege('anon', p.oid, 'execute')
      and has_function_privilege('authenticated', p.oid, 'execute'))
  ), false)),
  ('0306_match_rsvp_canonical_fee', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_fee_add(uuid,uuid[],numeric)')
      and p.prosrc like '%effective_fee := mt.fee%' and p.prosrc like '%match_invitations%'
      and p.prosrc like '%champ_guest_scope%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_set_fee(uuid,numeric)')
      and p.prosrc like '%fee is managed in match details%' and p.prosrc like '%order by f.player_id for update%')
  ), false)),
  ('0307_match_fee_numeric_bounds', coalesce((
    to_regprocedure('public.normalize_ordinary_match_fee(numeric)') is not null
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.matches')
      and tgname = 'match_fee_finite_guard' and tgenabled in ('O', 'A'))
    and (select count(*) = 3 from pg_proc p where p.oid in (
      to_regprocedure('public.match_rsvp_create_draft(uuid,text,text,text,timestamptz,text,text,text,uuid,numeric)'),
      to_regprocedure('public.match_rsvp_update(uuid,jsonb)'),
      to_regprocedure('public.match_fee_set_started(uuid,numeric)')) and p.prosrc like '%normalize_ordinary_match_fee%')
  ), false)),
  ('0308_ind_extra_attendance_batch', coalesce((
    exists (select 1 from pg_trigger where tgrelid = to_regclass('public.individual_bookings')
      and tgname = 'ind_attendance_version' and tgenabled in ('O', 'A'))
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.extra_bookings')
      and tgname = 'extra_attendance_version' and tgenabled in ('O', 'A'))
    and (select count(*) = 2 from pg_proc p where p.oid in (
      to_regprocedure('public.training_attendance_snapshot(text,uuid)'),
      to_regprocedure('public.training_attendance_save_batch(text,uuid,jsonb)'))
      and p.prosecdef and not has_function_privilege('anon', p.oid, 'execute')
      and has_function_privilege('authenticated', p.oid, 'execute'))
  ), false)),
  ('0347_club_event_cancelled_debt', coalesce((
    (select count(*) from pg_proc p join (values
        (to_regprocedure('public.club_event_participants_list(uuid,text)'), 'authenticated', '''obligation_cancelled'', (ev.status = ''cancelled'' or pt.status = ''cancelled'')'),
        (to_regprocedure('public.club_event_get(uuid)'), 'authenticated', 'filter (where e.status <> ''cancelled'' and b.participant_status <> ''cancelled'')'),
        (to_regprocedure('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'), 'authenticated', '''debt'', case when ev.status = ''cancelled'' or pt.status = ''cancelled'' then 0 else'),
        (to_regprocedure('public.service_payments_event_guard()'), null, 'public.club_event_participants')
      ) v(f, client, part) on v.f = p.oid
      where position(v.part in p.prosrc) > 0 and p.prosecdef and p.proconfig = array['search_path=""']
        and not has_function_privilege('anon', p.oid, 'execute')
        and has_function_privilege('authenticated', p.oid, 'execute') = (v.client is not null)) = 4
  ), false)),
  ('0309_training_log_external_id_immutable', coalesce((
    exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.training_log')
      and t.tgname = 'training_log_guard_external_id' and t.tgenabled in ('O', 'A')
      and t.tgfoid = to_regprocedure('public.training_log_guard_external_id()'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.tl_replace_coach(uuid,text)')
      and p.prosecdef and p.prosrc like '%update public.training_log set coach%'
      and p.prosrc not like '%external_id%')
  ), false)),
  ('0310_parent_calendar_cancelled_slot', exists (select 1 from pg_proc p
    where p.oid = to_regprocedure('public.parent_calendar(uuid,date,date)') and p.prosecdef
      and p.prosrc like '%#1019: подтверждённый отдельный негрупповой слот%'
      and p.prosrc like '%other.kind = tl.kind and other.starts_at = tl.starts_at%'
      and p.prosrc like '%parent_access_ok%')),
  ('0318_coach_today', exists (
    select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today(text)')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today')=1
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.proconfig=array['search_path=""'] and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.trainer_list(boolean)'))
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.pronargdefaults=0
      and p.proargnames=array['p_block'] and p.proargmodes is null
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(replace(replace(p.prosrc,'tbilisi_day((select public.club_tz()), ','tbilisi_day('),'(select public.club_tz())','''Asia/Tbilisi'''),pg_catalog.chr(13),''),'UTF8')),'hex')='6c541d2afa0eedd26e4e8c88dcdd500815942ce3a1f06441e0e961e99e6179ef'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
  )
    and pg_catalog.to_regprocedure('public.current_user_id()') is not null
    and pg_catalog.to_regprocedure('public.club_event_current_club()') is not null
    and exists (select from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.points_player_on_roster(uuid,date)')
      and prorettype='pg_catalog.bool'::pg_catalog.regtype)
    and not exists (
      select from (values
        ('public.users',array['id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.users',array['chosen_role']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.child_links',array['user_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.coach_groups',array['user_id','group_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.groups',array['id','club_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.groups',array['name','location']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.matches',array['id','club_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.matches',array['team','opponent','venue','lifecycle_status']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.matches',array['technical']::pg_catalog.name[],'pg_catalog.bool'::pg_catalog.regtype),
        ('public.matches',array['starts_at','cancelled_at']::pg_catalog.name[],'pg_catalog.timestamptz'::pg_catalog.regtype),
        ('public.matches',array['goals_for','goals_against']::pg_catalog.name[],'pg_catalog.int4'::pg_catalog.regtype),
        ('public.weekly_schedule',array['id','group_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.weekly_schedule',array['location','kind']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.weekly_schedule',array['starts_at']::pg_catalog.name[],'pg_catalog.time'::pg_catalog.regtype),
        ('public.weekly_schedule',array['weekday']::pg_catalog.name[],'pg_catalog.int4'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['group_id','slot_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['day']::pg_catalog.name[],'pg_catalog.date'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['new_starts']::pg_catalog.name[],'pg_catalog.time'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['new_location']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.schedule_day_changes',array['cancelled']::pg_catalog.name[],'pg_catalog.bool'::pg_catalog.regtype),
        ('public.player_group_history',array['group_id','player_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.player_group_history',array['valid_from','valid_to']::pg_catalog.name[],'pg_catalog.date'::pg_catalog.regtype),
        ('public.players',array['id','club_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.sessions',array['id','group_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.sessions',array['source_key']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype),
        ('public.attendance',array['session_id','player_id']::pg_catalog.name[],'pg_catalog.uuid'::pg_catalog.regtype),
        ('public.attendance',array['status']::pg_catalog.name[],'pg_catalog.text'::pg_catalog.regtype)
      ) expected(rel, cols, typ)
      cross join lateral pg_catalog.unnest(expected.cols) col(name)
      where not exists (select from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid=a.attrelid
        where a.attrelid=pg_catalog.to_regclass(expected.rel) and c.relkind='r'
          and a.attname=col.name and a.attnum>0 and not a.attisdropped and a.atttypid=expected.typ))),
  ('0422_session_moved_unscheduled', coalesce((
    exists (select from pg_proc p where p.oid = to_regprocedure('public.coach_today_schedule(text)')
      and p.prosecdef and p.provolatile = 's' and p.prorettype = 'jsonb'::regtype
      and p.proconfig = array['search_path=""'] and p.proargnames = array['p_block']
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(replace(replace(p.prosrc,'tbilisi_day((select public.club_tz()), ','tbilisi_day('),'(select public.club_tz())','''Asia/Tbilisi'''),pg_catalog.chr(13),''),'UTF8')),'hex')='8cbbfb0f0763a9abb273da03e95c8e9dfac68f589f3cb0d04869e1124e58d824'
      and p.proowner = (select proowner from pg_proc where oid = to_regprocedure('public.coach_today(text)'))
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute')
      and not exists (select from aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
        where a.grantee <> p.proowner and (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname = 'authenticated') or a.is_grantable)))
    and
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sessions' and column_name = 'moved_from')
    and to_regclass('public.sessions_moved_from_unique') is not null
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.session_special_open(uuid,date,time without time zone,text,date)') and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.session_move_candidates(uuid,date)') and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.open_session(uuid,date)') and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.open_session(uuid,date)') and p.prosrc like '%training_moved%' and p.prosrc like '%roster_access_ok%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.open_session_special(uuid,date,time without time zone,text)') and p.prosrc like '%session_special_open%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.parent_calendar(uuid,date,date)') and p.prosrc like '%mv.moved_from = cal.day%' and p.prosrc like '%#parent-calendar-invited%' and p.prosrc not like '%m.team = player_group_name%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.player_training_history(uuid,date,date)') and p.prosrc like '%session_class_title%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.session_move_plan(uuid,date,time without time zone,date,boolean)') and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.session_special_delete(uuid,boolean)') and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.session_move_relink(uuid,date,boolean)') and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))
    -- клубная изоляция (0379, 0380) не потеряна и есть у новых функций
    and (select count(*) = 7 from pg_proc p where p.prosrc like '%assert_my_club%' and p.oid in (
      to_regprocedure('public.open_session(uuid,date)'), to_regprocedure('public.player_training_history(uuid,date,date)'),
      to_regprocedure('public.session_special_open(uuid,date,time without time zone,text,date)'), to_regprocedure('public.session_move_candidates(uuid,date)'),
      to_regprocedure('public.session_move_plan(uuid,date,time without time zone,date,boolean)'), to_regprocedure('public.session_special_delete(uuid,boolean)'),
      to_regprocedure('public.session_move_relink(uuid,date,boolean)')))
    and to_regclass('public.session_move_log') is not null and not has_table_privilege('authenticated', to_regclass('public.session_move_log'), 'select')
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.attendance') and tgname = 'attendance_special_not_future' and not tgisinternal)
  ), false)),
  ('0353_parent_calendar_invited_matches', coalesce((select p.prosecdef and p.prosrc like '%#parent-calendar-invited%'
      and p.prosrc like '%match_invitations inv%' and p.prosrc not like '%m.team = player_group_name%' and p.prosrc like '%parent_access_ok%'
    from pg_proc p where p.oid = to_regprocedure('public.parent_calendar(uuid,date,date)')), false)),
  ('0312_owner_income_subscription_month', coalesce((to_regprocedure('public.owner_income_month_summary(date)') is not null and (select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = to_regprocedure('public.owner_income_month_summary(date)')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid = to_regprocedure('public.owner_income_month_summary(date)') and has_function_privilege(r, p.oid, 'execute')) and has_function_privilege('authenticated', to_regprocedure('public.owner_income_month_summary(date)'), 'execute') and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = to_regprocedure('public.owner_income_month_summary(date)') and a.grantee = 0)), false)),
  ('0313_payment_intake_snapshot', coalesce((
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'payments' and column_name = 'intake_branch')
    and to_regprocedure('public.payment_intake_branches(uuid)') is not null
    and to_regprocedure('public.payment_add_at_branch(uuid,uuid,numeric,date,text,date,text)') is not null
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.payment_intake_receipt(uuid,uuid,numeric,date,text,date,text)')
      and p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and pg_get_functiondef(to_regprocedure('public.cash_report(date,date,text,uuid,text)')) like '%p.intake_branch as location%'
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('public.payments') and tgname = 'payments_intake_branch' and tgenabled = 'O')
  ), false)),
  ('0331_camp_refund_method', coalesce((
    to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)') is not null
    and to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid)') is null
    and to_regprocedure('public.camp_refund(uuid,numeric,date,text)') is null
    and has_function_privilege('authenticated', to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)'), 'execute')
    and not has_function_privilege('public', to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)'), 'execute')
    and (select p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'] and position('bad method' in p.prosrc) > 0
           from pg_proc p where p.oid = to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)'))
  ), false)),
  ('0332_notify_points_rating_letter', coalesce(to_regprocedure('public.notify_points_ledger()') is not null
    and pg_get_functiondef(to_regprocedure('public.notify_points_ledger()')) like '%нет оценки%', false)),
  ('0333_player_tournament_ratings', coalesce(exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.player_tournament_ratings(uuid)')
      and p.prosecdef and p.proconfig = array['search_path=""']
      and position('pl.club_id = public.club_event_current_club()' in p.prosrc) > 0
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')), false)),
  ('0337_match_fee_save', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_fee_save(uuid,uuid[],numeric,jsonb)')
      and p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
      and p.prosrc like '%order by f.player_id for update%' and p.prosrc like '%match fees changed%'
      and p.prosrc like '%champ_guest_scope%' and p.prosrc like '%fee is managed in match details%'
      and not has_function_privilege('anon', p.oid, 'execute')
      and has_function_privilege('authenticated', p.oid, 'execute'))
  ), false)),
  -- 0351 (#723): приватная версия. Одна ранняя публичная схема не считается применённой.
  ('0351_service_waive', coalesce((
    (select count(*) from pg_class c where c.oid in
       (to_regclass('owner_private.extra_waivers'), to_regclass('owner_private.own_visit_waivers'),
        to_regclass('owner_private.service_waiver_audit'))
       and c.relrowsecurity and not has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
       and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
       and not has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE')) = 3
    and exists (select from pg_proc p where p.oid = to_regprocedure('public.service_waive_state(text,uuid[],boolean,boolean)')
       and p.prosecdef and p.proconfig = array['search_path=""']
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('service_role', p.oid, 'execute')
       and has_function_privilege('authenticated', p.oid, 'execute'))
    and exists (select from pg_policy where polrelid = to_regclass('public.audit_log')
       and polname = 'audit_service_waiver_club' and not polpermissive)
    and (select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('extra_bookings', 'own_visits')
      and column_name in ('waived_reason', 'waived_comment', 'waived_by', 'waived_at')) = 8
    and exists (select 1 from pg_constraint where conrelid = to_regclass('public.extra_bookings') and conname = 'extra_bookings_waived_check')
    and exists (select 1 from pg_constraint where conrelid = to_regclass('public.own_visits') and conname = 'own_visits_waived_check')
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.extra_waive(uuid,uuid,text,text)'), to_regprocedure('public.own_visit_waive(uuid,uuid,text,text)'))
      and p.prosecdef and p.proconfig = array['search_path=public, pg_temp'] and p.prosrc like '%club_event_current_club()%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0)) = 2
    and to_regprocedure('public.service_waive_args_ok(text,text)') is not null
    and not has_function_privilege('authenticated', to_regprocedure('public.service_waive_args_ok(text,text)'), 'execute')
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.extra_set_paid(uuid,uuid,boolean,text,numeric,date)'), to_regprocedure('public.own_visit_set_paid(uuid,uuid,boolean,text,numeric,date)'))
      and p.prosecdef and p.proconfig = array['search_path=public, pg_temp'] and p.prosrc like '%service_waive_undo%' and p.prosrc like '%got = 0 and%'
      and not has_function_privilege('anon', p.oid, 'execute')) = 2
    and pg_get_function_result(to_regprocedure('public.parent_dues_with_payment_status()')) like '%waived numeric%'
    and not has_function_privilege('anon', to_regprocedure('public.parent_dues_with_payment_status()'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.parent_dues_with_payment_status()'), 'execute')
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.parent_dues()'), to_regprocedure('public.parent_dues_with_payment_status()'),
           to_regprocedure('public.player_visit_month(uuid,date)'), to_regprocedure('public.booking_cancel(text,uuid,uuid)'),
           to_regprocedure('public.extra_cancel_session(uuid,text)'), to_regprocedure('public.booking_board()'))
      and p.prosecdef and p.prosrc like '%waived%' and not has_function_privilege('anon', p.oid, 'execute')) = 6
  ), false)),
  ('0334_definer_search_path_helpers', coalesce(((select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = to_regprocedure('public.has_location_admin()')) and (select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = to_regprocedure('public.my_locations()')) and (select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = to_regprocedure('public.my_children()')) and (select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = to_regprocedure('public.my_tournaments()'))), false)),
  ('0335_player_sex', coalesce((
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'players' and column_name = 'sex')
    and exists (select 1 from pg_constraint where conname = 'players_sex_check' and conrelid = to_regclass('public.players'))
  ), false)),
  ('0336_attention_notify_failed', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.notifications_failed_recent()')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%public.club_event_current_club%')
  ), false)),
  ('0350_attention_debt_summary', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.attention_debt_summary()')
      and not p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']
      and p.prosrc like '%public.club_dues()%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0386_trainer_log_names', coalesce((
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'trainers' and column_name = 'log_name')
    and (select count(*) = 3 from pg_proc p where p.oid in (to_regprocedure('public.trainer_names()'), to_regprocedure('public.trainer_options()'),
      to_regprocedure('public.trainer_set_log_name(uuid,integer,text)'))
      and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute'))
    and (select count(*) = 2 from pg_trigger t where t.tgenabled in ('O', 'A') and not t.tgisinternal
      and ((t.tgrelid = to_regclass('public.training_log') and t.tgfoid = to_regprocedure('public.training_log_guard_duplicate()'))
        or (t.tgrelid = to_regclass('public.trainers') and t.tgfoid = to_regprocedure('public.trainers_log_name_default()'))))
    and (select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.tl_add(date,text,text,text,time,time,text,boolean)'),
      to_regprocedure('public.tl_confirm(date,text,text,time,time,text,text[])'))
      and p.prosecdef and p.prosrc like '%public.tl_event_lock%' and p.prosrc like '%public.tl_legacy_admin_club%'
      and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  -- 0406: гость, закрытый без оплаты, не долг у родителя (parent_dues и parent_dues_with_payment_status)
  ('0406_guest_visit_waived_debt', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.parent_dues()'), to_regprocedure('public.parent_dues_with_payment_status()'))
      and p.prosecdef and p.proconfig = array['search_path=public, pg_temp'] and p.prosrc like '%g.paid_amount = 0 and g.amount > 0%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 2
  ), false)),
  ('0441_link_reminder', coalesce((
    to_regclass('public.link_reminders') is not null
    and (select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.link_reminder_list()'), to_regprocedure('public.link_reminder_send(uuid,uuid)'))
      and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and (select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.link_reminder_block(uuid,uuid)'), to_regprocedure('public.link_reminder_text()'))
      and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0433_player_access_coverage', exists (
    select from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.player_access_coverage()')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc
        where pronamespace = 'public'::pg_catalog.regnamespace and proname = 'player_access_coverage') = 1
      and p.prokind = 'f' and p.prosecdef and p.provolatile = 's' and not p.proretset and not p.proisstrict
      and p.prolang = (select oid from pg_catalog.pg_language where lanname = 'plpgsql')
      and p.proconfig = array['search_path=""'] and p.prorettype = 'pg_catalog.jsonb'::pg_catalog.regtype
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''), 'UTF8')), 'hex') = '2a11514bf147aac07de0d0a54b733fdbcbc600936e2ad12ea87fb7ecee005911'
      and pg_catalog.has_function_privilege('authenticated', p.oid, 'execute')
      and not pg_catalog.has_function_privilege('anon', p.oid, 'execute')
      and not pg_catalog.has_function_privilege('service_role', p.oid, 'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
        where a.privilege_type = 'EXECUTE' and (a.grantor <> p.proowner or
          (a.grantee <> p.proowner and (a.grantee is distinct from
            (select oid from pg_catalog.pg_roles where rolname = 'authenticated') or a.is_grantable))))
  )),
  ('0365_guardian_coverage', exists (
    select from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.guardian_coverage()')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc
        where pronamespace = 'public'::pg_catalog.regnamespace and proname = 'guardian_coverage') = 1
      and p.prokind = 'f' and p.prosecdef and p.provolatile = 's' and not p.proretset and not p.proisstrict
      and p.prolang = (select oid from pg_catalog.pg_language where lanname = 'plpgsql')
      and p.proconfig = array['search_path=""'] and p.prorettype = 'pg_catalog.jsonb'::pg_catalog.regtype
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''), 'UTF8')), 'hex') = '63a9193c5995c977ed47b96b4e3505c9c564ac033817b5fa6e0d05ff50f20bbc'
      and pg_catalog.has_function_privilege('authenticated', p.oid, 'execute')
      and not pg_catalog.has_function_privilege('anon', p.oid, 'execute')
      and not pg_catalog.has_function_privilege('service_role', p.oid, 'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
        where a.privilege_type = 'EXECUTE' and (a.grantor <> p.proowner or
          (a.grantee <> p.proowner and (a.grantee is distinct from
            (select oid from pg_catalog.pg_roles where rolname = 'authenticated') or a.is_grantable))))
  )),
  ('0364_player_transfer_group', (
    (select count(*) from pg_catalog.pg_proc z where z.pronamespace='public'::pg_catalog.regnamespace
      and z.proname in ('player_transfer_group','player_save_group_checked')) = 2
    and not exists (
      select 1 from (values
        ('public.player_transfer_group(uuid,uuid,date,boolean,jsonb)', array['p','new_group','d','apply','p_expected'], 'jsonb'::pg_catalog.regtype, array['661ec3200f97937d71cf3d0c4f8a6900e5869362f3f0c556673eff8a7cd5f817', '25b2a9a93a29be6c75a30b242906357df563db22633df62cfeb2a2777b13d779']),
        ('public.player_save_group_checked(uuid,uuid,jsonb,jsonb,uuid,boolean)', array['p_id','p_club','p_row','p_profile','p_expected_group','p_keep_jersey'], 'uuid'::pg_catalog.regtype, array['f5aa36d3488066adf7fd3a3a892d2a3c7c9fbd1dd0d01f559d615f691589297a'])
      ) spec(signature,args,result,digest)
      where not exists (
        select 1 from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(spec.signature)
          and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
          and not p.prosecdef and not p.proretset and not p.proisstrict and p.provolatile='v'
          and p.proretType=spec.result and p.proargnames=spec.args and p.proconfig=array['search_path=""']
          and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(replace(replace(p.prosrc,'tbilisi_day((select public.club_tz()), ','tbilisi_day('),'(select public.club_tz())','''Asia/Tbilisi'''),pg_catalog.chr(13),''),'UTF8')),'hex')=any(spec.digest)
          and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
          and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
          and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
          and not exists (
            select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
            where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner
              or (a.grantee<>p.proowner and (a.grantee is distinct from (select r.oid from pg_catalog.pg_roles r where r.rolname='authenticated')
                or a.is_grantable)))
          )
      )
    )
  )),
  ('0355_parents_roster_links', exists (
    select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.parents_roster_snapshot()')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='parents_roster_snapshot')=1
      and pg_catalog.to_regprocedure('public.parents_roster_links()') is null
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proretset and not p.proisstrict
      and p.proconfig=array['search_path=""'] and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex') in ('5910d9eedd880163329dabafe0b9900a913f8c7028e30b77809a6b320bb2b886', -- 0355
        '352679d667e1e7a82c2261f472a2de434e93c8df0eef04d4b1a78b77d31cd91b') -- тело из 0387 (несколько клубов)
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
  )),
  ('0356_coach_today_club_match', exists (
    select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today_club_match()')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_club_match')=1
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and not p.prosecdef and p.provolatile='s' and not p.proretset and not p.proisstrict
      and p.proconfig=array['search_path=""'] and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(replace(replace(p.prosrc,'tbilisi_day((select public.club_tz()), ','tbilisi_day('),'(select public.club_tz())','''Asia/Tbilisi'''),pg_catalog.chr(13),''),'UTF8')),'hex')='a0ae7083f4976ff28ad6e146c7ff38164117c936adfc001a0f545e982f4055b1'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable))))
  )),
  ('0354_camp_broadcast_recipient_children', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_broadcast_recipients(uuid)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and 'children' = any(p.proargnames)
      and p.prosrc like '%public.player_guardians%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0359_club_profile', coalesce((
    to_regclass('public.club_profile') is not null
    and not has_table_privilege('authenticated', to_regclass('public.club_profile'), 'select')
    and not has_table_privilege('anon', to_regclass('public.club_profile'), 'select')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile()')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%public.club_event_current_club()%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile_save(uuid,jsonb)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%public.audit_log%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0360_club_profile_short_logo', coalesce((
    to_regclass('public.club_profile') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_profile' and column_name = 'logo_url')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_profile' and column_name = 'short_title')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile()')
      and p.prosecdef and p.proconfig = array['search_path=""'] and 'logo_url' = any(p.proargnames)
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile_save(uuid,jsonb)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%v_logo%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0361_club_profile_bot', coalesce((
    to_regclass('public.club_profile') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_profile' and column_name = 'bot_username')
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_profile' and column_name = 'time_zone')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile()')
      and p.prosecdef and p.proconfig = array['search_path=""'] and 'bot_username' = any(p.proargnames)
      and has_function_privilege('authenticated', p.oid, 'execute') and has_function_privilege('service_role', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile_save(uuid,jsonb)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%v_bot%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile_by_bot(text)')
      and p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('service_role', p.oid, 'execute')
      and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_public(text)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%bot_username%'
      and has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0362_club_invite_login', coalesce((
    to_regclass('public.club_profile') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_profile' and column_name = 'invite_code')
    and to_regclass('public.club_profile_invite_code_key') is not null
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile()')
      and p.prosecdef and p.proconfig = array['search_path=""'] and 'invite_code' = any(p.proargnames)
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile_save(uuid,jsonb)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%v_invite%' and p.prosrc like '%v_bot%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.bot_club_profile(text,bigint,text)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('service_role', p.oid, 'execute')
      and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.notify_bots(bigint[])')
      and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('service_role', p.oid, 'execute')
      and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.auth_login_club(text,text,uuid)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('service_role', p.oid, 'execute')
      and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0442_payment_method_all', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.payment_method_change(text,uuid,text,text)') and p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and (select count(*) = 3 from pg_proc p where p.oid in (to_regprocedure('public.payment_method_source(text,uuid)'), to_regprocedure('public.payment_reversal_method_guard()'), to_regprocedure('public.camp_payments_history_guard()'))
      and p.proconfig = array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and (select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.match_cancel_payment(uuid)'), to_regprocedure('public.event_cancel_payment(uuid)'))
      and p.proconfig = array['search_path=""'] and position('payid, p.method)' in p.prosrc) > 0)
    and (select count(*) = 6 from pg_trigger t where not t.tgisinternal and t.tgenabled in ('O', 'A') and (
      (t.tgfoid = to_regprocedure('public.payment_reversal_method_guard()') and t.tgname in ('camp_payments_reversal_method', 'match_payments_reversal_method', 'tournament_payments_reversal_method', 'service_payments_reversal_method'))
      or (t.tgname = 'camp_payments_immutable' and t.tgfoid = to_regprocedure('public.camp_payments_history_guard()'))
      or (t.tgname = 'camp_payments_history_audit' and t.tgfoid = to_regprocedure('public.payment_history_audit()'))))
  ), false)),
  ('0363_club_isolation_base', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.my_club()')
      and p.prosecdef and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and to_regprocedure('public.is_admin_of(uuid)') is not null
    and to_regprocedure('public.club_of_player(uuid)') is not null
    and to_regprocedure('public.club_of_user(uuid)') is not null
    and exists (select 1 from pg_trigger t where t.tgname = 'users_default_club' and t.tgrelid = to_regclass('public.users'))
    and (select count(*) from pg_policies where schemaname = 'public' and policyname = 'club_isolation' and permissive = 'RESTRICTIVE') >= 94
    and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'players' and policyname = 'club_isolation')
    and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'attendance' and policyname = 'club_isolation')
  ), false)),
  ('0367_club_isolation_matches', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_assert_club(uuid)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_assert_fees(uuid)')
      and p.prosrc like '%match_assert_club%' and p.proconfig in (array['search_path=public, pg_temp'], array['search_path=""'])) -- второй вид после 0482
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_cancel_payment(uuid)') and p.prosrc like '%match_assert_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_rsvp_cancel(uuid,text)') and p.prosrc like '%is_admin_of%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_staff_list(date,date)') and p.prosrc like '%my_club()%')
  ), false)),
  ('0368_club_isolation_camps', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_assert_club(uuid)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_pay(uuid,numeric,text,date,text,text,uuid)') and p.prosrc like '%camp_assert_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_refund(uuid,numeric,date,text,uuid,text)') and p.prosrc like '%camp_assert_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_broadcast_recipients(uuid)') and p.prosrc like '%camp_assert_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_save(uuid,text,text,date,date,numeric,date,date,boolean)')
      and p.prosrc like '%camp_assert_club%' and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs order by id%')
  ), false)),
  ('0376_club_isolation_equipment', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.assert_my_club(uuid)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.eq_add_payment(uuid,numeric,date,text,uuid)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.eq_reverse_payment(uuid,text,uuid)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.eq_catalog_save(text,numeric,date)')
      and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs order by id%')
  ), false)),
  ('0377_club_isolation_events', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.event_roster_add(uuid,uuid[])') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.event_pay(uuid,uuid[],numeric,date,text,text)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.event_cancel_payment(uuid)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.set_match_team_group(uuid,uuid,boolean)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.event_list()') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.event_create(text,text,text,date,numeric,uuid)')
      and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs c order by c.id%')
  ), false)),
  ('0378_club_isolation_sessions', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.ind_set_paid(uuid,uuid,boolean,text,date)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.extra_set_attended(uuid,uuid,boolean)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.ind_slot_member_set(uuid,uuid,date,boolean)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.extra_roster_list(date,date)') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.ind_create_session(date,time without time zone,boolean,text,time without time zone)')
      and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs order by id%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.extra_create_session(date,numeric,text,uuid[],uuid[])')
      and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs order by id%')
  ), false)),
  ('0379_club_isolation_payments', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.open_session(uuid,date)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.session_guest_set_paid(uuid,uuid,boolean,text,numeric,date)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.booking_cancellation_assert(uuid)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.debtors(date)') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.create_subscription_month(date)') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.cash_report(date,date,text,uuid,text)') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.payment_info_save(jsonb,jsonb)')
      and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs order by id%')
  ), false)),
  ('0380_club_isolation_players', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.player_training_history(uuid,date,date)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.mark_attendance(uuid,jsonb)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.decide_link(uuid,boolean)') and p.prosrc like '%assert_my_club%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.trainer_stats(date,date)') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.is_match_staff(uuid)') and p.prosrc like '%is_admin_of(c)%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.first_wave_list()') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_article_save(uuid,text,text,text,text,integer,text,text,text,text)')
      and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs order by id%')
  ), false)),
  ('0381_club_isolation_single', coalesce((
    to_regprocedure('public.users_fill_single_club()') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_photos' and column_name = 'club_id')
    and exists (select 1 from pg_policy where polrelid = to_regclass('public.club_photos') and polname = 'club_isolation')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_photo_set(text,text)') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.search_players_for_link(text)')
      and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs c order by c.id%')
  ), false)),
  ('0443_camp_chat_link', coalesce((
    exists (select 1 from pg_class c where c.oid = to_regclass('public.camp_chats') and c.relrowsecurity)
    and not has_table_privilege('authenticated', to_regclass('public.camp_chats'), 'select')
    and (select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.camp_chat_get(uuid)'), to_regprocedure('public.camp_chat_set(uuid,text)'))
      and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0382_club_isolation_points', coalesce((
    to_regprocedure('public.points_start_of(uuid)') is not null
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.points_start()') and p.prosrc like '%points_start_of%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.points_rules_for(uuid,date)') and p.prosrc like '%points_start_of(c)%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.points_rules_list()') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.set_points_start(date)')
      and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs order by id%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.points_rules_save(date,jsonb,text)')
      and p.prosrc like '%my_club()%' and p.prosrc not like '%from clubs order by id%')
  ), false)),
  ('0383_club_isolation_points_check', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.points_consistency(boolean)') and p.prosrc like '%my_club()%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.points_consistency_run(boolean)') and p.prosrc like '%(c is null or%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.extra_set_paid(uuid,uuid,boolean,text,numeric,date)') and p.prosrc like '%assert_my_club%')
  ), false)),
  ('0387_second_club_launch', coalesce((
    (select count(*) from unnest(array['public.club_create(text,text,text,text)', 'public.club_admin_grant(text,bigint)', 'public.club_group_add(text,text,text)',
        'public.auth_shared_login_club(text,text,uuid)', 'public.shared_bot_club_profile(text,bigint,text)']) f
      join pg_proc p on p.oid = to_regprocedure(f)
     where p.prosecdef and has_function_privilege('service_role', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 5
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_create(text,text,text,text)') and p.prosrc like '%attendance_present%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_profile_save(uuid,jsonb)') and p.prosrc like '%bot_username locked%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.public_player_card(text)') and p.prosrc like '%kicksapp%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.equipment_requirement()') and p.prosrc like '%my_club()%')
    -- без 0355 функции нет; если 0355 применена после 0387, повторите 0387
    and not exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.parents_roster_snapshot()') and p.prosrc like '%from public.clubs) <> 1%')
  ), false)),
  ('0384_club_isolation_notify', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.enqueue_to_club_admins(uuid,text,text,uuid,boolean)')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%u.club_id = c%'
      and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute'))
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.notify_link_request()'), to_regprocedure('public.notify_data_request()'),
           to_regprocedure('public.booking_cancel(text,uuid,uuid)'), to_regprocedure('public.booking_signup(text,uuid,uuid)'),
           to_regprocedure('public.camp_notify_application()'), to_regprocedure('public.camp_notify_event()'))
      and p.prosrc like '%enqueue_to_club_admins(%') = 6
  ), false)),
  ('0358_server_now', coalesce((
    (select count(*)=1 from pg_catalog.pg_proc p where p.pronamespace='public'::pg_catalog.regnamespace and p.proname='server_now')
    and exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.server_now()')
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='sql')
      and not p.prosecdef and p.provolatile='v' and not p.proisstrict and not p.proretset
      and p.prorettype='pg_catalog.timestamptz'::pg_catalog.regtype and p.pronargs=0
      and p.proconfig=array['search_path=""']
      and pg_catalog.btrim(p.prosrc, E' \t\r\n')='select pg_catalog.clock_timestamp();'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or
          (a.grantee<>p.proowner and (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))))
  ), false)),
  ('0385_club_brand_color', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_brand_color()')
      and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%brand.color%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_setting_history_key(text)') and p.prosrc like '%brand.color%')
    and exists (select 1 from pg_constraint c where c.conrelid = to_regclass('public.club_settings') and c.conname = 'club_settings_brand_color')
  ), false)),
  -- NOT_APPLIED при APPLIED у 0398: не применена или 0398 применили ещё раз и она вернула свои функции; применить 0413 (она повторяемая)
  ('0413_homework_pilot_groups', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.homework_player(uuid)'), to_regprocedure('public.homework_submit_begin(uuid,uuid,bigint,text)'),
        to_regprocedure('public.homework_submit_finish(uuid,boolean,bigint)'), to_regprocedure('public.homework_review(uuid,boolean,integer,text)'),
        to_regprocedure('public.homework_assign(uuid,uuid[],uuid,date)'), to_regprocedure('public.homework_state()')) and position('homework_on_for' in p.prosrc) > 0) = 6
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.homework_set_enabled(boolean)'), to_regprocedure('public.homework_show(uuid[],text)'))
           and position('homework_admin_still' in p.prosrc) > 0) = 2
    and has_function_privilege('authenticated', to_regprocedure('public.homework_show(uuid[],text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.homework_show(uuid[],text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.homework_on_for(uuid)'), 'execute')
  ), false)),
  ('0398_homework', coalesce((
    (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relrowsecurity
       and c.relname in ('homework_tasks', 'homework_assignments', 'homework_video_consents', 'homework_submissions')
       and not has_table_privilege('anon', c.oid, 'select,insert,update,delete') and not has_table_privilege('authenticated', c.oid, 'select,insert,update,delete')) = 4
    and (select count(*) >= 33 and bool_and(p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute'))
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'homework\_%')
    and (select count(*) from pg_trigger t where t.tgrelid in (to_regclass('public.player_guardians'), to_regclass('public.parental_consents')) and t.tgname = 'homework_access_changed' and t.tgenabled = 'O') = 2
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.homework_assignments') and t.tgname = 'homework_assignment_guard' and t.tgenabled = 'O')
    and (select count(*) from pg_constraint k where k.conrelid = to_regclass('public.homework_submissions') and k.contype = 'f' and cardinality(k.conkey) = 2) = 2
    and has_function_privilege('authenticated', to_regprocedure('public.homework_video_path(uuid)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.homework_submit_finish(uuid,boolean,bigint)'), 'execute')
    and exists (select 1 from pg_constraint k where k.conrelid = to_regclass('public.points_ledger') and k.conname = 'points_ledger_source_type_check'
                 and pg_get_constraintdef(k.oid) like '%homework%')
  ), false)),
  ('0390_training_absences', coalesce((
    to_regclass('public.training_absences') is not null
    and exists (select 1 from pg_class c where c.oid = to_regclass('public.training_absences') and c.relrowsecurity
      and not has_table_privilege('authenticated', c.oid, 'select') and not has_table_privilege('authenticated', c.oid, 'insert') and not has_table_privilege('anon', c.oid, 'select'))
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.training_absence_set(uuid,date,date,boolean)'),
          to_regprocedure('public.training_absence_days(uuid,date,date)'), to_regprocedure('public.group_absences_on_date(uuid,date)'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 3
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.training_day_start(uuid,date)'), to_regprocedure('public.training_absence_until(uuid,date)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'execute')) = 2
  ), false)),
  ('0391_missed_trainings', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.missed_trainings_list()') and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0410_payment_method_cash_guard', coalesce((
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='2df96570f62785f4ce3f4ac959301536' and p.prosecdef and p.proconfig=array['search_path=""'] and p.provolatile='v' and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype)
      and exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payments_check_cancel()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='9efa6eba6b485fa0396aee9e350a7c87' and not p.prosecdef and p.proconfig=array['search_path=""'] and p.provolatile='v' and p.prorettype='pg_catalog.trigger'::pg_catalog.regtype) and
      coalesce(pg_catalog.has_function_privilege('authenticated',pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)'),'execute'),false)
      and not coalesce(pg_catalog.has_function_privilege('anon',pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)'),'execute'),true)
      and not coalesce(pg_catalog.has_function_privilege('service_role',pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)'),'execute'),true)
      and not coalesce(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('public.payments'),'update'),true)
      and not exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl
          where p.oid=pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') and acl.privilege_type='EXECUTE' and
          (acl.grantor<>p.proowner or (acl.grantee<>p.proowner and (acl.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or acl.is_grantable)))) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='fde17186afcd086f1bda9b7ccbb03796' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_create(jsonb,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='fbd16f6c864058841d64d49b9547f81a' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_cancel(uuid,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='eaa00c0314b8372e701094f400a793c0' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_decide(uuid,boolean,jsonb,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='e1cd29558f5acf906a5912e6fc5096e3' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_assign(text,uuid,uuid,text)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='726dab396c29e6f526757eb45a1c344e' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_refund_void(uuid,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='f16c43d1030f8c33b34e5685fe3eac29' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_settlement_overview()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='3662c38aa69176c65017d0703b4557e3' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.club_event_current_club()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='498ec5ee8bd2fdee12e40f8adf20946b' and p.prosecdef and p.proconfig=array['search_path=""']) and
      pg_catalog.to_regclass('owner_private.cash_handover_items') is not null and
      pg_catalog.to_regclass('owner_private.cash_holder_assignments') is not null and
      pg_catalog.to_regclass('owner_private.cash_refund_allocations') is not null and
      pg_catalog.to_regclass('owner_private.cash_settlement_entries') is not null and
      exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.payments') and t.tgname='payments_check_cancel' and t.tgfoid=pg_catalog.to_regprocedure('public.payments_check_cancel()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=7 and t.tgqual is null and t.tgnargs=0) and
      exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.payments') and t.tgname='payments_intake_branch' and t.tgfoid=pg_catalog.to_regprocedure('public.payments_set_intake_branch()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=7 and t.tgqual is null and t.tgnargs=0) and
      exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.payments') and t.tgname='payments_history_audit' and t.tgfoid=pg_catalog.to_regprocedure('public.payment_history_audit()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=17 and t.tgqual is null and t.tgnargs=0) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payment_history_audit()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='b1529c2450a503cd990778cb8ce65d31' and p.prosecdef and p.proconfig=array['search_path=public'] and p.provolatile='v' and p.prorettype='pg_catalog.trigger'::pg_catalog.regtype)
  ),false)),
  ('0392_child_month', coalesce((
    exists (select 1 from pg_class c where c.oid = to_regclass('public.player_month_notes') and c.relrowsecurity
      and not has_table_privilege('authenticated', c.oid, 'select') and not has_table_privilege('authenticated', c.oid, 'insert') and not has_table_privilege('anon', c.oid, 'select'))
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.month_notes_list(uuid,date)'),
          to_regprocedure('public.month_note_set(uuid,date,text)'), to_regprocedure('public.child_month_summary(uuid,date)'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 3
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.month_note_access(uuid)') and p.prosecdef and not has_function_privilege('authenticated', p.oid, 'execute'))
  ), false)),
  ('0444_owner_subscription_groups', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.owner_income_subscription_groups(date)')
      and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0425_owner_access_fixes', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_access_cash(uuid)') and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.group_name_used(uuid)') and position('lived' in p.prosrc) > 0)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_setting_history_key(text)') and position('equipment.parent_order' in p.prosrc) > 0)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_setting_write(uuid,text,text,text)') and position('equipment.parent_order' in p.prosrc) > 0)
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.groups') and t.tgname = 'groups_no_direct_update' and t.tgenabled = 'O')
    and not has_table_privilege('authenticated', to_regclass('public.groups'), 'insert') and not has_table_privilege('authenticated', to_regclass('public.groups'), 'delete')
    and not has_table_privilege('authenticated', to_regclass('public.location_admins'), 'insert') and not has_table_privilege('authenticated', to_regclass('public.location_admins'), 'delete')
  ), false)),
  ('0450_app_owner_admin', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.app_owner_me()'), to_regprocedure('public.app_clubs()'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 2
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.app_owner_ok(bigint)') and p.prosecdef
        and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute'))
    -- Повтор 0446 возвращает приглашения владельцу Kickstart: применить 0450 еще раз (она повторяемая)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('owner_private.is_app_owner()') and position('super_admin' in p.prosrc) > 0)
  ), false)),
  ('0446_club_self_create', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_invite_create(text)'), to_regprocedure('public.club_invite_list()'), to_regprocedure('public.club_invite_revoke(uuid)'))
        and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 3
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_invite_ok(text)'), to_regprocedure('public.club_self_create(text,text,uuid,bigint,text,jsonb)'))
        and p.prosecdef and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 2
    and to_regclass('owner_private.club_invites') is not null
  ), false)),
  ('0429_club_time_zone', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_currency()'), to_regprocedure('public.club_time_zone_set(uuid,text)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and position('time_zone' in p.prosrc) > 0
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 2
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_tz_of(uuid)'), to_regprocedure('public.club_schedule_started(uuid)'))
        and p.prosecdef and not has_function_privilege('authenticated', p.oid, 'execute')) = 2
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_tz()') and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute'))
    -- Более поздняя миграция вернула в функцию постоянный пояс: применить 0429 еще раз (она повторяемая)
    and not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where p.prokind = 'f' and s.nspname not like 'pg\_%'
        and p.proname <> 'match_rsvp_deadline' and p.prosrc like '%time zone ''Asia/Tbilisi''%')
  ), false)),
  ('0423_club_currency', coalesce((
    exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.club_profile') and a.attname = 'currency' and a.attnotnull and not a.attisdropped)
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_currency()'), to_regprocedure('public.club_currency_set(uuid,text)'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 2
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_currency_sign(uuid)'), to_regprocedure('public.club_money_started(uuid)'))
        and p.prosecdef and not has_function_privilege('authenticated', p.oid, 'execute')) = 2
    and not exists (select 1 from pg_proc p where p.oid in (to_regprocedure('public.camp_broadcast_audience(uuid,text,text)'), to_regprocedure('public.camp_notify_event()'), to_regprocedure('owner_private.cash_notify_event()'),
          to_regprocedure('public.owner_pay_rate_event_set(text,text,numeric,text)'), to_regprocedure('public.owner_salary_calc_apply(date)'), to_regprocedure('public.camp_public(text)'),
          to_regprocedure('public.booking_options_by_telegram(bigint)')) and position('club_currency_sign' in p.prosrc) = 0)
  ), false)),
  ('0396_schedule_holiday', coalesce((
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'schedule_day_changes' and column_name = 'holiday')
    and to_regprocedure('public.schedule_holiday_preview(uuid[],date,date,text)') is not null
    and to_regprocedure('public.schedule_holiday_set(uuid[],date,date,text,boolean)') is not null
    and to_regprocedure('public.schedule_holiday_clear(uuid[],date,date,boolean)') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.schedule_holiday_set(uuid[],date,date,text,boolean)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.schedule_holiday_set(uuid[],date,date,text,boolean)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.sdc_holiday_slots(uuid[],date,date)'), 'execute')
  ), false)),
  ('0420_camp_diary_parallel', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_diary_write(uuid,integer,uuid,text,jsonb)')
      and p.prosecdef and p.proconfig = array['search_path=""']
      and md5(replace(replace(replace(p.prosrc,'tbilisi_day((select public.club_tz()), ','tbilisi_day('),'(select public.club_tz())','''Asia/Tbilisi'''), chr(13)||chr(10), chr(10))) in ('528ca784d491c3ec48107d0b9f9b627f', '4822855120a9bd19e4fb3983cad180de')
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute'))
  ), false)),
  ('0428_camp_diary_score_all', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.camp_diary_write(uuid,integer,uuid,text,jsonb)')
      and p.prosecdef and p.proconfig = array['search_path=""']
      and md5(replace(replace(replace(p.prosrc,'tbilisi_day((select public.club_tz()), ','tbilisi_day('),'(select public.club_tz())','''Asia/Tbilisi'''), chr(13)||chr(10), chr(10))) = '4822855120a9bd19e4fb3983cad180de'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute'))
  ), false)),
  ('0427_schedule_holiday_speed', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.schedule_holiday_set(uuid[],date,date,text,boolean)'), to_regprocedure('public.schedule_holiday_clear(uuid[],date,date,boolean)'))
        and position('with rc as materialized' in p.prosrc) > 0 and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 2
  ), false)),
  ('0439_price_period', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.price_period_preview(uuid[],date,date,numeric)'), to_regprocedure('public.price_period_set(uuid[],date,date,numeric)'), to_regprocedure('public.price_period_cancel(uuid[])'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 3
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.price_period_check(uuid[],date,date,numeric)'), to_regprocedure('public.price_period_rows(uuid,uuid[],date,date)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('authenticated', p.oid, 'execute')) = 2
  ), false)),
  ('0445_booking_settings', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_setting_history_key(text)') and position('booking.cancelHours' in p.prosrc) > 0)
    and exists (select 1 from pg_constraint c where c.conrelid = to_regclass('public.club_settings') and c.conname = 'club_settings_booking_values' and c.convalidated)
  ), false)),
  ('0440_individual_holiday', coalesce((
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'individual_skips' and column_name = 'holiday')
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.ind_holiday_preview(date,date)'), to_regprocedure('public.ind_holiday_set(date,date,text,boolean)'), to_regprocedure('public.ind_holiday_clear(date,date)'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 3
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.ind_holiday_check(date,date)'), to_regprocedure('public.ind_holiday_rows(uuid,date,date)'))
        and p.prosecdef and not has_function_privilege('authenticated', p.oid, 'execute')) = 2
  ), false)),
  ('0448_coach_week', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.coach_week(uuid,boolean)')
        and position('src.named' in p.prosrc) > 0 -- первая версия файла не показывала тренеру замены перенесенное занятие
        and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute'))
  ), false)),
  ('0452_coach_notify', coalesce((
    to_regclass('public.coach_notice_events') is not null
    and (select count(*) from pg_trigger t where t.tgname in ('coach_notify_slot', 'coach_notify_move', 'coach_notify_match', 'coach_notify_flush') and not t.tgisinternal and t.tgenabled = 'O') = 4
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.coach_marks_remind(timestamptz)') and p.prosecdef and not has_function_privilege('authenticated', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_setting_history_key(text)') and position('coach.notify_changes' in p.prosrc) > 0 and position('coach.notify_marks' in p.prosrc) > 0)
  ), false)),
  ('0411_coach_squad_read', coalesce((
    exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_squad(uuid,uuid)')
      and (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_squad')=1
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proretset and not p.proisstrict
      and p.proconfig=array['search_path=""'] and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype
      and p.proargnames=array['g','p'] and p.pronargdefaults=1
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(replace(replace(p.prosrc,'tbilisi_day((select public.club_tz()), ','tbilisi_day('),'(select public.club_tz())','''Asia/Tbilisi'''),pg_catalog.chr(13),''),'UTF8')),'hex')='a70038efefd80a5dff11e2589323b01edaf7090fd4534b429a8cc9f6bdb132be'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))))
  ), false)),
  ('0405_equipment_product_identity', coalesce((
    exists (select 1 from pg_class c where c.oid = to_regclass('public.equipment_products')
      and c.relkind = 'r' and c.relrowsecurity and not c.relforcerowsecurity
      and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not exists (select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee = 0)
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
      and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attnum > 0
        and not a.attisdropped and coalesce(cardinality(a.attacl), 0) > 0))
    and (select count(*) from pg_constraint c where c.conrelid = to_regclass('public.equipment_products') and c.convalidated
      and ((c.contype = 'p' and pg_get_constraintdef(c.oid) = 'PRIMARY KEY (id)')
        or (c.contype = 'u' and c.conname = 'equipment_products_club_key_unique' and pg_get_constraintdef(c.oid) = 'UNIQUE (club_id, catalog_key)')
        or (c.contype = 'u' and c.conname = 'equipment_products_club_id_unique' and pg_get_constraintdef(c.oid) = 'UNIQUE (club_id, id)')
        or (c.contype = 'f' and c.confrelid = to_regclass('public.clubs') and c.confdeltype = 'c'
          and c.conkey = array[(select a.attnum from pg_attribute a where a.attrelid=c.conrelid and a.attname='club_id' and not a.attisdropped)]::smallint[]
          and c.confkey = array[(select a.attnum from pg_attribute a where a.attrelid=c.confrelid and a.attname='id' and not a.attisdropped)]::smallint[]))) = 4
    and exists (select 1 from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
      where d.adrelid = to_regclass('public.equipment_products') and a.attname = 'id' and not a.attisdropped
      and pg_get_expr(d.adbin, d.adrelid) in ('gen_random_uuid()', 'pg_catalog.gen_random_uuid()'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.equipment_product_identity_sync()')
      and p.proowner = (select c.relowner from pg_class c where c.oid = to_regclass('public.equipment_products'))
      and p.prosecdef and p.prorettype = 'trigger'::regtype and p.proconfig = array['search_path=""']
      and md5(p.prosrc) = 'e0b28f52d476a5842806ec6e0b224dda'
      and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute')
      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.equipment_catalog')
      and t.tgname = 'equipment_product_identity_sync' and t.tgfoid = to_regprocedure('public.equipment_product_identity_sync()')
      and not t.tgisinternal and t.tgenabled = 'O' and t.tgtype = 21
      and t.tgqual is null and t.tgnargs = 0 and t.tgconstraint = 0
      and t.tgattr::text = (select string_agg(a.attnum::text, ' ' order by case a.attname when 'club_id' then 0 else 1 end)
        from pg_attribute a where a.attrelid = t.tgrelid and a.attname in ('club_id', 'kit') and not a.attisdropped))
    and case when
       (select count(*) from pg_attribute a where a.attrelid = to_regclass('public.equipment_products') and a.attnotnull and not a.attisdropped
        and ((a.attname in ('id','club_id') and a.atttypid = 'uuid'::regtype) or (a.attname = 'catalog_key' and a.atttypid = 'text'::regtype))) = 3
       and (select count(*) from pg_attribute a where a.attrelid = to_regclass('public.equipment_catalog') and not a.attisdropped
        and ((a.attname = 'club_id' and a.atttypid = 'uuid'::regtype) or (a.attname = 'kit' and a.atttypid = 'text'::regtype))) = 2
      then coalesce((xpath('/row/v/text()', query_to_xml(
        'select not exists (select 1 from public.equipment_catalog c where not exists (select 1 from public.equipment_products p where p.club_id = c.club_id and p.catalog_key = c.kit)) as v',
        false, true, '')))[1]::text = 'true', false)
      else false end
  ), false)),
  ('0430_remote_coach', coalesce((
    (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relrowsecurity
       and c.relname in ('remote_settings', 'remote_members', 'remote_periods')
       and not has_table_privilege('anon', c.oid, 'select,insert,update,delete') and not has_table_privilege('authenticated', c.oid, 'select,insert,update,delete')) = 3
    and (select count(*) = 25 and bool_and(p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute'))
                and count(*) filter (where has_function_privilege('authenticated', p.oid, 'execute')) = 9
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'remote\_%')
    and exists (select 1 from pg_policy k where k.polrelid = to_regclass('public.players') and k.polname = 'players_remote_hidden' and not k.polpermissive)
    and (select count(*) from pg_constraint k where k.conname in ('players_status_check', 'service_payments_kind_check') and pg_get_constraintdef(k.oid) like '%''remote''%') = 2
    -- правки функций 0398 и кассы на месте: более поздняя миграция со старым телом стёрла бы их
    and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ~ 'remote_|''remote'''
           and p.proname in ('homework_is_family', 'homework_can_review', 'homework_consent_ok', 'homework_consent_set', 'homework_player', 'homework_submit_begin',
                             'homework_submit_finish', 'homework_queue', 'homework_review', 'homework_assign', 'homework_drop_lost_consents', 'cash_find_players', 'cash_report', 'cash_day_service', 'erase_parent')) = 15
  ), false)),
  -- 0431: «Оплачено» с суммой 0 не закрывает гостевой визит (#1437)
  ('0431_guest_visit_zero_amount', coalesce((
    select p.prosrc like '%zero amount%'
    from pg_proc p where p.oid = to_regprocedure('public.session_guest_set_paid(uuid,uuid,boolean,text,numeric,date)')
  ), false)),
  -- 0432: one exact scoped Today API, 0318/0422 pre/post 0424 contracts.
  ('0432_coach_today_club', coalesce((
    exists(select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.coach_today_club(uuid,text)')
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.proconfig=array['search_path=""']
      and p.pronargdefaults=0 and p.proargmodes is null and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.coach_today(text)'))
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))
      and p.proargnames=array['p_club','p_block']
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='5bc87b27d66f5b37f614490cebf4588e5f0c483d200a5493e81a9b69f0670584'
      and (select count(*) from pg_catalog.pg_proc q where q.pronamespace='public'::pg_catalog.regnamespace and q.proname='coach_today_club')=1)
    and (not exists (
  select from (values
    ('public.coach_today(text)','coach_today','6c541d2afa0eedd26e4e8c88dcdd500815942ce3a1f06441e0e961e99e6179ef','297cb63ebc06e49c4cd433027c7dee4fc84e0c55bbd1d22279d79b4f73979f33'),
    ('public.coach_today_schedule(text)','coach_today_schedule','8cbbfb0f0763a9abb273da03e95c8e9dfac68f589f3cb0d04869e1124e58d824','fb8b4fe13e10f732802f31a2536f7cb96b2e60647110dd613d7aa9d7e925619d')
  ) expected(signature,fn,pre_hash,post_hash)
  where not exists(select from pg_catalog.pg_proc p
    where p.oid=pg_catalog.to_regprocedure(expected.signature)
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
      and p.prosecdef and p.provolatile='s' and not p.proisstrict and not p.proretset
      and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype and p.proconfig=array['search_path=""']
      and p.pronargdefaults=0 and p.proargmodes is null and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.coach_today(text)'))
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists (select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))
      and p.proargnames=array['p_block']
      and (select count(*) from pg_catalog.pg_proc q where q.pronamespace='public'::pg_catalog.regnamespace and q.proname=expected.fn)=1
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')=case when pg_catalog.to_regprocedure('public.club_tz_of(uuid)') is null then expected.pre_hash else expected.post_hash end)
) and (
  (pg_catalog.to_regprocedure('public.club_tz_of(uuid)') is null and pg_catalog.to_regprocedure('public.club_tz()') is null)
  or (exists(select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.club_tz()')
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='sql')
      and p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=""']
      and p.prorettype='pg_catalog.text'::pg_catalog.regtype and p.pronargdefaults=0
      and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.coach_today(text)'))
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='56cdb6b45a57a66304023bc07bbb5621ead16f5b215b01f9f7d9791015c264db'
      and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not exists(select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantor<>p.proowner or (a.grantee<>p.proowner and
          (a.grantee not in (select oid from pg_catalog.pg_roles where rolname in ('authenticated','service_role')) or a.is_grantable))))
    and exists(select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.club_tz_of(uuid)')
      and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='sql')
      and p.prosecdef and p.provolatile='s' and p.proconfig=array['search_path=""']
      and p.prorettype='pg_catalog.text'::pg_catalog.regtype and p.pronargdefaults=0 and p.proargnames=array['c']
      and p.proowner=(select proowner from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('public.coach_today(text)'))
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')='d220dddd0a51f0ab552fe21ace91e3e6dbe39bf42dadf576f20f7f26b7084075'
      and not pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
      and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
      and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
      and not exists(select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantee<>p.proowner or a.grantor<>p.proowner)))
))
  ),false)),
  ('0393_coach_history', coalesce((
    select (select count(*) from pg_proc z where z.pronamespace = 'public'::regnamespace and z.proname = 'coach_history') = 1
      and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']
      and p.prosrc like '%public.club_event_current_club()%' and p.prosrc like '%public.coach_groups%' and p.prosrc like '%t.user_id = me%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute')
    from pg_proc p where p.oid = to_regprocedure('public.coach_history(date)')
  ), false)),
  ('0395_cash_handover_notify', coalesce((
    to_regprocedure('owner_private.cash_notify_event()') is not null
    and to_regprocedure('owner_private.cash_notify_enabled(uuid)') is not null
    and to_regprocedure('owner_private.cash_notify_amt(numeric)') is not null
    and exists (select 1 from pg_proc where oid = to_regprocedure('owner_private.cash_notify_event()') and prosecdef and proconfig = array['search_path=""'])
    and not has_function_privilege('authenticated', to_regprocedure('owner_private.cash_notify_event()'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('owner_private.cash_notify_event()'), 'execute')
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('owner_private.cash_handovers') and tgname = 'cash_handover_notify_ins' and tgdeferrable and tginitdeferred)
    and exists (select 1 from pg_trigger where tgrelid = to_regclass('owner_private.cash_handovers') and tgname = 'cash_handover_notify_upd' and tgdeferrable and tginitdeferred)
  ), false))
,
  ('0402_notify_switches_in_app', coalesce((
    to_regprocedure('public.club_setting_history_key(text)') is not null
    and (select position('equipment.notify_parent' in prosrc) > 0 and position('booking.notify' in prosrc) > 0 and position('schedule.notify' in prosrc) > 0
                and position('equipment.digest' in prosrc) > 0 and position('equipment.notify_each' in prosrc) > 0 and position('camps.notify''' in prosrc) > 0
                and position('cash.notify' in prosrc) > 0 and position('brand.color' in prosrc) > 0
           from pg_proc where oid = to_regprocedure('public.club_setting_history_key(text)'))
    and not has_function_privilege('authenticated', to_regprocedure('public.club_setting_history_key(text)'), 'execute')
  ), false))
,
  ('0400_subscription_month_player_lock', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.create_subscription_month(date)'), to_regprocedure('public.subscription_month_auto(date)'))
        and p.prosecdef and p.prosrc ~ 'into v_locked from \(select p\.id from public\.players p where p\.status = ''active'' order by p\.id for share\)'
        and p.prosrc like '%pl.id = any(v_locked)%') = 2
  ), false)),
  ('0401_transfer_next_month_subscription', coalesce((
    exists (select 1 from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.player_transfer_group(uuid,uuid,date,boolean,jsonb)')
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(replace(replace(p.prosrc,'tbilisi_day((select public.club_tz()), ','tbilisi_day('),'(select public.club_tz())','''Asia/Tbilisi'''),pg_catalog.chr(13),''),'UTF8')),'hex') = '25b2a9a93a29be6c75a30b242906357df563db22633df62cfeb2a2777b13d779')
  ), false)),
  ('0389_player_card_link_photo', (
    exists (select from pg_catalog.pg_attribute where attrelid = to_regclass('public.player_card_links') and attname = 'show_photo' and not attisdropped)
    and exists (select from pg_catalog.pg_proc where oid = to_regprocedure('public.public_card_photo(text)') and prosecdef and proconfig = array['search_path=""']
      and prosrc like '%l.show_photo%' and prosrc like '%parent_access_ok(l.photo_by%' and prosrc like '%public.public_player_card(tok) is not null%'
      and has_function_privilege('anon', oid, 'execute') and not has_function_privilege('service_role', oid, 'execute'))
    and exists (select from pg_catalog.pg_proc where oid = to_regprocedure('public.pcl_fields_ok(jsonb)') and prosrc like '%''photo''%')
    and exists (select from pg_catalog.pg_proc where oid = to_regprocedure('public.player_card_link_set(uuid,jsonb)') and prosrc like '%show_photo%')
    and exists (select from pg_catalog.pg_proc where oid = to_regprocedure('public.player_card_link_create(uuid,jsonb)') and prosrc like '%show_photo%')
    and exists (select from pg_catalog.pg_proc where oid = to_regprocedure('public.player_card_link_get(uuid)') and prosrc like '%show_photo%')
  )),
  ('0453_parent_debt_status', coalesce((
    select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']
      and p.prosrc like '%public.my_children()%' and p.prosrc like '%public.parent_debts()%'
      and p.prosrc like '%public.parent_dues_with_payment_status()%' and p.prosrc like '%parent_debt_enabled%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute')
    from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.parent_debt_status()')
  ), false)),
  ('0449_player_photo_mask', (
    to_regclass('public.player_photo_masks') is not null
    and exists (select from pg_catalog.pg_trigger where tgrelid = to_regclass('public.player_photos') and tgname = 'player_photo_mask_clear' and tgenabled = 'O')
    and exists (select from pg_catalog.pg_proc where oid = to_regprocedure('public.player_photo_mask_get(uuid)') and prosecdef and proconfig = array['search_path=""']
      and prosrc like '%public.player_photo_get(p)%' and has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute'))
    and exists (select from pg_catalog.pg_proc where oid = to_regprocedure('public.player_photo_mask_set(uuid,text,text)') and prosecdef and proconfig = array['search_path=""']
      and prosrc like '%parent_access_ok(u, p)%' and has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute'))
    and exists (select from pg_catalog.pg_proc where oid = to_regprocedure('public.public_card_photo_mask(text)') and prosecdef and proconfig = array['search_path=""']
      and prosrc like '%public.public_card_photo(tok) is null%' and has_function_privilege('anon', oid, 'execute') and not has_function_privilege('service_role', oid, 'execute'))
  )),
  ('0369_match_stats_not_cancelled', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.match_stats(date,date,text)')
      and not p.prosecdef and p.proconfig = array['search_path=public']
      and p.prosrc like '%tournament_label%' and p.prosrc like '%lifecycle_status <> ''cancelled''%'
      and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
  ), false)),
  ('0412_parent_history_opening_balance', coalesce((
    select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] and p.prosrc like '%sp.op = ''opening_balance'' and sp.kind = ''equipment''%'
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      from pg_proc p where p.oid = to_regprocedure('public.parent_payment_history(uuid,integer,integer,text)')
  ), false)),
  ('0397_quarter_summary', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.quarter_notes_list(uuid,date)'),
          to_regprocedure('public.quarter_note_set(uuid,date,text)'), to_regprocedure('public.child_quarter_summary(uuid,date)'), to_regprocedure('public.group_absences_on_date(uuid,date)'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 4
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.group_absences_on_date(uuid,date)') and 'marked_by' = any(p.proargnames))
    and to_regprocedure('public.month_note_access(uuid)') is not null
    and to_regprocedure('public.child_month_summary(uuid,date)') is null
    and to_regprocedure('public.month_note_set(uuid,date,text)') is null and to_regprocedure('public.month_notes_list(uuid,date)') is null
  ), false)),
  ('0388_club_photos_guest_read', (
    to_regclass('public.club_photos') is not null
    and exists (select from pg_catalog.pg_policies where schemaname='public' and tablename='club_photos'
      and policyname='club_photos_guest_read' and cmd='SELECT' and roles=array['anon']::name[] and qual like '%club_photos_guest_ok(club_id)%')
    and exists (select from pg_catalog.pg_proc where oid = to_regprocedure('public.club_photos_guest_ok(uuid)') and prosecdef
      and proconfig = array['search_path=""'] and prosrc like '%kicksapp%' and has_function_privilege('anon', oid, 'execute'))
    and pg_catalog.has_table_privilege('anon',to_regclass('public.club_photos'),'select')
    and not pg_catalog.has_table_privilege('anon',to_regclass('public.club_photos'),'insert')
    and not pg_catalog.has_table_privilege('anon',to_regclass('public.club_photos'),'update')
    and not pg_catalog.has_table_privilege('anon',to_regclass('public.club_photos'),'delete')
  )),
  -- 0492 (#951, пятая пачка): функции триггеров на пустом search_path
  ('0492_definer_triggers', coalesce((
    select count(*) = 57 and bool_and(p.prosecdef and p.proconfig = array['search_path=""'] and p.prorettype = 'trigger'::regtype
      and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute'))
    from unnest(array[
      'attendance_own_visit_sync', 'camp_change_log_write', 'camp_notify_application', 'camp_participants_log', 'camp_participants_seat_guard',
      'camps_capacity_guard', 'club_articles_stamp', 'consent_doc_versions_guard', 'consent_doc_versions_keep_open', 'consent_doc_versions_no_delete',
      'consent_links_lock', 'consent_mode_guard', 'consent_on_link_delete', 'consent_versions_lock', 'eq_notify_each_order', 'eq_paid_sync',
      'eq_sewing_lines_reset', 'eq_sync_status_with_issues', 'event_cancelled_guard', 'fee_player_cascade_guard', 'match_invitations_former_guard',
      'match_rating_trg_matches', 'match_rating_trg_players', 'match_revisions_log_match', 'match_revisions_log_player', 'notify_bonus', 'notify_points_ledger',
      'parental_consent_event_guard', 'parental_consent_state_guard', 'player_delete_audit', 'player_profiles_after_write', 'player_profiles_before_write',
      'player_profiles_close_jersey', 'player_profiles_create', 'players_clear_jersey_on_team_change', 'players_group_history_sync', 'points_trg_extra',
      'points_trg_extra_row', 'points_trg_group_session', 'points_trg_group_session_row', 'points_trg_individual', 'points_trg_individual_row',
      'points_trg_match_players', 'points_trg_matches', 'points_trg_series_attendance', 'points_trg_series_session', 'points_trg_session_guest',
      'points_trg_start_changed', 'rsvp_invitations_stage', 'rsvp_matches_details_notify', 'rsvp_matches_notify', 'rsvp_notice_flush',
      'tournament_fee_delete_guard', 'waitlist_trg_booked', 'waitlist_trg_extra_session', 'waitlist_trg_freed', 'waitlist_trg_ind_session']) x(fn)
    join pg_proc p on p.oid = to_regprocedure('public.' || x.fn || '()')
  ), false)),
  -- 0490: сообщения о приглашениях на соревнования (#987)
  ('0490_competition_notices', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.competition_notify_enabled(uuid)'), to_regprocedure('public.competition_notice(uuid,text,text[])'),
        to_regprocedure('public.competition_notice_text(uuid,uuid,jsonb,uuid[])'), to_regprocedure('public.competition_notice_put(uuid,uuid,jsonb,uuid[])'),
        to_regprocedure('public.competition_notice_actual(public.notifications)'), to_regprocedure('public.competition_notice_gate()'), to_regprocedure('public.competition_notice_moved()'), to_regprocedure('public.competition_notice_log()'), to_regprocedure('public.competition_notice_tournament()'), to_regprocedure('public.competition_notify_off()')) and p.prosecdef and p.proconfig = array['search_path=""']
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))) = 10
    and exists (select 1 from pg_trigger t where t.tgname = 'competition_notice_moved' and t.tgrelid = to_regclass('public.users') and t.tgenabled = 'O' and t.tgfoid = to_regprocedure('public.competition_notice_moved()'))
    and exists (select 1 from pg_trigger t where t.tgname = 'competition_notice_gate' and t.tgrelid = to_regclass('public.notifications') and t.tgenabled = 'O' and t.tgfoid = to_regprocedure('public.competition_notice_gate()'))
    and (select count(*) from pg_trigger t where t.tgname in ('competition_notify_off_set', 'competition_notify_off_del') and t.tgrelid = to_regclass('public.club_settings') and t.tgenabled = 'O') = 2
    and (select count(*) from pg_attribute a where a.attrelid = to_regclass('public.notifications') and a.attname in ('competition_id', 'competition_notice') and not a.attisdropped) = 2
    and (select count(*) from pg_trigger t where t.tgenabled = 'O' and t.tginitdeferred and (t.tgname, t.tgrelid, t.tgfoid) in (
        ('competition_notice_log', to_regclass('public.competition_log'), to_regprocedure('public.competition_notice_log()')),
        ('competition_notice_tournament', to_regclass('public.tournaments'), to_regprocedure('public.competition_notice_tournament()')))) = 2
    and (select p.prosrc like '%''competitions.notify''%' from pg_proc p where p.oid = to_regprocedure('public.club_setting_history_key(text)'))
  ), false)),
  -- 0489: филиал дохода в форме оплаты (#1308)
  ('0489_payment_income_branch', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.payment_income_branch(uuid,text,text,date)') and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']
      and p.prosrc like '%public.my_club()%' and p.prosrc like '%is_location_admin%' and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute'))
    and exists (select 1 from pg_trigger t where t.tgname = 'subscriptions_branch_snap' and t.tgrelid = to_regclass('public.subscriptions') and t.tgenabled = 'O' and t.tgfoid = to_regprocedure('public.subscription_branch_snap()'))
    and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, to_regprocedure('public.subscription_branch_snap()'), 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)') and p.prosrc like '%sb.branch_snap_at%')
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.owner_income_subscription_groups(date)') and p.prosrc like '%s.branch_snap_at%')
  ), false)),
  -- 0488: функции цвета чужих клубов закрыты для вызова (#1647)
  ('0488_app_club_color_off', coalesce(((select count(*) from pg_proc p where p.oid in (to_regprocedure('public.app_club_colors(uuid)'), to_regprocedure('public.app_club_color_set(uuid,text,bigint)'))
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))) = 2), false)),
  -- 0487: срок ответа на матч и время напоминаний у каждого клуба (#1108)
  ('0487_match_answer_hours', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.match_rsvp_publish(uuid)'), to_regprocedure('public.match_rsvp_invite(uuid,uuid[])'), to_regprocedure('public.match_rsvp_update(uuid,jsonb)'),
        to_regprocedure('public.match_rsvp_reschedule(uuid,timestamptz,text,text)'), to_regprocedure('public.rsvp_notify_parent(uuid,uuid,text,uuid[],text)'), to_regprocedure('public.rsvp_notify_series(uuid[])'))
        and p.prosrc like '%, mt.rsvp_hours)%') = 6
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.match_hours_setting(uuid,text)'), to_regprocedure('public.match_rsvp_answer_until(timestamptz,int)'))
        and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')) = 2
    and (select p.prosrc like '%match_hours_setting(mt.club_id, ''matches.remindPauseHours'')%' and p.prosrc like '%r.last_h%' from pg_proc p where p.oid = to_regprocedure('public.rsvp_auto_reminders()'))
    and (select p.prosrc like '%''matches.rsvpHours''%' from pg_proc p where p.oid = to_regprocedure('public.club_setting_history_key(text)'))
    and exists (select 1 from pg_trigger g where g.tgname = 'match_rsvp_hours_snap' and g.tgrelid = to_regclass('public.matches') and g.tgenabled = 'O' and g.tgfoid = to_regprocedure('public.match_rsvp_hours_snap()'))
    and (select count(*) from pg_constraint k where k.conname in ('matches_rsvp_hours_range', 'club_settings_match_hours') and k.convalidated) = 2
  ), false)),
  -- 0486: месяц начала долгов по абонементам у каждого клуба (#1107)
  ('0486_club_debt_start', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_debt_start()'), to_regprocedure('public.club_debt_start_preview(uuid,date)'), to_regprocedure('public.club_debt_start_set(uuid,date,date)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%public.is_admin() is%true%' and has_function_privilege('authenticated', p.oid, 'execute')
        and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')) = 3
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.debt_start()'), to_regprocedure('public.debt_start_of(uuid)'))
        and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] and p.prosrc ~ 'debt_start_of|club_profile'
        and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')) = 2
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.parent_debts()'), to_regprocedure('public.subscription_month_auto(date)')) and p.prosrc like '%public.debt_start_of(%') = 2
    and exists (select 1 from pg_constraint k where k.conname = 'club_profile_debt_start_month' and k.conrelid = to_regclass('public.club_profile') and k.convalidated)
  ), false)),
  -- 0485: цвет выбранного клуба из кабинета владельца приложения (#1643). Без 0450 право было бы у владельца Kickstart
  ('0485_app_club_color', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.app_club_colors(uuid)'), to_regprocedure('public.app_club_color_set(uuid,text,bigint)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%owner_private.is_app_owner()%' and has_function_privilege('authenticated', p.oid, 'execute')
        and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')) = 2
    and (select p.prosecdef and p.proconfig = array['search_path=""']
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
        from pg_proc p where p.oid = to_regprocedure('public.club_color_revision(uuid)'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('owner_private.is_app_owner()') and position('super_admin' in p.prosrc) > 0)
  ), false)),
  -- 0484: закрытие ключа возврата за мероприятие (#1228)
  ('0484_club_event_refund_key', coalesce((
    (select p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute')
        and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
        from pg_proc p where p.oid = to_regprocedure('public.club_event_refund_finalize(uuid,uuid,uuid)'))
    and (select p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%pg_advisory_xact_lock%'
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
        from pg_proc p where p.oid = to_regprocedure('public.club_event_refund_key(uuid,uuid)'))
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)'), to_regprocedure('public.service_payments_event_refund_guard()'))
        and p.prosrc like '%perform public.club_event_refund_key(c, %') = 2
    and (select c.relrowsecurity and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate'))
        and exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p' and pg_get_constraintdef(k.oid) = 'PRIMARY KEY (club_id, request_id)')
        from pg_class c where c.oid = to_regclass('public.club_event_refund_cancellations'))
  ), false)),
  -- 0479: возврат за мероприятие (#1228)
  ('0479_club_event_refunds', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_event_refund_sources(uuid,uuid)'), to_regprocedure('public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute')
        and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')) = 2
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_event_refund_state(uuid,uuid,uuid)'), to_regprocedure('public.service_payments_event_refund_guard()'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))) = 2
    and (select count(*) from pg_trigger t where t.tgrelid = to_regclass('public.service_payments') and t.tgenabled in ('O', 'A') and t.tgqual is not null
        and ((t.tgname = 'service_payments_event_refund_guard' and t.tgfoid = to_regprocedure('public.service_payments_event_refund_guard()'))
          or (t.tgname = 'service_payments_event_guard' and t.tgfoid = to_regprocedure('public.service_payments_event_guard()')))) = 2
    and exists (select 1 from pg_index i where i.indexrelid = to_regclass('public.service_payments_single_reversal') and i.indisunique and i.indisvalid)
    and (select count(*) from pg_constraint k where k.conrelid = to_regclass('public.service_payments') and k.convalidated
        and k.conname in ('service_payments_event_op_check', 'service_payments_op_kind_check') and pg_get_constraintdef(k.oid) like '%refund%' and pg_get_constraintdef(k.oid) like '%event%') = 2
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)'), to_regprocedure('public.club_event_participant_set_price(uuid,numeric,text)'),
          to_regprocedure('public.club_event_get(uuid)'), to_regprocedure('public.club_event_participants_list(uuid,text)'), to_regprocedure('public.club_dues()'),
          to_regprocedure('public.parent_dues()'), to_regprocedure('public.parent_dues_with_payment_status()')) and p.prosrc like '%op in (''payment'', ''refund'')%') = 7
    and (select p.prosrc like '%r.cancels = x.id and r.op <> ''refund''%' from pg_proc p where p.oid = to_regprocedure('public.payment_method_source(text,uuid)'))
    and (select p.prosrc like '%s.kind = ''event''%' from pg_proc p where p.oid = to_regprocedure('public.payment_method_change(text,uuid,text,text)'))
  ), false)),
  -- 0478: персональные приглашения на соревнования (#987)
  ('0478_competition_invitations', coalesce((
    (select count(*) from pg_class c where c.oid in (to_regclass('public.competitions'), to_regclass('public.competition_invites'), to_regclass('public.competition_log'))
      and c.relkind = 'r' and c.relrowsecurity and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
      and not exists (select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee <> c.relowner)) = 3
    and (select count(*) from pg_constraint k where k.contype = 'f' and k.convalidated and cardinality(k.conkey) = 2
      and (k.conrelid, k.confrelid) in ((to_regclass('public.competitions'), to_regclass('public.tournaments')),
        (to_regclass('public.competition_invites'), to_regclass('public.competitions')), (to_regclass('public.competition_invites'), to_regclass('public.players')))) = 3
    and exists (select 1 from pg_index x where x.indexrelid = to_regclass('public.competitions_tournament_live') and x.indisunique and x.indisvalid)
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.competition_candidates()'), to_regprocedure('public.competition_list()'),
          to_regprocedure('public.competition_get(uuid)'), to_regprocedure('public.competition_history(uuid,uuid)'), to_regprocedure('public.competition_save(uuid,integer,jsonb,boolean)'),
          to_regprocedure('public.competition_invites_set(uuid,integer,uuid[])'), to_regprocedure('public.competition_publish(uuid,integer,text)'),
          to_regprocedure('public.competition_cancel(uuid,integer,text)'), to_regprocedure('public.competition_delete_draft(uuid)'),
          to_regprocedure('public.my_competition_invitations()'), to_regprocedure('public.competition_answer(uuid,uuid,text,text,integer)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute')
        and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')) = 11
    and (select count(*) from pg_proc p where p.pronamespace = to_regnamespace('public') and p.proname in ('competition_admin', 'competition_has_family', 'competition_facts',
          'competition_answer_state', 'competition_log_add', 'competition_lock', 'competition_tournament_guard', 'competition_tournament_changed')
        and p.proconfig = array['search_path=""']
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))) = 8
    and (select count(*) from pg_trigger t where t.tgrelid = to_regclass('public.tournaments') and t.tgenabled = 'O'
      and ((t.tgname = 'competition_tournament_guard' and t.tgfoid = to_regprocedure('public.competition_tournament_guard()'))
        or (t.tgname = 'competition_tournament_changed' and t.tgfoid = to_regprocedure('public.competition_tournament_changed()')))) = 2
  ), false)),
  ('0477_group_plays_matches', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'groups'
    and column_name = 'plays_matches' and data_type = 'boolean' and is_nullable = 'YES' and column_default is null)),
  -- 0482 (#951, третья пачка): проверки доступа и публичная карточка на пустом search_path
  ('0482_definer_access_checks', coalesce((
    select count(*) = 21 and bool_and(p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%public.%'
      and has_function_privilege('anon', p.oid, 'execute') = (p.proname = 'public_player_card')
      and has_function_privilege('authenticated', p.oid, 'execute') = (p.proname in ('public_player_card', 'consent_current_version')))
    from unnest(array['public.camp_assert_admin()', 'public.camp_documents_can_read(uuid)', 'public.camp_is_confirmed(uuid,uuid)', 'public.camp_participant_mine(uuid)',
      'public.club_event_assert_admin()', 'public.consent_current_version(text)', 'public.consent_new_model_for(uuid,uuid)', 'public.eq_assert_admin()',
      'public.event_assert_admin()', 'public.event_assert_staff()', 'public.has_consent(uuid,uuid,text)', 'public.ind_assert_admin()',
      'public.match_assert_fees(uuid)', 'public.parent_access_ok(uuid,uuid)', 'public.parental_consent_link_check(uuid,uuid)', 'public.pcl_parent_ok(uuid)',
      'public.player_team_of(uuid)', 'public.public_player_card(text)', 'public.rsvp_assert_staff(uuid)', 'public.sdc_check_access(uuid)',
      'public.tl_assert_admin()']) x(sig)
    join pg_proc p on p.oid = to_regprocedure(x.sig)
  ), false)),
  -- 0483 (#951, четвертая пачка): внутренние функции на языке SQL на пустом search_path
  ('0483_definer_sql_helpers', coalesce((
    select count(*) = 46 and bool_and(p.prosecdef and p.proconfig = array['search_path=""']
      and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute'))
    from unnest(array['public.booking_notify_enabled(uuid)', 'public.booking_tg_kind(uuid)', 'public.camp_broadcast_participant_ids(uuid,uuid)',
      'public.camp_broadcast_player_ids(uuid,uuid)', 'public.camp_broadcast_targets(uuid,text,text)', 'public.camp_broadcast_unreachable(uuid)',
      'public.camp_broadcast_unreachable_participants(uuid)', 'public.camp_document_is_current(camp_documents)', 'public.camp_notify_enabled(uuid)',
      'public.camp_tariff_reprice_counts(uuid,numeric,numeric)', 'public.champ_guest_eligible(uuid)', 'public.champ_guest_scope(uuid,boolean)',
      'public.club_event_isolation_ok()', 'public.club_event_log_add(uuid,text,jsonb,jsonb)', 'public.club_event_snapshot(uuid)',
      'public.debt_reminder_plan(uuid,date)', 'public.eq_bundle_run(uuid,text,boolean,text)', 'public.eq_bundle_run(uuid,text,boolean,text,uuid)',
      'public.eq_bundle_setting(uuid,text)', 'public.eq_number_taken(uuid,uuid,text)', 'public.eq_price(uuid,text,date)',
      'public.event_fee_recalc(uuid,uuid)', 'public.event_player_covered(uuid,uuid)', 'public.extra_eligible(uuid,uuid)',
      'public.extra_log(uuid,text,jsonb)', 'public.extra_recipients(uuid)', 'public.extra_session_cap(uuid)', 'public.first_wave_has_booking(uuid,text)',
      'public.ind_price(uuid,date)', 'public.match_fee_recalc(uuid,uuid)', 'public.mp_paid(uuid,uuid)', 'public.notify_direction_enabled(uuid,text)',
      'public.notify_pref_default(text)', 'public.player_added_day(uuid)', 'public.player_added_month(uuid)', 'public.player_paused_month(uuid,date)',
      'public.points_group_at(uuid,date)', 'public.points_rules_for(uuid,date)', 'public.rsvp_fee_allowed(text,uuid)',
      'public.rsvp_log(matches,text,jsonb)', 'public.rule_for(uuid,text,date)', 'public.sdc_notify_enabled(uuid)', 'public.sdc_recipients(uuid,date)',
      'public.service_payment_original(text,uuid,uuid)', 'public.tariff_for(uuid,uuid,date)', 'public.tp_paid(uuid,uuid)']) x(sig)
    join pg_proc p on p.oid = to_regprocedure(x.sig)
  ), false)),
  -- 0481: заявки, история и причина отказа (#793)
  ('0481_leads_history', coalesce((
    exists (select 1 from pg_class c where c.oid = to_regclass('public.trial_events') and c.relkind = 'r' and c.relrowsecurity
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
      and not exists (select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee <> c.relowner))
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.trial_move(uuid,integer,text,jsonb)'), to_regprocedure('public.lead_set_status(uuid,text,text)'),
          to_regprocedure('public.trial_history(uuid)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%public.trial_events%'
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
        and not has_function_privilege('service_role', p.oid, 'execute')) = 3
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.trial_move(uuid,integer,text,jsonb)')
      and p.prosrc like '%reason required%' and p.prosrc like '%closed by family%' and p.prosrc like '%active trial exists%')
  ), false)),
  -- 0480: гостевая веб-заявка на сбор (#1223)
  ('0480_camp_guest_web', coalesce((
    (select count(*) from pg_class c where c.oid in (to_regclass('public.camp_guest_intake'), to_regclass('public.camp_guest_requests')) and c.relkind = 'r' and c.relrowsecurity
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
      and not exists (select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee <> c.relowner)) = 2
    and (select count(*) from pg_constraint k where k.conrelid = to_regclass('public.camp_guest_requests') and k.convalidated
      and k.conname in ('camp_guest_requests_data', 'camp_guest_requests_confirmed')) = 2
    and (select count(*) from (values
        ('public.camp_guest_form(text)', 'anon,authenticated'), ('public.camp_guest_submit(text,uuid,text,date,text,text,uuid,text)', 'anon,authenticated'),
        ('public.camp_guest_intake_get(uuid)', 'authenticated'), ('public.camp_guest_intake_set(uuid,boolean)', 'authenticated'), ('public.camp_my_applications()', 'authenticated'),
        ('public.camp_guest_open_by_telegram(text,bigint,uuid)', 'service_role'), ('public.camp_guest_confirm_by_telegram(text,bigint,uuid,uuid,text)', 'service_role'),
        ('public.camp_guest_discard_by_telegram(text,uuid)', 'service_role'),
        ('public.camp_guest_consent_version()', ''), ('public.camp_guest_blockers(uuid)', ''), ('public.camp_guest_accepting(uuid)', ''), ('public.camp_guest_intake_state(uuid)', ''),
        ('public.camp_guest_name_ok(text)', ''), ('public.camp_guest_purge()', ''), ('public.camp_guest_state(uuid)', ''), ('public.camp_guest_decision_guard()', '')) f(sig, roles)
      join pg_proc p on p.oid = to_regprocedure(f.sig)
      where p.prosecdef and p.proconfig = array['search_path=""']
        and f.roles = (select coalesce(string_agg(r, ',' order by r), '') from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))) = 16
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.camp_applications') and t.tgname = 'camp_guest_decision_guard'
      and t.tgfoid = to_regprocedure('public.camp_guest_decision_guard()') and t.tgenabled = 'O')
  ), false)),
  ('0476_tl_edit_session_identity', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""'] and p.prosrc like '%session exists at new time%' and p.prosrc like '%ambiguous session%'
        and p.prosrc like '%public.tl_legacy_admin_club%' and p.prosrc like '%public.tl_event_lock%'
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      from pg_proc p where p.oid = to_regprocedure('public.tl_edit_session(date,text,time,time,time,text)')
  ), false)),
  ('0475_child_calendar_moved_session', coalesce((
    select p.prosrc like '%public.session_class_title(s.class, s.moved_from)%' and p.prosrc like '%mv.moved_from = cal.day%' and p.prosrc not like '%@TZ@%' and p.prosrc not like '%@D@%'
        and not has_function_privilege('authenticated', p.oid, 'execute')
      from pg_proc p where p.oid = to_regprocedure('calendar_private.child_calendar_rows(uuid,date,date)')
  ), false)),
  ('0474_calendar_same_day_sessions', coalesce((
    select count(*) = 2 and bool_and(p.prosrc like '%#1019: запись другого занятия дня остается%' and p.prosrc like '%o.starts_at = (s.starts_at at time zone%'
        and p.prosrc like '%other.kind = tl.kind and other.starts_at = tl.starts_at%' and p.prosrc not like '%@TZ@%')
      from pg_proc p where p.oid in (to_regprocedure('public.parent_calendar(uuid,date,date)'), to_regprocedure('calendar_private.child_calendar_rows(uuid,date,date)'))
  ), false)),
  ('0473_visit_branch_snapshot', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""'] and position('player_group_history' in p.prosrc) > 0
        and (select count(*) = 2 from pg_trigger t where t.tgname in ('session_guests_branch_snap', 'own_visits_branch_snap')
          and t.tgrelid in (to_regclass('public.session_guests'), to_regclass('public.own_visits'))
          and t.tgfoid = to_regprocedure('public.visit_branch_snap()') and t.tgenabled = 'O' and not t.tgisinternal)
        and exists (select 1 from pg_proc f where f.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)')
          and position('vis.branch_snap_at' in f.prosrc) > 0 and position('ov.branch_snap_at' in f.prosrc) > 0)
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
      from pg_proc p where p.oid = to_regprocedure('public.visit_branch_snap()')
  ), false)),
  -- 0472: фото товара экипировки по ID из 0405 (#1329)
  ('0472_equipment_product_photo', coalesce((
    exists (select 1 from pg_class c where c.oid = to_regclass('public.equipment_product_photos') and c.relkind = 'r' and c.relrowsecurity
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
      and not exists (select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee <> c.relowner))
    and exists (select 1 from pg_constraint k where k.conrelid = to_regclass('public.equipment_product_photos') and k.contype = 'f'
      and k.confrelid = to_regclass('public.equipment_products') and cardinality(k.conkey) = 2 and k.convalidated)
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.eq_product_list()'), to_regprocedure('public.eq_product_photos_get(uuid[])'),
          to_regprocedure('public.eq_product_photo_set(uuid,text)'), to_regprocedure('public.eq_product_photo_remove(uuid)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute')
        and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')) = 4
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.eq_product_photo_club(boolean)'), to_regprocedure('public.eq_product_active(uuid)'),
          to_regprocedure('public.eq_product_jpeg(bytea)'), to_regprocedure('public.eq_product_photo_lock(uuid)'), to_regprocedure('public.equipment_product_photo_cleanup()'))
        and p.proconfig = array['search_path=""']
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))) = 5
    and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.equipment_catalog') and t.tgname = 'equipment_product_photo_cleanup'
      and t.tgfoid = to_regprocedure('public.equipment_product_photo_cleanup()') and t.tgenabled = 'O' and t.tgdeferrable and t.tginitdeferred)
  ), false)),
  ('0471_manual_parent_telegram', coalesce((
    not exists (select from unnest(array['public.player_manual_telegram','public.player_manual_telegram_source']) e(rel)
      where not exists (select from pg_catalog.pg_class c where c.oid=pg_catalog.to_regclass(e.rel) and c.relrowsecurity)
      or exists(select from unnest(array['anon','authenticated','service_role']) r(role_name)
        cross join unnest(array['select','insert','update','delete','truncate','references','trigger']) a(priv)
        where pg_catalog.has_table_privilege(r.role_name,pg_catalog.to_regclass(e.rel),a.priv))
      or exists(select from pg_catalog.pg_policy x where x.polrelid=pg_catalog.to_regclass(e.rel)))
    and exists(select from pg_catalog.pg_constraint c where c.conrelid=pg_catalog.to_regclass('public.player_manual_telegram')
      and c.contype='f' and c.confrelid=pg_catalog.to_regclass('public.player_guardians') and c.confdeltype='n')
    and exists(select from pg_catalog.pg_attribute a where a.attrelid=pg_catalog.to_regclass('public.player_manual_telegram')
      and a.attname='confirmed_consent_doc_id' and a.atttypid='uuid'::regtype and not a.attisdropped)
    and not exists (
      select from (values
        ('public.player_manual_telegram_guardian_removed()', 'ea50847857a7a3783a7f0d5caf637102d2522f46176bd0b944b2eb2a3a4a3b7b', false, 'trigger', false),
        ('public.player_manual_telegram_guardian_added()', '713f89c3958e425fc52d0a1265866044a838a904e895c04618eace53f90bafef', true, 'trigger', false),
        ('public.player_manual_telegram_advance(uuid,uuid,boolean,text)', '37decfc4f5e506959bebf1bfa085fd944a779e8134813573a642c435e8279f42', true, 'void', false),
        ('public.player_manual_telegram_source_changed()', 'ddbf6c2d9727ab83725f392b8ee2d0defc08df5784037cb0d1ef4f8766400f91', true, 'trigger', false),
        ('public.player_manual_telegram_policy_changed()', '91ef6cd9d85f370ebefc761b31ce0bc80d26bd7b101eb70a970a2d559530a1e6', true, 'trigger', false),
        ('public.player_manual_telegram_contact(uuid,text,text,boolean,text)', '2d3907f786f6cbea734d16721cb0155d1ff3429d9210b16f3f7ee63e6663aa49', true, 'jsonb', true)
      ) e(sig,digest,definer,rettype,api) where not exists (
        select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure(e.sig)
          and p.prosecdef=e.definer and p.prokind='f' and p.provolatile='v' and not p.proretset and not p.proisstrict
          and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
          and p.prorettype=pg_catalog.to_regtype('pg_catalog.'||e.rettype) and p.proconfig=array['search_path=""']
          and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)),'UTF8')),'hex')=e.digest
          and (select count(*) from pg_catalog.pg_proc q where q.pronamespace=p.pronamespace and q.proname=p.proname)=1
          and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')=e.api
          and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
          and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
          and not exists(select from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
            where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner or (a.grantee<>p.proowner and
              (not e.api or a.grantee is distinct from (select oid from pg_catalog.pg_roles where rolname='authenticated') or a.is_grantable)))))
      )
    and not exists (
      select from(values
        ('public.player_manual_telegram','player_manual_telegram_guardian_removed','public.player_manual_telegram_guardian_removed()',19,false,false),
        ('public.player_guardians','player_manual_telegram_guardian_added','public.player_manual_telegram_guardian_added()',5,false,false),
        ('public.users','player_manual_telegram_username_changed','public.player_manual_telegram_source_changed()',17,true,true),
        ('public.player_guardians','player_manual_telegram_legacy_revoked','public.player_manual_telegram_source_changed()',17,true,false),
        ('public.player_guardians','player_manual_telegram_link_changed','public.player_manual_telegram_source_changed()',13,true,false),
        ('public.parental_consents','player_manual_telegram_consent_revoked','public.player_manual_telegram_source_changed()',21,true,true),
        ('public.parental_consents','player_manual_telegram_consent_deleted','public.player_manual_telegram_source_changed()',9,true,true),
        ('public.players','player_manual_telegram_player_changed','public.player_manual_telegram_source_changed()',17,true,true),
        ('public.club_settings','player_manual_telegram_mode_changed','public.player_manual_telegram_policy_changed()',17,true,true),
        ('public.club_settings','player_manual_telegram_mode_added','public.player_manual_telegram_policy_changed()',5,true,true),
        ('public.club_settings','player_manual_telegram_mode_removed','public.player_manual_telegram_policy_changed()',9,true,true),
        ('public.consent_test_parents','player_manual_telegram_test_parent_changed','public.player_manual_telegram_policy_changed()',29,true,false),
        ('public.consent_versions','player_manual_telegram_legacy_version_changed','public.player_manual_telegram_policy_changed()',29,true,false),
        ('public.consent_doc_versions','player_manual_telegram_doc_changed','public.player_manual_telegram_policy_changed()',29,true,false)
      ) e(rel,name,fn,typ,deferred,qualified) where not exists (
        select from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass(e.rel) and t.tgname=e.name
          and t.tgfoid=pg_catalog.to_regprocedure(e.fn) and t.tgtype=e.typ and t.tgenabled='O'
          and not t.tgisinternal and t.tgdeferrable=e.deferred and t.tginitdeferred=e.deferred
          and (t.tgqual is not null)=e.qualified)
    )
  ),false)),
  ('0470_event_create_copy_roster', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=public'] and p.prosrc like '%select tid, f.player_id, due from tournament_fees f%'
        and p.prosrc like '%assert_my_club%' and p.prosrc like '%my_club()%' and p.prosrc like '%is_admin()%'
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      from pg_proc p where p.oid = to_regprocedure('public.event_create(text,text,text,date,numeric,uuid)')
  ), false)),
  ('0469_tournament_fee_branch_snapshot', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""'] and position('branch_snap_at' in p.prosrc) > 0
        and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.tournament_fees') and t.tgname = 'tournament_fees_branch_snap'
          and t.tgfoid = to_regprocedure('public.tournament_fee_branch_snap()') and t.tgenabled = 'O' and not t.tgisinternal)
        and exists (select 1 from pg_proc f where f.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)') and position('tfee.branch_snap_at' in f.prosrc) > 0)
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
      from pg_proc p where p.oid = to_regprocedure('public.tournament_fee_branch_snap()')
  ), false)),
  ('0468_training_branch_snapshot', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""'] and position('branch_snap_at' in p.prosrc) > 0
        and (select count(*) = 2 from pg_trigger t where t.tgname in ('extra_bookings_branch_snap', 'individual_bookings_branch_snap')
          and t.tgrelid in (to_regclass('public.extra_bookings'), to_regclass('public.individual_bookings'))
          and t.tgfoid = to_regprocedure('public.training_booking_branch_snap()') and t.tgenabled = 'O' and not t.tgisinternal)
        and exists (select 1 from pg_proc f where f.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)')
          and position('xb.branch_snap_at' in f.prosrc) > 0 and position('ib.branch_snap_at' in f.prosrc) > 0)
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
      from pg_proc p where p.oid = to_regprocedure('public.training_booking_branch_snap()')
  ), false)),
  ('0467_order_branch_snapshot', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""'] and position('branch_snap_at' in p.prosrc) > 0
        and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.equipment_orders') and t.tgname = 'equipment_orders_branch_snap'
          and t.tgfoid = to_regprocedure('public.equipment_order_branch_snap()') and t.tgenabled = 'O' and not t.tgisinternal)
        and exists (select 1 from pg_proc f where f.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)') and position('eo.branch_snap_at' in f.prosrc) > 0)
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
      from pg_proc p where p.oid = to_regprocedure('public.equipment_order_branch_snap()')
  ), false)),
  ('0466_event_branch_snapshot', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""'] and position('branch_snap_at' in p.prosrc) > 0
        and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.club_event_participants') and t.tgname = 'club_event_participants_branch_snap'
          and t.tgfoid = to_regprocedure('public.club_event_participant_branch_snap()') and t.tgenabled = 'O' and not t.tgisinternal)
        and exists (select 1 from pg_proc f where f.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)') and position('cep.branch_snap_at' in f.prosrc) > 0)
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
      from pg_proc p where p.oid = to_regprocedure('public.club_event_participant_branch_snap()')
  ), false)),
  ('0465_match_fee_branch_snapshot', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""'] and position('branch_snap_at' in p.prosrc) > 0
        and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.match_fees') and t.tgname = 'match_fees_branch_snap'
          and t.tgfoid = to_regprocedure('public.match_fee_branch_snap()') and t.tgenabled = 'O' and not t.tgisinternal)
        and exists (select 1 from pg_proc f where f.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)') and position('mfee.branch_snap_at' in f.prosrc) > 0)
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
      from pg_proc p where p.oid = to_regprocedure('public.match_fee_branch_snap()')
  ), false)),
  ('0460_camp_branch_snapshot', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""'] and position('branch_snap_at' in p.prosrc) > 0
        and exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.camp_participants') and t.tgname = 'camp_participants_branch_snap'
          and t.tgfoid = to_regprocedure('public.camp_participant_branch_snap()') and t.tgenabled = 'O' and not t.tgisinternal)
        and exists (select 1 from pg_proc f where f.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)') and position('branch_snap_at' in f.prosrc) > 0)
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
      from pg_proc p where p.oid = to_regprocedure('public.camp_participant_branch_snap()')
  ), false)),
  ('0464_weekend_places_reminder', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.booking_weekend_remind(timestamptz)') and p.prosecdef and p.proconfig = array['search_path=""']
        and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute'))
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_setting_history_key(text)') and position('booking.weekend_reminder' in p.prosrc) > 0)
  ), false)),
  ('0459_coach_earnings', coalesce((
    exists (select 1 from pg_class c where c.oid = to_regclass('public.coach_earnings_access') and c.relrowsecurity and not has_table_privilege('authenticated', c.oid, 'select'))
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.coach_earnings(date)'), to_regprocedure('public.owner_coach_earnings_list()'), to_regprocedure('public.owner_coach_earnings_set(uuid,integer,boolean)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 3
  ), false)),
  ('0458_player_notes', coalesce((
    exists (select 1 from pg_class c where c.oid = to_regclass('public.player_notes') and c.relrowsecurity and not has_table_privilege('authenticated', c.oid, 'select'))
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.player_notes_list(uuid,uuid)'), to_regprocedure('public.player_note_add(uuid,uuid,uuid,text)'), to_regprocedure('public.player_note_delete(uuid,uuid,uuid)'))
        and p.prosecdef and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 3
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.player_notes_club(uuid,uuid)') and not has_function_privilege('authenticated', p.oid, 'execute'))
  ), false)),
  ('0463_player_testing', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.testing_groups()'), to_regprocedure('public.testing_catalog(uuid)'), to_regprocedure('public.testing_create_definition(uuid,text,text,text)'), to_regprocedure('public.testing_open(uuid,uuid,date)'), to_regprocedure('public.testing_sheet(uuid)'), to_regprocedure('public.testing_save(uuid,integer,jsonb)'), to_regprocedure('public.testing_publish(uuid,integer)'), to_regprocedure('public.testing_history(uuid)'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
        and not has_function_privilege('service_role', p.oid, 'execute')) = 8
    and to_regclass('public.testing_definitions') is not null and to_regclass('public.testing_rows') is not null
    and exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.testing_sheets') and a.attname = 'last_save_hash' and not a.attisdropped)
    and not coalesce(has_table_privilege('authenticated', to_regclass('public.testing_rows'), 'select'), true)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.testing_open(uuid,uuid,date)') and position('club_tz_of' in p.prosrc) > 0)
  ), false)),
  ('0457_guest_to_own_club', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_guest_can_move(bigint)') and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'))
    -- Повтор 0446 возвращает прежнее тело: применить 0457 еще раз (она повторяемая)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_self_create(text,text,uuid,bigint,text,jsonb)') and position('club_guest_can_move' in p.prosrc) > 0)
  ), false)),
  ('0456_income_sub_month_group', coalesce((
    select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']
        and position('public.subscriptions' in p.prosrc) > 0 and position('pay_month' in p.prosrc) > 0
        and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, p.oid, 'execute'))
      from pg_proc p where p.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)')
  ), false)),
  ('0462_booking_weekend_preview', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.booking_weekend_preview(uuid)'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
        and not has_function_privilege('service_role', p.oid, 'execute')) = 1
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.booking_weekend_preview(uuid)') and p.provolatile = 's' and position('club_tz_of' in p.prosrc) > 0)
  ), false)),
  ('0455_debt_notices', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.debt_notice_preview(text[],uuid[],text[],text)'),
          to_regprocedure('public.debt_notice_send(text[],uuid[],text[],text,uuid[],uuid)'), to_regprocedure('public.debt_notice_log()'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 3
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.debt_notice_plan(uuid,text[],uuid[],text[],text)') and not has_function_privilege('authenticated', p.oid, 'execute'))
    and exists (select 1 from pg_constraint k where k.conrelid = to_regclass('public.debt_reminders') and k.conname = 'debt_reminders_scope_check')
    and exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.debt_reminder_recipients') and a.attname = 'debt_keys' and not a.attisdropped)
  ), false)),
  ('0461_notification_journal', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.notification_journal_page(date,date,text,text,uuid,boolean,text,jsonb,integer)'), to_regprocedure('public.notification_journal_detail(uuid)'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
        and not has_function_privilege('service_role', p.oid, 'execute')) = 2
    -- Повтор 0336 возвращает прежнее тело счетчика: применить 0461 еще раз (она повторяемая)
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.notifications_failed_recent()') and position('notification_club_rows' in p.prosrc) > 0)
    and exists (select 1 from pg_trigger g where g.tgrelid = to_regclass('public.notifications') and g.tgname = 'notifications_set_club' and g.tgenabled = 'O')
    and not coalesce(has_function_privilege('authenticated', to_regprocedure('public.notification_club_rows(uuid,timestamptz,timestamptz)'), 'execute'), true)
  ), false)),
  ('0454_request_link_club', coalesce((
    select p.prosecdef and p.proconfig = array['search_path=""'] and position('club_id = public.my_club()' in p.prosrc) > 0
        and position('link_pending_limit' in p.prosrc) > 0
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
      from pg_proc p where p.oid = to_regprocedure('public.request_link(uuid,text)')
  ), false)),
  ('0451_new_club_fixes', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.guest_visit_fee(uuid)'), to_regprocedure('public.own_visit_fee(uuid)'))
        and position('visit price not set' in p.prosrc) > 0) = 2
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.notify_link_request()'), to_regprocedure('public.notify_data_request()'))
        and position('«Еще → Запросы»' in p.prosrc) > 0) = 2
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.notify_coach_group()') and position('«Отметки»' in p.prosrc) > 0)
  ), false)),
  ('0447_club_export', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_export_begin()'), to_regprocedure('public.club_export_section(uuid,text,integer)'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 2
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.club_export_finish(uuid,boolean)'), to_regprocedure('public.club_export_stale()'), to_regprocedure('public.club_export_removed(uuid[])'))
        and has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')) = 3
    and exists (select 1 from pg_class t where t.oid = to_regclass('public.club_exports') and t.relrowsecurity
        and not has_table_privilege('authenticated', t.oid, 'select,insert,update,delete'))
  ), false)),
  ('0426_players_import', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.players_import(uuid,jsonb,boolean)'), to_regprocedure('public.players_import_undo(uuid)'), to_regprocedure('public.players_import_list()'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 3
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.player_name_key(text)'), to_regprocedure('public.players_import_date(text)'), to_regprocedure('public.players_import_used(uuid[])'))
        and not has_function_privilege('authenticated', p.oid, 'execute')) = 3
    and exists (select 1 from pg_class t where t.oid = to_regclass('public.player_imports') and t.relrowsecurity
        and not has_table_privilege('authenticated', t.oid, 'select,insert,update,delete'))
  ), false)),
  ('0421_club_owner_setup', coalesce((
    (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.group_admin_list()'), to_regprocedure('public.group_save(uuid,text,text,boolean)'),
          to_regprocedure('public.group_delete(uuid)'), to_regprocedure('public.club_access_list(text)'), to_regprocedure('public.club_access_set(uuid,boolean,text[])'))
        and p.prosecdef and p.proconfig = array['search_path=""']
        and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) = 5
    and (select count(*) from pg_proc p where p.oid in (to_regprocedure('public.group_name_used(uuid)'), to_regprocedure('public.group_is_empty(uuid)'), to_regprocedure('public.club_access_locations(uuid)'))
        and p.prosecdef and not has_function_privilege('authenticated', p.oid, 'execute')) = 3
    and exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.club_admin_grant(text,bigint)') and position('owner_private.grants' in p.prosrc) > 0)
  ), false)),
  ('0394_public_card_color', coalesce((
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.public_card_color(text)')
      and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']
      and p.prosrc like '%public.public_player_card(tok) is not null%' and p.prosrc like '%brand.color%'
      and has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('service_role', p.oid, 'execute'))
  ), false))
),
overrides(migration, status) as (
  select '0358_server_now', case
    when coalesce((select applied from m where migration='0358_server_now'),false) then 'APPLIED'
    when exists (select 1 from pg_catalog.pg_proc p where p.pronamespace='public'::pg_catalog.regnamespace and p.proname='server_now') then 'UNKNOWN'
    else 'NOT_APPLIED'
  end
  union all
  select '0047_ind_no_autobook', case
    when not coalesce((select applied from m where migration = '0047_ind_no_autobook'), false) then 'NOT_APPLIED'
    when to_regprocedure('public.ind_create_session(date,time,boolean,text)') is not null then 'APPLIED'
    when to_regprocedure('public.ind_create_session(date,time,boolean,text,time)') is not null then 'SUPERSEDED'
    else 'NOT_APPLIED'
  end
  union all select '0052_ind_change_type', case
    when not coalesce((select applied from m where migration = '0052_ind_change_type'), false) then 'NOT_APPLIED'
    when to_regprocedure('public.ind_edit_session(uuid,date,time,text,boolean)') is not null then 'APPLIED'
    when to_regprocedure('public.ind_edit_session(uuid,date,time,text,boolean,time)') is not null then 'SUPERSEDED'
    else 'NOT_APPLIED'
  end
  union all select '0081_match_stats_drop_old_overload', case
    when to_regprocedure('public.match_stats(date,date)') is not null then 'NOT_APPLIED'
    when to_regprocedure('public.match_stats(date,date,text)') is not null then 'SUPERSEDED'
    else 'NOT_APPLIED'
  end
  union all select '0091_event_list_players_count', case
    when to_regprocedure('public.match_stats(date,date,text)') is not null
     and to_regprocedure('public.event_roster(uuid)') is not null
     and coalesce(pg_get_functiondef(to_regprocedure('public.event_roster(uuid)')) not like '%match_players%', false) then 'SUPERSEDED'
    when coalesce((select applied from m where migration = '0091_event_list_players_count'), false) then 'APPLIED'
    else 'NOT_APPLIED'
  end
  union all select '0317_coach_workspace', case
    when coalesce((select applied from m where migration='0317_coach_workspace'), false) then 'APPLIED'
    when (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='coach_workspace') <> 0 then 'UNKNOWN'
    else 'NOT_APPLIED'
  end
  union all select '0433_player_access_coverage', case
    when coalesce((select applied from m where migration = '0433_player_access_coverage'), false)
     and coalesce((select applied from m where migration = '0365_guardian_coverage'), false) then 'APPLIED'
    when exists (select from pg_catalog.pg_proc where pronamespace = 'public'::pg_catalog.regnamespace and proname = 'player_access_coverage') then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0365_guardian_coverage', case
    when coalesce((select applied from m where migration = '0365_guardian_coverage'), false) then 'APPLIED'
    when exists (select from pg_catalog.pg_proc where pronamespace = 'public'::pg_catalog.regnamespace and proname = 'guardian_coverage') then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0490_competition_notices', case
    when coalesce((select applied from m where migration = '0490_competition_notices'), false) then 'APPLIED'
    when to_regprocedure('public.competition_notice_log()') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0489_payment_income_branch', case
    when coalesce((select applied from m where migration = '0489_payment_income_branch'), false) then 'APPLIED'
    when to_regprocedure('public.payment_income_branch(uuid,text,text,date)') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0487_match_answer_hours', case
    when coalesce((select applied from m where migration = '0487_match_answer_hours'), false) then 'APPLIED'
    when to_regprocedure('public.match_hours_setting(uuid,text)') is not null or to_regprocedure('public.match_rsvp_answer_until(timestamptz,int)') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0486_club_debt_start', case
    when coalesce((select applied from m where migration = '0486_club_debt_start'), false) then 'APPLIED'
    when to_regprocedure('public.debt_start_of(uuid)') is not null or to_regprocedure('public.club_debt_start()') is not null
      or to_regprocedure('public.club_debt_start_preview(uuid,date)') is not null or to_regprocedure('public.club_debt_start_set(uuid,date,date)') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0485_app_club_color', case
    when coalesce((select applied from m where migration = '0485_app_club_color'), false) then 'APPLIED'
    when coalesce((select applied from m where migration = '0488_app_club_color_off'), false) then 'SUPERSEDED'
    when to_regprocedure('public.app_club_colors(uuid)') is not null or to_regprocedure('public.app_club_color_set(uuid,text,bigint)') is not null
      or to_regprocedure('public.club_color_revision(uuid)') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0484_club_event_refund_key', case
    when coalesce((select applied from m where migration = '0484_club_event_refund_key'), false) then 'APPLIED'
    when to_regprocedure('public.club_event_refund_finalize(uuid,uuid,uuid)') is not null or to_regprocedure('public.club_event_refund_key(uuid,uuid)') is not null
      or to_regclass('public.club_event_refund_cancellations') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0479_club_event_refunds', case
    when coalesce((select applied from m where migration = '0479_club_event_refunds'), false) then 'APPLIED'
    when to_regprocedure('public.club_event_record_refund(uuid,uuid,uuid,numeric,text,date,text,uuid,boolean)') is not null or to_regprocedure('public.club_event_refund_sources(uuid,uuid)') is not null
      or to_regprocedure('public.service_payments_event_refund_guard()') is not null or to_regclass('public.service_payments_single_reversal') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0478_competition_invitations', case
    when coalesce((select applied from m where migration = '0478_competition_invitations'), false) then 'APPLIED'
    when to_regclass('public.competitions') is not null or to_regclass('public.competition_invites') is not null
      or exists (select 1 from pg_proc p where p.pronamespace = to_regnamespace('public') and p.proname in ('competition_save', 'competition_answer', 'competition_tournament_guard')) then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0480_camp_guest_web', case
    when coalesce((select applied from m where migration = '0480_camp_guest_web'), false) then 'APPLIED'
    when to_regclass('public.camp_guest_requests') is not null or to_regclass('public.camp_guest_intake') is not null
      or exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like 'camp\_guest\_%') then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0472_equipment_product_photo', case
    when coalesce((select applied from m where migration = '0472_equipment_product_photo'), false) then 'APPLIED'
    when to_regclass('public.equipment_product_photos') is not null or to_regprocedure('public.eq_product_photo_set(uuid,text)') is not null
      or to_regprocedure('public.equipment_product_photo_cleanup()') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0405_equipment_product_identity', case
    when coalesce((select applied from m where migration='0405_equipment_product_identity'), false) then 'APPLIED'
    when to_regclass('public.equipment_products') is not null
      or to_regprocedure('public.equipment_product_identity_sync()') is not null
      or exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.equipment_catalog') and t.tgname = 'equipment_product_identity_sync') then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0432_coach_today_club', case
    when coalesce((select applied from m where migration='0432_coach_today_club'),false) then 'APPLIED'
    when exists(select 1 from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_club') then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0410_payment_method_cash_guard', case
    when coalesce((select applied from m where migration='0410_payment_method_cash_guard'),false) then 'APPLIED'
    when pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') is not null
      and pg_catalog.to_regprocedure('public.payments_check_cancel()') is not null
      and pg_catalog.to_regprocedure('public.cash_settlement_overview()') is not null
      and pg_catalog.to_regprocedure('public.payments_set_intake_branch()') is not null
      and not coalesce((
      ((exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='ff4c5f375fe8d417e2f06db6008c4d74' and p.prosecdef and p.proconfig=array['search_path=public'] and p.provolatile='v' and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype)
      and exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payments_check_cancel()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='0053caa5ac45202b237f888661b31d2a' and not p.prosecdef and p.proconfig=array['search_path=public'] and p.provolatile='v' and p.prorettype='pg_catalog.trigger'::pg_catalog.regtype)) or (exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='2df96570f62785f4ce3f4ac959301536' and p.prosecdef and p.proconfig=array['search_path=""'] and p.provolatile='v' and p.prorettype='pg_catalog.jsonb'::pg_catalog.regtype)
      and exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payments_check_cancel()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='9efa6eba6b485fa0396aee9e350a7c87' and not p.prosecdef and p.proconfig=array['search_path=""'] and p.provolatile='v' and p.prorettype='pg_catalog.trigger'::pg_catalog.regtype)))
      and coalesce(pg_catalog.has_function_privilege('authenticated',pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)'),'execute'),false)
      and not coalesce(pg_catalog.has_function_privilege('anon',pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)'),'execute'),true)
      and (not coalesce(pg_catalog.has_function_privilege('service_role',pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)'),'execute'),true)
        or exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='ff4c5f375fe8d417e2f06db6008c4d74'))
      and not coalesce(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('public.payments'),'update'),true)
      and not exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl
          where p.oid=pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') and acl.privilege_type='EXECUTE' and
          (acl.grantor<>p.proowner or (acl.grantee<>p.proowner and (acl.grantee not in (select oid from pg_catalog.pg_roles where rolname in ('authenticated','service_role')) or acl.is_grantable)))) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_refund_issue(text,uuid,numeric,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='fde17186afcd086f1bda9b7ccbb03796' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_create(jsonb,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='fbd16f6c864058841d64d49b9547f81a' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_cancel(uuid,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='eaa00c0314b8372e701094f400a793c0' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_decide(uuid,boolean,jsonb,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='e1cd29558f5acf906a5912e6fc5096e3' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_handover_assign(text,uuid,uuid,text)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='726dab396c29e6f526757eb45a1c344e' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_refund_void(uuid,text,uuid)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='f16c43d1030f8c33b34e5685fe3eac29' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.cash_settlement_overview()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='3662c38aa69176c65017d0703b4557e3' and p.prosecdef and p.proconfig=array['search_path=""']) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.club_event_current_club()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='498ec5ee8bd2fdee12e40f8adf20946b' and p.prosecdef and p.proconfig=array['search_path=""']) and
      pg_catalog.to_regclass('owner_private.cash_handover_items') is not null and
      pg_catalog.to_regclass('owner_private.cash_holder_assignments') is not null and
      pg_catalog.to_regclass('owner_private.cash_refund_allocations') is not null and
      pg_catalog.to_regclass('owner_private.cash_settlement_entries') is not null and
      exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.payments') and t.tgname='payments_check_cancel' and t.tgfoid=pg_catalog.to_regprocedure('public.payments_check_cancel()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=7 and t.tgqual is null and t.tgnargs=0) and
      exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.payments') and t.tgname='payments_intake_branch' and t.tgfoid=pg_catalog.to_regprocedure('public.payments_set_intake_branch()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=7 and t.tgqual is null and t.tgnargs=0) and
      exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid=pg_catalog.to_regclass('public.payments') and t.tgname='payments_history_audit' and t.tgfoid=pg_catalog.to_regprocedure('public.payment_history_audit()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=17 and t.tgqual is null and t.tgnargs=0) and
      exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payment_history_audit()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='b1529c2450a503cd990778cb8ce65d31' and p.prosecdef and p.proconfig=array['search_path=public'] and p.provolatile='v' and p.prorettype='pg_catalog.trigger'::pg_catalog.regtype)
      ),false) then 'UNKNOWN'
    when (pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') is null or exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payment_set_method(uuid,text,text)') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='ff4c5f375fe8d417e2f06db6008c4d74'))
      and (pg_catalog.to_regprocedure('public.payments_check_cancel()') is null or exists (select 1 from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.payments_check_cancel()') and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10)))='0053caa5ac45202b237f888661b31d2a'))
      then 'NOT_APPLIED'
    else 'UNKNOWN' end
  union all select '0324_camp_diary', case
    when coalesce((select applied from m where migration='0324_camp_diary'), false) then 'APPLIED'
    when to_regnamespace('diary') is not null
      or to_regprocedure('public.camp_diary_read(uuid)') is not null
      or to_regprocedure('public.camp_diary_write(uuid,integer,uuid,text,jsonb)') is not null
      or to_regprocedure('public.renew_notifications_v2(uuid,uuid,bigint)') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0364_player_transfer_group', case
    when coalesce((select applied from m where migration='0364_player_transfer_group'),false) then 'APPLIED'
    when exists (select 1 from pg_catalog.pg_proc p where p.pronamespace='public'::pg_catalog.regnamespace
      and p.proname in ('player_transfer_group','player_save_group_checked')) then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0356_coach_today_club_match', case
    when coalesce((select applied from m where migration='0356_coach_today_club_match'),false)
      and coalesce((select applied from m where migration='0318_coach_today'),false)
      and coalesce((select applied from m where migration='0317_coach_workspace'),false)
      and exists (select from pg_catalog.pg_class where oid=pg_catalog.to_regclass('public.matches') and relrowsecurity) then 'APPLIED'
    when exists (select from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today_club_match') then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0318_coach_today', case
    when coalesce((select applied from m where migration='0318_coach_today'), false)
      and coalesce((select applied from m where migration='0317_coach_workspace'), false) then 'APPLIED'
    when (select pg_catalog.count(*) from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname='coach_today')<>0 then 'UNKNOWN'
    else 'NOT_APPLIED'
  end
  union all select '0389_player_card_link_photo', case
    when coalesce((select applied from m where migration='0389_player_card_link_photo'),false) then 'APPLIED'
    when exists (select from pg_catalog.pg_attribute where attrelid = to_regclass('public.player_card_links') and attname = 'show_photo' and not attisdropped) then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0453_parent_debt_status', case
    when coalesce((select applied from m where migration='0453_parent_debt_status'),false) then 'APPLIED'
    when to_regprocedure('public.parent_debt_status()') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0449_player_photo_mask', case
    when coalesce((select applied from m where migration='0449_player_photo_mask'),false) then 'APPLIED'
    when to_regclass('public.player_photo_masks') is not null then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0392_child_month', case
    when coalesce((select applied from m where migration = '0392_child_month'), false) then 'APPLIED'
    when coalesce((select applied from m where migration = '0397_quarter_summary'), false) then 'SUPERSEDED'
    else 'NOT_APPLIED'
  end
  union all select '0388_club_photos_guest_read', case
    when coalesce((select applied from m where migration='0388_club_photos_guest_read'),false) then 'APPLIED'
    when to_regclass('public.club_photos') is not null and (
      exists (select from pg_catalog.pg_policies where schemaname='public' and tablename='club_photos' and policyname='club_photos_guest_read')) then 'UNKNOWN'
    else 'NOT_APPLIED' end
  union all select '0471_manual_parent_telegram', case
    when coalesce((select applied from m where migration='0471_manual_parent_telegram'),false) then 'APPLIED'
    when pg_catalog.to_regclass('public.player_manual_telegram') is not null
      or pg_catalog.to_regclass('public.player_manual_telegram_source') is not null
      or exists(select from pg_catalog.pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'player_manual_telegram_%')
      or exists(select from pg_catalog.pg_trigger t where t.tgname like 'player_manual_telegram_%' and not t.tgisinternal) then 'UNKNOWN'
    else 'NOT_APPLIED'
  end
  union all select '0173_consent_access', case
    when not coalesce((select applied from m where migration = '0173_consent_access'), false) then 'NOT_APPLIED'
    when not (
      coalesce((select prosrc like '%consent_revoked_at%' from pg_proc where oid = to_regprocedure('public.parent_access_ok(uuid,uuid)')), false)
      and coalesce((select prosrc like '%consent_revoked_at%' from pg_proc where oid = to_regprocedure('public.decide_link(uuid,boolean)')), false)
      and coalesce((select prosrc like '%consent_revoked_at%' from pg_proc where oid = to_regprocedure('public.revoke_consent(uuid)')), false)
      and coalesce((select prosrc like '%consent_revoked_at%' from pg_proc where oid = to_regprocedure('public.export_my_data()')), false)
    ) then 'NOT_APPLIED'
    when exists (
      select 1 from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and p.prosrc like '%consent_revoked_at%'
        and p.oid not in (
          to_regprocedure('public.parent_access_ok(uuid,uuid)')::oid,
          to_regprocedure('public.decide_link(uuid,boolean)')::oid,
          to_regprocedure('public.revoke_consent(uuid)')::oid,
          to_regprocedure('public.export_my_data()')::oid
        )
        -- 0471 только замечает изменение этой колонки, чтобы стереть ручной контакт; правил доступа не меняет.
        -- Исключение действует, пока вся 0471 совпадает с проверенной (тела, права, триггеры).
        and not (p.oid = to_regprocedure('public.player_manual_telegram_source_changed()')::oid
          and coalesce((select applied from m where migration='0471_manual_parent_telegram'),false))
    ) then 'UNKNOWN'
    else 'APPLIED'
  end
),
st(migration, status) as (
  select m.migration, coalesce(o.status, case when m.applied then 'APPLIED' else 'NOT_APPLIED' end)
  from m left join overrides o on o.migration = m.migration
)
-- note для 0176 (требует 0173 и 0175): applied | ready | blocked: ... | inconsistent: ... | ambiguous: ... | unknown: ... (NULL не приводится к false).
select m.migration,
       m.applied,
       st.status,
  case when m.migration = '0176_consent_claim_check' then
    (select case
       when p73 is null or p75 is null or m.applied is null then 'unknown: признак 0173, 0175 или 0176 не определён (NULL)'
       when s176 not in (0, 4) then 'ambiguous: 0176 применена частично (' || s176 || ' из 4 признаков), не применять, разобрать вручную'
       when m.applied and p73 and p75 then 'applied'
       when m.applied then 'inconsistent: 0176 есть, но нет ' || case when not p73 and not p75 then '0173 и 0175' when not p73 then '0173' else '0175' end || ' (не применять заново, разобрать вручную)'
       when p73 and p75 then 'ready: 0173 и 0175 применены, 0176 можно применять'
       else 'blocked: применять нельзя, сначала ' || case when not p73 and not p75 then '0173, затем 0175' when not p73 then '0173' else '0175' end
     end
     from (select (select s2.status = 'APPLIED' from st s2 where s2.migration = '0173_consent_access') as p73,
                  (select s2.status = 'APPLIED' from st s2 where s2.migration = '0175_consent_camp_broadcast_audience') as p75,
                  (exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'notifications' and column_name = 'player_ids'))::int
                  + (exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'notifications' and column_name = 'consent_check_attempts'))::int
                  + (exists (select 1 from pg_proc where oid = to_regprocedure('public.claim_notifications(integer)') and position('parent_access_ok' in prosrc) > 0))::int
                  + (to_regprocedure('public.camp_broadcast_player_ids(uuid,uuid)') is not null)::int as s176) pre)
  end as note
from m
join st on st.migration = m.migration
order by m.migration;
