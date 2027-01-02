# #951: функции SECURITY DEFINER, ещё не переведённые на пустой search_path

Снимок полной базы из master 2a9bfa4 на 02.01.2027, до миграции 0492. Всего 389. Запрос: `pg_proc`, схема `public`, `prosecdef` и `proconfig` без `search_path=""`.

## Функции триггеров (0492 переводит 57, все кроме `payment_history_audit`)

| Функция | Прежний путь |
|---|---|
| `attendance_own_visit_sync()` | `public, pg_temp` |
| `camp_change_log_write()` | `public` |
| `camp_notify_application()` | `public` |
| `camp_participants_log()` | `public` |
| `camp_participants_seat_guard()` | `public` |
| `camps_capacity_guard()` | `public` |
| `club_articles_stamp()` | `public` |
| `consent_doc_versions_guard()` | `public, pg_temp` |
| `consent_doc_versions_keep_open()` | `public, pg_temp` |
| `consent_doc_versions_no_delete()` | `public, pg_temp` |
| `consent_links_lock()` | `public, pg_temp` |
| `consent_mode_guard()` | `public, pg_temp` |
| `consent_on_link_delete()` | `public, pg_temp` |
| `consent_versions_lock()` | `public, pg_temp` |
| `eq_notify_each_order()` | `public, pg_temp` |
| `eq_paid_sync()` | `public` |
| `eq_sewing_lines_reset()` | `public, pg_temp` |
| `eq_sync_status_with_issues()` | `public` |
| `event_cancelled_guard()` | `public, pg_temp` |
| `fee_player_cascade_guard()` | `public` |
| `match_invitations_former_guard()` | `public, pg_temp` |
| `match_rating_trg_matches()` | `public` |
| `match_rating_trg_players()` | `public` |
| `match_revisions_log_match()` | `public` |
| `match_revisions_log_player()` | `public` |
| `notify_bonus()` | `public` |
| `notify_points_ledger()` | `public` |
| `parental_consent_event_guard()` | `public, pg_temp` |
| `parental_consent_state_guard()` | `public, pg_temp` |
| `payment_history_audit()` | `public` |
| `player_delete_audit()` | `public` |
| `player_profiles_after_write()` | `public` |
| `player_profiles_before_write()` | `public` |
| `player_profiles_close_jersey()` | `public` |
| `player_profiles_create()` | `public` |
| `players_clear_jersey_on_team_change()` | `public` |
| `players_group_history_sync()` | `public` |
| `points_trg_extra()` | `public` |
| `points_trg_extra_row()` | `public` |
| `points_trg_group_session()` | `public` |
| `points_trg_group_session_row()` | `public` |
| `points_trg_individual()` | `public` |
| `points_trg_individual_row()` | `public` |
| `points_trg_match_players()` | `public` |
| `points_trg_matches()` | `public` |
| `points_trg_series_attendance()` | `public` |
| `points_trg_series_session()` | `public` |
| `points_trg_session_guest()` | `public` |
| `points_trg_start_changed()` | `public` |
| `rsvp_invitations_stage()` | `public` |
| `rsvp_matches_details_notify()` | `public` |
| `rsvp_matches_notify()` | `public` |
| `rsvp_notice_flush()` | `public` |
| `tournament_fee_delete_guard()` | `public, pg_temp` |
| `waitlist_trg_booked()` | `public` |
| `waitlist_trg_extra_session()` | `public` |
| `waitlist_trg_freed()` | `public` |
| `waitlist_trg_ind_session()` | `public` |

## Внутренние, закрытые для приложения

| Функция | Прежний путь |
|---|---|
| `apply_match_points(uuid)` | `public` |
| `award_bonus(uuid,integer,text)` | `public` |
| `booking_cancellation_assert(uuid)` | `public` |
| `booking_family_notice(uuid,text,text,uuid,uuid[],text,text)` | `public` |
| `booking_notice_once(text,uuid,uuid)` | `public` |
| `booking_options_by_telegram(bigint)` | `public` |
| `booking_session_label(text,uuid)` | `public` |
| `booking_signup_by_telegram(bigint,uuid,text)` | `public` |
| `booking_tg_child(uuid,text)` | `public` |
| `camp_assert_seat(uuid)` | `public` |
| `camp_broadcast_audience(uuid,text,text)` | `public` |
| `camp_broadcast_check(uuid,text,text)` | `public` |
| `camp_document_finish(uuid,boolean)` | `public` |
| `camp_enqueue_admins(text,text,uuid)` | `public` |
| `camp_terms_for(uuid,date)` | `public` |
| `champ_guest_sync(uuid,boolean)` | `public, pg_temp` |
| `claim_notifications(integer)` | `public` |
| `club_event_groups_check(uuid,uuid[])` | `public` |
| `club_event_seat_guard(club_events)` | `public` |
| `consent_record(uuid,uuid,text,text,uuid,text,uuid)` | `public, pg_temp` |
| `debt_month_limit(uuid,boolean,date)` | `public, pg_temp` |
| `enqueue_direction_notification(uuid,text,text,text)` | `public` |
| `enqueue_direction_notification(uuid,text,text,text,uuid[])` | `public` |
| `enqueue_notification(uuid,text,text)` | `public` |
| `enqueue_notification(uuid,text,text,uuid[])` | `public` |
| `enqueue_to_admins(text,text)` | `public` |
| `enqueue_to_guardians(uuid,text,text)` | `public` |
| `eq_bundle_assert_ready()` | `public` |
| `eq_bundle_auto(uuid,text)` | `public` |
| `eq_bundle_run(uuid,text,boolean,text,uuid,text)` | `public` |
| `eq_digest_enabled(uuid)` | `public, pg_temp` |
| `eq_digest_run()` | `public, pg_temp` |
| `eq_fix_issued_statuses()` | `public` |
| `eq_forfeit_mark(uuid,text)` | `public` |
| `eq_freeze_2c(jsonb)` | `public` |
| `eq_lock_player_of_order(uuid)` | `public` |
| `eq_notify_each_enabled(uuid)` | `public, pg_temp` |
| `extra_cap(uuid)` | `public` |
| `fee_pay_request_run(uuid,text,uuid,uuid[],numeric,date,text,text)` | `public, pg_temp` |
| `finish_notification(uuid,boolean,text,boolean,uuid)` | `public` |
| `guest_match_fee(uuid)` | `public` |
| `ind_autocreate(date)` | `public` |
| `ind_book(uuid,uuid)` | `public` |
| `ind_cap(uuid,boolean)` | `public` |
| `lead_submit(bigint,text,text,text,integer,text)` | `public, pg_temp` |
| `match_fees_apply_played(uuid)` | `public, pg_temp` |
| `match_rating_check(uuid)` | `public` |
| `own_visits_backfill(uuid)` | `public, pg_temp` |
| `player_per_visit_day(uuid,date)` | `public, pg_temp` |
| `player_per_visit_month(uuid,date)` | `public, pg_temp` |
| `points_consistency_run(boolean)` | `public` |
| `points_ledger_apply(uuid,text,uuid,jsonb,text)` | `public` |
| `points_player_on_roster(uuid,date)` | `public` |
| `points_reconcile_extra(uuid)` | `public` |
| `points_reconcile_group_session(uuid)` | `public` |
| `points_reconcile_individual(uuid)` | `public` |
| `points_reconcile_match(uuid)` | `public` |
| `points_reconcile_series(uuid)` | `public` |
| `points_series_scan(uuid)` | `public` |
| `rate_limit_hit(text,integer,integer)` | `public` |
| `recalc_match_points(uuid)` | `public` |
| `release_notifications(uuid[],uuid)` | `public` |
| `renew_notifications(uuid,uuid)` | `public` |
| `revoke_bonus(uuid)` | `public` |
| `rsvp_answer_by_telegram(bigint,uuid,text)` | `public` |
| `rsvp_auto_reminders()` | `public` |
| `rsvp_claim_reminder(uuid,uuid,text,uuid)` | `public` |
| `rsvp_fee_assign(uuid,uuid[])` | `public, pg_temp` |
| `rsvp_fee_drop(uuid,uuid[])` | `public, pg_temp` |
| `rsvp_fee_resync(uuid,numeric,numeric)` | `public, pg_temp` |
| `rsvp_lock_match(uuid)` | `public` |
| `rsvp_notify_match(uuid,text,text)` | `public` |
| `rsvp_notify_parent(uuid,uuid,text,uuid[],text)` | `public` |
| `rsvp_notify_players(uuid,text,uuid[])` | `public` |
| `rsvp_notify_series(uuid[])` | `public, pg_temp` |
| `sdc_check_slot(uuid,date,uuid)` | `public, pg_temp` |
| `service_payment_add(text,uuid,uuid,numeric,date,text,uuid)` | `public` |
| `subscription_month_auto(date)` | `public` |
| `waitlist_claim_by_telegram(bigint,uuid)` | `public` |
| `waitlist_join_by_telegram(bigint,uuid,text)` | `public` |
| `waitlist_notify(text,uuid,boolean)` | `public` |
| `waitlist_state(text,uuid)` | `public` |

## Вызываются из приложения (authenticated)

| Функция | Прежний путь |
|---|---|
| `accept_consent(uuid,text,uuid)` | `public, pg_temp` |
| `booking_board()` | `public, pg_temp` |
| `booking_cancel(text,uuid,uuid)` | `public, pg_temp` |
| `booking_cancel_keep(uuid,text)` | `public` |
| `booking_cancel_refund(uuid,text,date,text)` | `public` |
| `booking_cancel_transfer(uuid,text,uuid,text)` | `public` |
| `booking_conflicts(text,uuid,uuid)` | `public` |
| `booking_info_pending()` | `public` |
| `booking_info_seen()` | `public` |
| `booking_is_parent()` | `public` |
| `booking_signup(text,uuid,uuid)` | `public` |
| `booking_transfer_targets(uuid)` | `public` |
| `camp_application_decide(uuid,boolean,text)` | `public` |
| `camp_apply(uuid,text,date,text,text,uuid,text)` | `public` |
| `camp_broadcast_list(uuid)` | `public` |
| `camp_broadcast_preview(uuid,text,text)` | `public` |
| `camp_broadcast_send(uuid,text,text,integer,text)` | `public` |
| `camp_cancel_payment(uuid)` | `public` |
| `camp_document_admin_list(uuid)` | `public` |
| `camp_document_begin(uuid,text,bigint,uuid)` | `public` |
| `camp_document_path(uuid)` | `public` |
| `camp_document_remove(uuid)` | `public` |
| `camp_documents_list(uuid)` | `public` |
| `camp_parent_cancel(uuid)` | `public` |
| `camp_parent_register(uuid,uuid,uuid,text)` | `public` |
| `camp_parent_update(uuid,uuid,text)` | `public` |
| `camp_pay(uuid,numeric,text,date,text,text)` | `public` |
| `camp_refund(uuid,numeric,date,text,uuid,text)` | `public, pg_temp` |
| `camp_register(uuid,uuid,uuid,numeric,text,text)` | `public` |
| `camp_register_guest(uuid,text,text,uuid,numeric,text,text)` | `public` |
| `camp_replace_participant(uuid,uuid,text)` | `public` |
| `camp_save(uuid,text,text,date,date,numeric,date,date,boolean)` | `public` |
| `camp_seats(uuid)` | `public` |
| `camp_set_public(uuid,text,integer)` | `public` |
| `camp_tariff_reprice_preview(uuid,text,numeric)` | `public` |
| `camp_tariff_save(uuid,text,numeric,boolean)` | `public` |
| `camp_terms_save(uuid,jsonb)` | `public` |
| `camp_update_guest(uuid,text,text)` | `public` |
| `camp_update_participant(uuid,uuid,numeric,text,text,text)` | `public` |
| `cancel_link(uuid)` | `public` |
| `cash_day_service(date)` | `public` |
| `cash_find_players(text)` | `public` |
| `cash_report(date,date,text,uuid,text)` | `public` |
| `champ_guest_ids(uuid)` | `public, pg_temp` |
| `child_linked(uuid)` | `public` |
| `club_article_save(uuid,text,text,text,text,integer,text,text,text,text)` | `public` |
| `club_dues()` | `public, pg_temp` |
| `club_event_create(text,text,date,time without time zone,text,numeric,timestamp without time zone,integer,uuid[],text)` | `public` |
| `club_event_delete_draft(uuid)` | `public` |
| `club_event_group_add(uuid,uuid)` | `public` |
| `club_event_group_preview(uuid,uuid)` | `public` |
| `club_event_history(uuid)` | `public` |
| `club_event_list(text)` | `public` |
| `club_event_participant_add(uuid,uuid,boolean)` | `public` |
| `club_event_participant_cancel(uuid)` | `public` |
| `club_event_participant_history(uuid)` | `public` |
| `club_event_participant_restore(uuid)` | `public` |
| `club_event_set_status(uuid,text)` | `public` |
| `club_event_update(uuid,jsonb,text,boolean)` | `public` |
| `club_photo_clear(text)` | `public` |
| `club_photo_set(text,text)` | `public` |
| `create_child_code(uuid)` | `public` |
| `create_subscription_month(date)` | `public` |
| `debt_reminder_log(date)` | `public, pg_temp` |
| `debt_reminder_preview(date)` | `public, pg_temp` |
| `debt_reminder_recipients_list(uuid)` | `public, pg_temp` |
| `debt_reminder_send(date,text,text,uuid[],uuid)` | `public, pg_temp` |
| `debtors(date)` | `public, pg_temp` |
| `decide_link(uuid,boolean)` | `public, pg_temp` |
| `delete_match(uuid)` | `public, pg_temp` |
| `eq_add_payment(uuid,numeric,date,text,uuid)` | `public` |
| `eq_bundle_preview(uuid)` | `public` |
| `eq_bundle_recalc(uuid,text)` | `public` |
| `eq_bundle_recalc(uuid,text,text)` | `public` |
| `eq_cancel_order(uuid,text)` | `public` |
| `eq_catalog_save(text,numeric,date)` | `public` |
| `eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)` | `public` |
| `eq_delete_order(uuid)` | `public` |
| `eq_forfeit_reset(uuid,text)` | `public` |
| `eq_refund(uuid,numeric,date,text,text,uuid)` | `public` |
| `eq_restore_order(uuid,text)` | `public` |
| `eq_restore_order(uuid,text,text)` | `public` |
| `eq_restore_preview(uuid)` | `public` |
| `eq_reverse_payment(uuid,text,uuid)` | `public` |
| `eq_set_issued(uuid,text,boolean,text,date)` | `public` |
| `eq_set_order_date(uuid,date)` | `public` |
| `eq_set_order_status(uuid,text)` | `public` |
| `eq_sewing_mark(uuid[],uuid)` | `public, pg_temp` |
| `eq_sewing_summary()` | `public, pg_temp` |
| `eq_sewing_unmark(uuid)` | `public, pg_temp` |
| `equipment_requirement()` | `public` |
| `erase_parent(uuid)` | `public` |
| `event_add_game(uuid,date,text)` | `public` |
| `event_cancel(uuid,text)` | `public, pg_temp` |
| `event_create(text,text,text,date,numeric,uuid)` | `public` |
| `event_delete(uuid)` | `public, pg_temp` |
| `event_discount(uuid,uuid,numeric,text)` | `public, pg_temp` |
| `event_fees(uuid)` | `public` |
| `event_list()` | `public` |
| `event_pay(uuid,uuid[],numeric,date,text,text)` | `public, pg_temp` |
| `event_pay_req(uuid,uuid,uuid[],numeric,date,text,text)` | `public, pg_temp` |
| `event_payments(uuid)` | `public` |
| `event_restore(uuid)` | `public, pg_temp` |
| `event_roster(uuid)` | `public` |
| `event_roster_add(uuid,uuid[])` | `public` |
| `event_roster_remove(uuid,uuid)` | `public, pg_temp` |
| `event_set_fee(uuid,numeric)` | `public, pg_temp` |
| `event_set_status(uuid,text)` | `public, pg_temp` |
| `export_my_data()` | `public` |
| `extra_add_player(uuid,uuid)` | `public` |
| `extra_cancel_session(uuid,text)` | `public, pg_temp` |
| `extra_create_session(date,numeric,text,uuid[],uuid[])` | `public` |
| `extra_delete_session(uuid)` | `public` |
| `extra_edit_session(uuid,date,numeric,text)` | `public` |
| `extra_ineligible(uuid)` | `public` |
| `extra_remove_player(uuid,uuid)` | `public` |
| `extra_roster_list(date,date)` | `public` |
| `extra_set_attended(uuid,uuid,boolean)` | `public` |
| `extra_set_capacity(uuid,integer)` | `public` |
| `extra_set_paid(uuid,uuid,boolean,text,numeric,date)` | `public, pg_temp` |
| `extra_set_time(uuid,time without time zone,time without time zone)` | `public` |
| `extra_target_group(uuid,uuid,boolean)` | `public` |
| `extra_target_player(uuid,uuid,boolean)` | `public` |
| `extra_waive(uuid,uuid,text,text)` | `public, pg_temp` |
| `fee_discounts(text,uuid)` | `public` |
| `first_wave_add(text[],uuid[])` | `public` |
| `first_wave_friday(boolean)` | `public` |
| `first_wave_list()` | `public` |
| `first_wave_remove(text,uuid)` | `public` |
| `group_parent_usernames(uuid)` | `public, pg_temp` |
| `group_parents(uuid)` | `public` |
| `ind_add_player(uuid,uuid)` | `public` |
| `ind_autocreate_now()` | `public` |
| `ind_create_session(date,time without time zone,boolean,text,time without time zone)` | `public` |
| `ind_delete_session(uuid)` | `public` |
| `ind_edit_session(uuid,date,time without time zone,text,boolean,time without time zone)` | `public` |
| `ind_regulars_overflow(date)` | `public` |
| `ind_remove_player(uuid,uuid)` | `public` |
| `ind_roster_list(date,date)` | `public` |
| `ind_set_attended(uuid,uuid,boolean)` | `public` |
| `ind_set_paid(uuid,uuid,boolean,text,date)` | `public` |
| `ind_set_regular(uuid,boolean,boolean)` | `public` |
| `ind_slot_member_set(uuid,uuid,date,boolean)` | `public` |
| `lead_submit_app(text,text,integer,text,text,boolean)` | `public` |
| `match_discount(uuid,uuid,numeric,text)` | `public, pg_temp` |
| `match_duration_minutes()` | `public` |
| `match_fee_add(uuid,uuid[],numeric)` | `public, pg_temp` |
| `match_fee_remove(uuid,uuid)` | `public, pg_temp` |
| `match_fee_save(uuid,uuid[],numeric,jsonb)` | `public, pg_temp` |
| `match_fee_set_started(uuid,numeric)` | `public, pg_temp` |
| `match_fees_list(uuid)` | `public` |
| `match_fees_sync_played(uuid)` | `public, pg_temp` |
| `match_guest_fee_assign(uuid,numeric)` | `public, pg_temp` |
| `match_guest_fee_status(uuid)` | `public, pg_temp` |
| `match_pay(uuid,uuid[],numeric,date,text,text)` | `public, pg_temp` |
| `match_pay_req(uuid,uuid,uuid[],numeric,date,text,text)` | `public, pg_temp` |
| `match_payments_list(uuid)` | `public` |
| `match_rsvp_answer(uuid,uuid,text)` | `public` |
| `match_rsvp_answer_many(uuid,jsonb)` | `public` |
| `match_rsvp_cancel(uuid,text)` | `public, pg_temp` |
| `match_rsvp_coach_set(uuid,uuid,text)` | `public` |
| `match_rsvp_create_draft(uuid,text,text,text,timestamp with time zone,text,text,text,uuid,numeric)` | `public, pg_temp` |
| `match_rsvp_create_guest_draft(uuid,text,text,text,timestamp with time zone,text,text,text,uuid,numeric)` | `public, pg_temp` |
| `match_rsvp_create_guest_series(uuid,uuid,jsonb,numeric)` | `public, pg_temp` |
| `match_rsvp_create_series(uuid,uuid,jsonb,numeric)` | `public, pg_temp` |
| `match_rsvp_delete_draft(uuid)` | `public` |
| `match_rsvp_invite(uuid,uuid[])` | `public, pg_temp` |
| `match_rsvp_my_matches()` | `public, pg_temp` |
| `match_rsvp_publish(uuid)` | `public, pg_temp` |
| `match_rsvp_publish_series(uuid[])` | `public, pg_temp` |
| `match_rsvp_remind_unanswered(uuid)` | `public` |
| `match_rsvp_remove(uuid,uuid[])` | `public, pg_temp` |
| `match_rsvp_reschedule(uuid,timestamp with time zone,text,text)` | `public, pg_temp` |
| `match_rsvp_restore_marks(uuid)` | `public` |
| `match_rsvp_roster(uuid)` | `public` |
| `match_rsvp_seed(uuid,uuid)` | `public` |
| `match_rsvp_summary(uuid)` | `public` |
| `match_rsvp_update(uuid,jsonb)` | `public, pg_temp` |
| `match_set_fee(uuid,numeric)` | `public, pg_temp` |
| `match_staff_list(date,date)` | `public, pg_temp` |
| `match_staff_set(uuid,jsonb)` | `public, pg_temp` |
| `my_data_consent_ok(uuid)` | `public, pg_temp` |
| `my_link_requests()` | `public, pg_temp` |
| `my_pending_consents()` | `public, pg_temp` |
| `notify_pref_set(text,boolean)` | `public` |
| `notify_prefs_get()` | `public` |
| `own_visit_set_paid(uuid,uuid,boolean,text,numeric,date)` | `public, pg_temp` |
| `own_visit_waive(uuid,uuid,text,text)` | `public, pg_temp` |
| `parent_calendar(uuid,date,date)` | `public, pg_temp` |
| `parent_debts()` | `public, pg_temp` |
| `parent_dues()` | `public, pg_temp` |
| `parent_dues_with_payment_status()` | `public, pg_temp` |
| `parent_first_attendance(uuid)` | `public` |
| `payment_info_save(jsonb,jsonb)` | `public` |
| `player_card_link_create(uuid,jsonb)` | `public, pg_temp` |
| `player_card_link_get(uuid)` | `public, pg_temp` |
| `player_card_link_regen(uuid)` | `public, pg_temp` |
| `player_card_link_revoke(uuid)` | `public, pg_temp` |
| `player_card_link_set(uuid,jsonb)` | `public, pg_temp` |
| `player_card_link_theme(uuid,text)` | `public, pg_temp` |
| `player_exit_preview(uuid)` | `public, pg_temp` |
| `player_group_since(uuid,date,boolean)` | `public, pg_temp` |
| `player_photo_get(uuid)` | `public, pg_temp` |
| `player_photo_remove(uuid)` | `public, pg_temp` |
| `player_photo_set(uuid,text)` | `public, pg_temp` |
| `player_set_pay_mode(uuid,text,date)` | `public, pg_temp` |
| `player_set_status(uuid,text,date,date,text)` | `public, pg_temp` |
| `player_training_history(uuid,date,date)` | `public, pg_temp` |
| `player_visit_month(uuid,date)` | `public, pg_temp` |
| `points_consistency(boolean)` | `public` |
| `points_group_benchmark(uuid,date)` | `public` |
| `points_manual_award(uuid,integer,text,uuid)` | `public` |
| `points_manual_cancel(uuid,text)` | `public` |
| `points_manual_status(uuid)` | `public` |
| `points_rules_list()` | `public` |
| `points_rules_save(date,jsonb,text)` | `public` |
| `points_series_info(uuid)` | `public` |
| `redeem_child_code(text)` | `public` |
| `reject_data_request(uuid,text)` | `public` |
| `remove_match_player(uuid,uuid)` | `public, pg_temp` |
| `request_data_deletion()` | `public` |
| `revoke_parent_consent(uuid,text)` | `public, pg_temp` |
| `save_match(uuid,uuid,date,text,integer,integer,jsonb)` | `public, pg_temp` |
| `save_match_team(text,date,text,integer,integer,jsonb)` | `public, pg_temp` |
| `schedule_day_change_clear(uuid,date,uuid,boolean)` | `public, pg_temp` |
| `schedule_day_change_preview(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text)` | `public, pg_temp` |
| `schedule_day_change_set(uuid,date,uuid,time without time zone,time without time zone,text,boolean,text,boolean)` | `public, pg_temp` |
| `schedule_day_changes_list(uuid,date,date)` | `public, pg_temp` |
| `search_players_for_link(text)` | `public` |
| `session_guest_add(uuid,uuid)` | `public, pg_temp` |
| `session_guest_discount(uuid,uuid,numeric,text)` | `public` |
| `session_guest_remove(uuid,uuid)` | `public` |
| `session_guest_set_paid(uuid,uuid,boolean,text,numeric,date)` | `public` |
| `set_match_team_group(uuid,uuid,boolean)` | `public` |
| `set_match_technical(uuid,boolean)` | `public, pg_temp` |
| `set_my_role(text)` | `public` |
| `set_notifications(boolean)` | `public` |
| `set_points_start(date)` | `public` |
| `subscription_month_missing(date)` | `public` |
| `tl_set_held(uuid,boolean)` | `public` |
| `tournament_label(uuid)` | `public` |
| `trainer_attendance(date,date)` | `public` |
| `trainer_stats(date,date)` | `public` |
| `unlink_child(uuid)` | `public` |
| `waitlist_board()` | `public` |
| `waitlist_claim(text,uuid,uuid)` | `public` |
| `waitlist_join(text,uuid,uuid)` | `public` |
| `waitlist_leave(text,uuid,uuid)` | `public` |
| `waitlist_session(uuid)` | `public` |
