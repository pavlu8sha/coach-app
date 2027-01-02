-- pgTAP: функции security definer — путь поиска закреплён, служебные функции закрыты, набор вызываемых
-- функций известен. Новая функция в схеме public без явного решения роняет этот тест (добавьте её в список
-- ниже, если она должна вызываться из приложения, или отзовите права).
begin;
create extension if not exists pgtap;
select plan(8);

select is(
  (select coalesce(string_agg(p.proname, ', ' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  '', 'у каждой security definer функции задан search_path');

select is(
  (select coalesce(string_agg(p.proname, ', ' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('group_rating', 'is_admin', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of',
      -- 0160: публичные данные сбора без входа (без участников и персональных данных)
      'camp_public',
      -- 0480 (#1223): форма гостевой заявки (тарифы, только когда владелец открыл прием) и отправка черновика без чтения данных
      'camp_guest_form', 'camp_guest_submit',
      -- 0273: публичная карточка игрока по случайному токену (только включённые родителем поля, без фото и фамилии)
      'public_player_card',
      -- 0394: только код цвета клуба по действующей ссылке на карточку
      'public_card_color',
      -- 0389: фото ребенка по действующей ссылке, только если родитель включил его
      'public_card_photo',
      -- 0449: контур игрока к этому фото; только вместе с самим фото по той же ссылке
      'public_card_photo_mask',
      -- 0388: да/нет, показывать ли гостю фото этого клуба (нужна политике club_photos_guest_read)
      'club_photos_guest_ok')),
  '', 'гостю (anon) доступны только проверочные функции без данных');

select is(
  (select coalesce(string_agg(p.proname, ', ' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('apply_match_points', 'claim_notifications', 'camp_broadcast_player_ids', 'enqueue_notification', 'enqueue_to_admins', 'enqueue_to_guardians', 'notify_coach_group', 'notify_payment', 'notify_bonus', 'lead_submit', 'has_consent', 'consent_record', 'consent_on_link_delete', 'consent_versions_lock', 'consent_links_lock', 'ind_book', 'ind_assert_admin', 'ind_price', 'ind_cap', 'ind_session_cap', 'extra_cap', 'eq_assert_admin', 'eq_number_taken', 'eq_price', 'camp_assert_admin', 'camp_participants_log', 'camp_participants_seat_guard', 'camp_assert_seat', 'camp_terms_for', 'camp_participant_mine', 'camp_notify_enabled', 'camp_signup_notify_enabled', 'camp_enqueue_signup_admins', 'camp_enqueue_admins', 'camp_notify_event', 'camp_notify_application', 'camps_capacity_guard', 'tl_assert_admin', 'finish_notification', 'notify_link_request', 'notify_data_request', 'rate_limit_hit', 'rule_for', 'tariff_for', 'rsvp_assert_staff', 'rsvp_lock_match', 'rsvp_log', 'rsvp_claim_reminder', 'rsvp_notify_parent', 'rsvp_notify_match', 'rsvp_matches_notify', 'rsvp_invitation_notify', 'rsvp_auto_reminders', 'rsvp_answer_by_telegram', 'rsvp_notify_players', 'rsvp_invitations_stage', 'rsvp_notice_flush', 'rsvp_matches_details_notify', 'extra_log', 'extra_session_cap', 'notify_pref_default', 'notify_direction_enabled', 'enqueue_direction_notification', 'booking_cancellation_assert', 'extra_eligible', 'extra_recipients', 'booking_notify_enabled', 'booking_when', 'booking_session_label', 'booking_notice_once', 'booking_family_notice', 'waitlist_state', 'waitlist_notify', 'waitlist_trg_freed', 'waitlist_trg_booked', 'waitlist_trg_ind_session', 'waitlist_trg_extra_session', 'first_wave_has_booking', 'waitlist_claim_by_telegram')
      and has_function_privilege('authenticated', p.oid, 'execute')),
  '', 'служебные функции недоступны из приложения');

-- Общее правило и тест на перегрузку используют один запрос, а не две версии списка.
create temporary view unexpected_authenticated_definers as
select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')
      -- Для этих функций допускаются только точные сигнатуры, не любые перегрузки.
      and not exists (select 1 from (values
        ('public.parents_roster_snapshot()'),
        -- 0324 (#905): exact diary API signatures; guest admission wrapper stays dormant in stage A.
        ('public.camp_diary_list()'), ('public.camp_diary_read(uuid)'), ('public.camp_diary_write(uuid,integer,uuid,text,jsonb)'),
        ('public.camp_diary_family(uuid)'), ('public.camp_diary_consent(uuid,boolean)'), ('public.camp_diary_pending(uuid)'),
        ('public.coach_workspace(boolean)'),
        ('public.coach_today(text)'),
        ('public.coach_today_schedule(text)'),
        ('public.coach_history(date)'),
        ('public.coach_today_club(uuid,text)'),
        -- 0448: неделя тренера, только чтение расписания своего клуба (без пользователя отказ 42501).
        ('public.coach_week(uuid,boolean)'),
        ('public.coach_squad(uuid,uuid)'),
        -- 0459: только свои суммы и только после разрешения владельца; list и set только владельцу клуба.
        ('public.coach_earnings(date)'), ('public.owner_coach_earnings_list()'), ('public.owner_coach_earnings_set(uuid,integer,boolean)'),
        -- 0458: каждая проверяет player_notes_club (действующий тренер группы игрока), иначе 42501.
        ('public.player_notes_list(uuid,uuid)'), ('public.player_note_add(uuid,uuid,uuid,text)'), ('public.player_note_delete(uuid,uuid,uuid)'),
        -- 0385: только цвет клуба вошедшего, без остальных настроек.
        ('public.club_brand_color()'),
        -- 0394: код цвета клуба по действующему токену публичной карточки.
        ('public.public_card_color(text)'),
        -- 0389: фото по действующему токену публичной карточки, только с согласия родителя в настройке ссылки.
        ('public.public_card_photo(text)'),
        -- 0449: контур игрока на фото; get проверяет права через player_photo_get, set только для родителя, гостю только вместе с фото.
        ('public.player_photo_mask_get(uuid)'), ('public.player_photo_mask_set(uuid,text,text)'), ('public.public_card_photo_mask(text)'),
        ('public.trainer_list(boolean)'), ('public.trainer_save(uuid,integer,text,uuid[])'),
        ('public.trainer_set_status(uuid,integer,text)'), ('public.trainer_account(text)'),
        ('public.trainer_link_user(uuid,integer,uuid)'),
        ('public.trainer_names()'), ('public.trainer_options()'), ('public.trainer_set_log_name(uuid,integer,text)'),
        -- 0351: только проверенная staff-проекция причин и платежей из одного снимка.
        ('public.service_waive_state(text,uuid[],boolean,boolean)'),
        -- 0453: подтвержденный статус только уже доступных семье начислений.
        ('public.parent_debt_status()'),
        -- 0433: тот же административный снимок плюс признак доступа ребёнка.
        ('public.player_access_coverage()'),
        ('public.guardian_coverage()'),
        -- 0471 (#699): ручной контакт родителя; только администратор клуба игрока, без аккаунта и чужому клубу отказ 42501.
        ('public.player_manual_telegram_contact(uuid,text,text,boolean,text)')) t(signature) where to_regprocedure(t.signature) = p.oid)
      and p.proname not in (
        'award_bonus', 'booking_info_pending', 'booking_info_seen', 'first_wave_add', 'first_wave_friday', 'first_wave_list', 'first_wave_remove', 'booking_conflicts', 'waitlist_board', 'waitlist_claim', 'waitlist_join', 'waitlist_leave', 'waitlist_session', 'can_see_team', 'champ_guest_ids', 'cancel_link', 'child_linked', 'create_child_code', 'debtors', 'decide_link', 'delete_match',
        'erase_parent', 'export_my_data', 'group_parents', 'group_rating', 'is_admin', 'is_coach_of_group', 'is_coach_of_player',
        'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_self_player', 'mark_attendance', 'open_session',
        'parent_calendar', 'parent_calendar_additions', 'child_calendar', 'parent_first_attendance', 'parent_debts', 'recalc_match_points', 'redeem_child_code', 'reject_data_request', 'request_data_deletion', 'request_link',
        'retry_link', 'revoke_bonus', 'revoke_consent', 'save_match', 'search_players_for_link', 'set_my_role', 'set_notifications', 'notify_prefs_get', 'notify_pref_set', 'extra_target_group', 'extra_target_player', 'extra_ineligible', 'booking_cancel_keep', 'booking_cancel_refund', 'booking_cancel_transfer', 'booking_transfer_targets',
        'unlink_child',
        -- функции администратора из следующих миграций (0032–0039): внутри каждой проверяется is_admin()
        'create_subscription_month', 'subscription_month_missing', 'ind_create_session', 'ind_add_player', 'ind_set_paid', 'ind_remove_player', 'ind_edit_session', 'ind_delete_session',
        'ind_set_regular', 'ind_autocreate_now', 'ind_slot_member_set', 'ind_regulars_overflow', 'ind_set_capacity', 'ind_set_attended', 'training_attendance_snapshot', 'training_attendance_save_batch', 'extra_create_session', 'extra_edit_session', 'extra_delete_session', 'extra_add_player', 'extra_remove_player',
        'extra_set_paid', 'extra_set_attended', 'extra_set_capacity', 'extra_cancel_session', 'eq_create_order', 'eq_edit_order', 'eq_add_payment', 'eq_set_issued', 'eq_delete_order', 'eq_catalog_save', 'eq_set_order_status', 'eq_edit_line', 'eq_add_line', 'eq_delete_line', 'eq_set_order_date', 'eq_bundle_preview', 'eq_bundle_recalc', 'eq_forfeit_reset', 'eq_restore_preview', 'equipment_requirement', 'payment_info_save', 'camp_register_guest', 'camp_update_guest',
        'camp_save', 'camp_tariff_save', 'camp_tariff_reprice_preview', 'camp_register', 'camp_update_participant', 'camp_pay', 'camp_cancel_payment', 'tl_add', 'tl_confirm',
        'tl_set_held', 'tl_replace_coach', 'tl_edit_session', 'lead_set_status', 'ind_roster_list', 'extra_roster_list',
        -- 0058: родителю долги и оплаты по всем видам
        'parent_dues', 'parent_dues_with_payment_status',
        -- 0070: время дополнительной тренировки; функция администратора, внутри проверяется is_admin()
        'extra_set_time',
        -- 0040: старт подсчёта баллов
        'points_start', 'set_points_start', 'club_setting_write', 'club_setting_history',
        -- 0117: версии правил баллов; обе функции администратора проверяют is_admin() внутри
        'points_rules_list', 'points_rules_save',
        -- 0122: технический результат матча; админ или тренер, проверка внутри
        'set_match_technical',
        -- 0123: ручные баллы тренера; тренер игрока или администратор, проверка внутри
        'points_manual_status', 'points_manual_award', 'points_manual_cancel',
        -- 0124: состояние серии; доступ проверяется внутри (админ, тренер игрока, родитель, сам игрок)
        'points_series_info',
        -- 0126: анонимные ориентиры группы; доступ проверяется внутри
        'points_group_benchmark',
        -- 0127: сверка журнала баллов; только администратор, проверка внутри
        'points_consistency',
        -- 0120: занятие вне расписания (обычная и внеплановая); админ или тренер, проверка внутри
        'open_session_special',
        -- 0422 (#1020): перенесённое и внеплановое занятие, кандидаты исходного дня; админ или тренер клуба группы, проверка внутри
        'session_special_open', 'session_move_candidates',
        -- 0422 доработка: перенос заранее, удаление и перепривязка; админ или тренер клуба группы, проверка внутри
        'session_move_plan', 'session_special_delete', 'session_move_relink',
        -- 0041: название и тип турнира (без взносов); вызывается из match_tournaments() с правами пользователя
        'tournament_label',
        -- 0042: тренеры видят все группы; журнал тренировок без часов
        'is_any_coach', 'trainer_attendance',
        -- 0043: штат матча и статистика тренеров (запись только админ, чтение админ и тренеры)
        'match_staff_set', 'match_staff_list', 'trainer_stats',
        -- 0044: заявка на пробную из приложения (лимит 3 в сутки, вызывает lead_submit)
        'lead_submit_app', 'lead_submit_trial', 'my_trials', 'trial_move',
        -- 0045: запись родителей на индивидуальные, вратарские и дополнительные
        'booking_is_parent', 'booking_board', 'booking_signup', 'booking_cancel',
        'club_photo_set', 'club_photo_clear',
        -- 0051: события (чемпионат, фестиваль, кубок): тренеры и админ, без сумм
        'event_list', 'event_create', 'event_roster', 'event_roster_add', 'event_roster_remove', 'event_set_status', 'player_set_status', 'player_paused_month', 'event_add_game',
        -- 0053: взносы за события (только админ; проверка внутри)
        'event_set_fee', 'event_fees', 'event_payments', 'event_pay', 'event_pay_req', 'event_discount', 'event_cancel_payment',
        -- 0054: взносы за матч (только админ; проверка внутри)
        'match_pay_req', 'match_fees_list', 'match_payments_list', 'match_fee_add', 'match_set_fee', 'match_fee_save', 'match_fee_remove', 'match_fee_set_started', 'match_pay', 'match_discount', 'match_cancel_payment',
        -- 0063: турниры ребёнка для родителя, включая турниры без матчей
        'my_tournaments',
        -- 0078: кассовый отчёт по сотрудникам и способам (только админ; проверка внутри)
        'cash_report', 'payment_intake_branches', 'payment_add_at_branch', 'payment_intake_receipt',
        -- 0085: локальный админ по локации (вызываются из политик RLS, данные — только по своему id)
        'is_location_admin', 'has_location_admin', 'group_location', 'player_location', 'camp_location', 'extra_place', 'my_locations',
        -- 0086: список оплат дня в кассе (область видимости как у отчёта)
        'cash_day_service',
        -- 0154: поиск игрока в кассе (админ — всех, локальный админ — только свои локации; проверка внутри)
        'cash_find_players',
        -- 0438: настройку записи меняет администратор своего клуба, список и запись — родитель с действующим доступом к ребёнку (parent_access_ok внутри)
        'club_event_signup_set', 'parent_events', 'parent_event_join', 'parent_event_leave',
        -- 0106: товарищеский матч команды без группы (только админ; проверка внутри)
        'save_match_team',
        -- 0109: причина и автор скидки на взносы (только админ; проверка внутри)
        'fee_discounts',
        -- 0111: статьи клуба (сохранение: админ и тренеры, автор и права проверяются внутри; is_any_guardian отличает родителя от гостя в RLS)
        'club_article_save', 'is_any_guardian',
        -- 0134: подтверждение участия в матчах (RSVP). Проверки доступа для политик RLS и операции тренера/родителя; доступ проверяется внутри каждой
        'is_coach_of_club', 'is_match_staff', 'rsvp_match_visible', 'rsvp_is_invited_guardian',
        'match_rsvp_create_draft', 'match_rsvp_update', 'match_rsvp_seed', 'match_rsvp_invite', 'match_rsvp_remove', 'match_rsvp_publish',
        'match_rsvp_delete_draft', 'match_rsvp_cancel', 'match_rsvp_reschedule', 'match_rsvp_coach_set', 'match_rsvp_remind_unanswered',
        'match_rsvp_summary', 'match_rsvp_roster', 'match_rsvp_answer', 'match_rsvp_answer_many', 'match_rsvp_my_matches',
        -- 0159 (#238): предикат обязательного согласия и текущая версия согласия; данных других людей не раскрывают
        'my_data_consent_ok', 'consent_current_version',
        -- 0162 (#238, PR 2a): принятие и отзыв согласий родителем; доступ проверяется внутри (только свои дети)
        'accept_consent', 'revoke_parent_consent',
        -- 0273 (К3): публичная ссылка на карточку: управляет родитель (проверка внутри), выдача по токену; pcl_parent_ok только для самих функций
        'player_card_link_get', 'player_card_link_create', 'player_card_link_set', 'player_card_link_revoke', 'player_card_link_regen', 'player_card_link_theme', 'public_player_card',
        -- 0136: возврат отметок из снимка после переноса; доступ проверяется внутри
        'match_rsvp_restore_marks',
        -- 0160: самозапись на сборы. camp_parent_register: опекун ребёнка (проверка внутри); остальные: администратор или справочные данные
        'camp_set_public', 'camp_terms_save', 'camp_parent_register', 'camp_seats', 'camp_public', 'camp_visible_to_parent', 'camp_has_my_child',
        -- 0161: гостевые заявки (camp_apply: вошедший пользователь; camp_application_decide: администратор; camp_owns_participant: для политик RLS)
        'camp_apply', 'camp_application_decide', 'camp_owns_participant',
        -- 0166: правка и отмена своей записи (проверка внутри), возврат и замена (администратор, проверка внутри)
        'camp_parent_update', 'camp_parent_cancel', 'camp_refund', 'camp_replace_participant',
        -- 0168: длительность матча из настроек клуба; отдаёт один ключ и только клуба своего ребёнка
        'match_duration_minutes',
        -- 0169: документы сбора (права проверяет функция: админ, подтверждённый участник)
        'camp_documents_list', 'camp_document_admin_list', 'camp_document_begin', 'camp_document_path', 'camp_document_remove',
        -- 0170: рассылки по сбору (только администратор, проверка внутри)
        'camp_broadcast_preview', 'camp_broadcast_send', 'camp_broadcast_list', 'camp_broadcast_recipients',
        -- 0178: разовые посещения тренировок другой группы (админ или тренер, проверка внутри; снятие оплаты только админ)
        'session_guest_add', 'session_guest_remove', 'session_guest_set_paid', 'own_visit_set_paid', 'player_set_pay_mode', 'player_visit_month',
        -- 0185 (#471 PR-1): отмена и восстановление заказа экипировки (только глобальный администратор, проверка внутри)
        'eq_cancel_order', 'eq_restore_order',
        -- 0188 (#471 PR-2a): сторно и возврат оплаты экипировки (только глобальный администратор, проверка внутри)
        'eq_reverse_payment', 'eq_refund',
        -- 0183: личная лента тренировок для профиля (#266); администратор, тренер группы игрока, родитель, сам ребёнок — проверка внутри
        'player_training_history',
        'player_training_history_start', -- 0299: те же проверки доступа к игроку; только первая видимая дата
        -- 0192: тренер или администратор убирает игрока из матча (проверка внутри функции)
        'remove_match_player', 'set_match_team_group', 'match_fees_sync_played',
        -- 0202 (#677): раздел «Мероприятия» (только администратор своего клуба, проверка внутри; club_event_current_club нужна политикам RLS и отдаёт только клуб вызывающего)
        'club_event_create', 'club_event_update', 'club_event_set_status', 'club_event_list', 'club_event_get', 'club_event_history', 'club_event_current_club',
        -- 0204 (#677, этап 2): участники мероприятия (только администратор своего клуба, проверка внутри)
        'club_event_participant_add', 'club_event_group_preview', 'club_event_group_add', 'club_event_participant_cancel', 'club_event_participant_restore',
        'club_event_participant_set_price', 'club_event_participants_list', 'club_event_participant_history',
        -- 0441 (#1339): напоминание о привязке; только администратор своего клуба (is_admin() и club_event_current_club внутри), без пользователя отказ 42501
        'link_reminder_list', 'link_reminder_send',
        -- 0210 (#677, этап 3): приём платежа мероприятия (только администратор своего клуба, проверка внутри); функция триггера authenticated недоступна
        'club_event_pay',
        -- 0286 (#269, реестр долгов): сводка «Все долги», только чтение; только администратор (is_admin() внутри), без пользователя отказ 42501
        'club_dues',
        -- 0463 (#1240): тестирования; сотрудник своей группы и клуба (testing_staff), история: ещё родитель с доступом и сам ребёнок (проверка внутри)
        'testing_groups', 'testing_catalog', 'testing_create_definition', 'testing_open', 'testing_sheet', 'testing_save', 'testing_publish', 'testing_history',
        -- 0287: статистика посещаемости по датам состава группы, только чтение; администратор своего клуба (club_event_current_club, без клуба 42501) или тренер своих групп (coach_groups, roster_access_ok), иначе 42501
        'attendance_stats',
        -- 0461 (#712): журнал уведомлений, только чтение; только администратор своего клуба (is_admin() и club_event_current_club внутри)
        'notification_journal_page', 'notification_journal_detail',
        -- 0288 (#988): напоминания должникам (только администратор своего клуба, проверка внутри; отправка ставит сообщения в очередь бота)
        -- 0455: то же по всем видам долгов
        'debt_notice_preview', 'debt_notice_send', 'debt_notice_log',
        'debt_reminder_preview', 'debt_reminder_send', 'debt_reminder_log', 'debt_reminder_recipients_list',
        -- 0462 (#556): предпросмотр мест на выходных, только чтение; администратор или владелец именно этого клуба (проверка внутри)
        'booking_weekend_preview',
        -- 0211 (#677): скрытие черновика мероприятия (только администратор своего клуба, проверка внутри)
        'club_event_delete_draft',
        -- 0270: отмена, возврат и удаление события (чемпионат, фестиваль, кубок); только администратор (проверка внутри)
        'event_cancel', 'event_restore', 'event_delete',
        -- 0274: серия матчей турнира (проверка прав внутри; публикация серии шлёт одно сообщение)
        'match_rsvp_create_series', 'match_rsvp_publish_series',
        -- #998: scoped admin fee status/assignment and staff-owned atomic draft creation.
        'match_guest_fee_status', 'match_guest_fee_assign', 'match_rsvp_create_guest_draft', 'match_rsvp_create_guest_series',
        -- 0215: серверный список детей родителя (только чтение, предикат parent_access_ok; без пользователя forbidden)
        'my_children',
        -- 0217: свои запросы на привязку с именем ребёнка и дети, ожидающие принятия согласия (только чтение, без пользователя forbidden)
        'my_link_requests',
        'my_pending_consents',
        -- 0218: ники родителей группы для тренера (набор из group_parents, проверка внутри); запись ника только Edge Function tg-auth
        'group_parent_usernames',
        -- 0442 (#1322): способ оплаты у любой проводки; только администратор своего клуба (is_admin() и club_event_current_club внутри), без пользователя отказ 42501
        'payment_method_change',
        -- 0219: перенос начала группы задним числом и пересчёт баллов; только администратор (is_admin() внутри), без пользователя forbidden
        'player_group_since',
        -- 0216: исправление способа оплаты абонемента; только администратор (is_admin() внутри), меняется только method, журнал пишет триггер 0179
        'payment_set_method',
        -- 0221: скидка на доп. посещение и закрытие без оплаты; только глобальный администратор (проверка внутри), запись в fee_discount_log
        'session_guest_discount',
        -- 0351 (#723): закрытие без оплаты доп. тренировки (админ или админ локации) и визита за плату (только админ); проверка прав и клуба внутри
        'extra_waive', 'own_visit_waive',
        -- 0237 (#652): списки допустимых размеров по позициям (чтение любым вошедшим, нужно родителю для выбора; сохранение только глобальный администратор, проверка внутри)
        'eq_kit_sizes', 'eq_sizes_save',
        -- 0478 (#987): приглашения на соревнования; управление только администратору своего клуба (competition_admin внутри), чтение и ответ родителю с parent_access_ok за своего ребенка, без пользователя отказ 42501
        'competition_candidates', 'competition_list', 'competition_get', 'competition_history', 'competition_save', 'competition_invites_set', 'competition_publish',
        'competition_cancel', 'competition_delete_draft', 'my_competition_invitations', 'competition_answer',
        -- 0480 (#1223): гостевая веб-заявка; форма и отправка публичные, прием меняет только владелец клуба сбора (owner_me внутри), статус только своих заявок
        'camp_guest_form', 'camp_guest_submit', 'camp_guest_intake_get', 'camp_guest_intake_set', 'camp_my_applications',
        -- 0472 (#1329): фото товара по ID; чтение администратору клуба и родителю с parent_access_ok, запись только администратору клуба товара (eq_product_photo_club внутри), без пользователя отказ 42501
        'eq_product_list', 'eq_product_photos_get', 'eq_product_photo_set', 'eq_product_photo_remove',
        -- 0479 (#1228): возврат за мероприятие; только администратор клуба мероприятия (club_event_assert_admin внутри), наличные только у того, за кем числятся
        'club_event_refund_sources', 'club_event_record_refund',
        -- 0484 (#1228): закрытие ключа возврата; только администратор клуба мероприятия
        'club_event_refund_finalize',
        -- 0481 (#793): история заявки; только администратор клуба заявки (проверка внутри), только чтение
        'trial_history',
        -- 0240 (#269 PR-A): «я владелец?» для будущего финансового кабинета; отдаёт только собственные клубы вошедшего, пользователя и клуб указать нельзя
        'owner_me',
        -- 0242 (#269 PR-B): сводка и список подтверждённых поступлений; только активный Owner (проверка по реестру внутри), только чтение
        'owner_income_summary', 'owner_income_list',
        -- 0243 (#269 PR-D): разрезы поступлений (филиалы, группы, способ оплаты, недели, сравнение); только активный Owner, только чтение
        'owner_income_breakdown',
        -- 0250 (#269, шаг 1): журнал расходов клуба; только активный Owner (проверка по реестру внутри), клуб из реестра, пользователь и клуб в аргументах не передаются
        'owner_expense_categories', 'owner_expense_category_save', 'owner_expense_category_archive', 'owner_expense_add', 'owner_expense_update', 'owner_expense_void', 'owner_expense_list', 'owner_expense_summary', 'owner_expense_templates', 'owner_expense_template_save', 'owner_expense_template_archive', 'owner_expense_template_delete', 'owner_expense_add_from_template',
        -- 0257 (#269, шаг 2, этап 2а): учёт зарплат; только активный Owner (проверка по реестру внутри), клуб из реестра, прямой доступ к таблицам закрыт.
        'owner_salary_staff', 'owner_salary_accrual_add', 'owner_salary_accrual_void', 'owner_salary_payment_add', 'owner_salary_payment_void', 'owner_salary_summary', 'owner_salary_detail',
        -- 0443 (#989): ссылка на чат сбора; читает записанный участник (camp_documents_can_read и camp_assert_club внутри), меняет администратор своего клуба
        'camp_chat_get', 'camp_chat_set',
        -- 0258 (#269, шаг 2, этап 2б-1): ставки оплаты; только активный Owner (проверка по реестру внутри), клуб из реестра, прямой доступ к таблице закрыт.
        'owner_pay_rate_add', 'owner_pay_rate_void', 'owner_pay_rates',
        -- 0290: RPC доступны authenticated для входа; внутренний expense_club() ограничивает их активным Owner.
        'owner_pay_rate_event_set', 'owner_pay_rate_event_void', 'owner_salary_calc_events',
        -- 0259 (#269, шаг 2, этап 2б-2): расчёт начислений из журнала; только активный Owner (проверка по реестру внутри), клуб из реестра.
        'owner_salary_calc_preview', 'owner_salary_calc_apply', 'owner_income_subscriptions', 'owner_income_services', 'owner_income_month_summary', 'parent_payment_history', 'notifications_failed_recent',
        -- 0265 (#269, шаг 2, этап 2в): закрытие зарплатного периода; только активный Owner (проверка по реестру внутри), клуб из реестра, прямой доступ к таблице снимков закрыт
        'owner_salary_close_preview', 'owner_salary_close', 'owner_salary_closes', 'owner_salary_close_detail',
        -- 0267 (#269, шаг 3): отчёт владельца; только активный Owner (проверка по реестру внутри), клуб из реестра
        'owner_report_summary', 'owner_report_set_complete',
        -- 0269 (#269, шаг 4а): бюджет мероприятий и сборов; только активный Owner, клуб из реестра
        'owner_direction_report', 'owner_other_income_add', 'owner_other_income_void', 'owner_other_income_list', 'cash_handover_assign', 'cash_handover_cancel', 'cash_refund_issue', 'cash_refund_void', 'cash_refund_registry', 'cash_settlement_repay', 'cash_settlement_void', 'cash_settlement_overview', 'cash_handover_create', 'cash_handover_decide', 'cash_handover_list', 'cash_handover_my_balance', 'cash_handover_owner_overview', 'cash_handover_role', 'owner_event_budget', 'owner_budget_line_save', 'owner_budget_line_archive', 'owner_expense_link', 'owner_expense_unlink', 'owner_event_expense_add', 'owner_budget_expense_candidates',
        -- 0238 (#652): заказ экипировки родителем; проверка «родитель этого ребёнка» (parent_access_ok) и выключатель внутри, без пользователя forbidden
        'eq_parent_create_order', 'eq_parent_create_batch',
        -- 0245 (#652): правка и отмена заказа родителем; доступ (parent_access_ok), выключатель, статус и оплата внутри, без пользователя forbidden
        'eq_parent_edit_order', 'eq_parent_cancel_order', 'eq_parent_orders',
        -- 0241: «К пошиву»; только администратор (is_admin() внутри), без пользователя отказ 42501
        'eq_sewing_summary', 'eq_sewing_mark', 'eq_sewing_unmark',
        -- 0253 (#895): кандидаты в список «Отметок» по истории групп; только администратор и тренер (is_admin() or is_any_coach() внутри), без пользователя отказ 42501
        'group_roster_on_date',
        -- 0444 (#1356): абонементы месяца по группам; только действующий владелец своего клуба (income_guard внутри), только чтение
        'owner_income_subscription_groups',
        -- 0271 (#654, К2): приватное фото игрока; родитель с действующим доступом (is_guardian_of и parent_access_ok) или ребёнок (is_self_player) внутри, без пользователя отказ 42501
        'player_photo_get', 'player_photo_set', 'player_photo_remove',
        -- 0333: рейтинг игрока за турнир; только чтение, доступ внутри (администратор, тренер игрока, сам ребенок, родитель с parent_access_ok), без пользователя отказ 42501
        'player_tournament_ratings',
        -- 0280: время и отмена тренировки группы на один день; администратор и тренер клуба группы (sdc_check_access, roster_access_ok внутри), родителю отказ 42501; прямая запись в таблицу закрыта
        'schedule_day_change_preview', 'schedule_day_change_set', 'schedule_day_change_clear', 'schedule_day_changes_list',
        -- 0396: каникулы, отмена тренировок нескольких групп за период; только администратор клуба (is_admin(), roster_access_ok внутри), без пользователя отказ 42501
        'schedule_holiday_preview', 'schedule_holiday_set', 'schedule_holiday_clear',
        -- 0439: цена абонемента на период; только администратор клуба групп (is_admin(), my_club() внутри), без пользователя отказ 42501
        'price_period_preview', 'price_period_set', 'price_period_cancel',
        -- 0440: каникулы индивидуальных и вратарских; только администратор своего клуба (is_admin(), my_club() внутри), без пользователя отказ 42501
        'ind_holiday_preview', 'ind_holiday_set', 'ind_holiday_clear',
        -- 0340 (#707): будущие записи игрока для формы ухода; только администратор (is_admin() внутри), без пользователя отказ 42501
        'player_exit_preview',
        -- 0359 (#1236): паспорт клуба; чтение только своего клуба (club_event_current_club), запись только администратор своего клуба (is_admin(), expected_club), anon закрыт
        'club_profile', 'club_profile_save',
        -- 0363 (#1236 этап 3а): клуб пользователя и клуб родительской строки для политик club_isolation (политика вызывает их от имени authenticated); только чтение одного uuid, anon закрыт
        'my_club', 'is_admin_of', 'club_of_player', 'club_of_group', 'club_of_camp', 'club_of_event', 'club_of_extra_session',
        'club_of_ind_session', 'club_of_ind_template', 'club_of_match', 'club_of_order', 'club_of_tournament', 'club_of_points_ledger', 'club_of_user', 'club_of_audit',
        -- 0367 (#1236 этап 3б): проверка «матч своего клуба» внутри функций матчей; только отказ 42501, данных не возвращает
        'match_assert_club',
        -- 0368 (#1236 этап 3в): проверка «сбор своего клуба» внутри функций сборов; только отказ 42501, данных не возвращает
        'camp_assert_club',
        -- 0376 (#1236 этап 3г): общая проверка «строка своего клуба» (экипировка и следующие пакеты); только отказ 42501
        'assert_my_club',
        -- 0390: «Не придем»; предупреждает родитель с parent_access_ok, список дня видят администратор и тренер клуба (roster_access_ok внутри), без пользователя отказ 42501
        'training_absence_set', 'training_absence_days', 'group_absences_on_date',
        -- 0391: «Давно не были»; только администратор своего клуба (is_admin() и club_event_current_club внутри), только чтение
        'missed_trainings_list',
        -- 0397: итоги за 3 месяца; итоги только родителю (is_guardian_of внутри), слово пишут тренер этой группы и администратор клуба (month_note_access внутри)
        'child_quarter_summary', 'quarter_notes_list', 'quarter_note_set',
        -- 0421: группы ведёт администратор своего клуба (is_admin() и my_club внутри), права выдаёт только активный Owner (is_owner внутри)
        'group_admin_list', 'group_save', 'group_delete', 'club_access_list', 'club_access_set', 'club_access_cash',
        -- 0423: валюту клуба читает любой вошедший (только код своего клуба), меняет администратор своего клуба (is_admin() и my_club внутри)
        'club_currency', 'club_currency_set',
        -- 0429: пояс клуба меняет администратор своего клуба (is_admin() и my_club внутри); club_tz отдает только пояс клуба вошедшего
        'club_tz', 'club_time_zone_set',
        -- 0486: месяц начала долгов: администратор своего клуба, чтение для экранов
        'club_debt_start', 'club_debt_start_preview', 'club_debt_start_set',
        -- 0489 (#1308): филиал дохода по оплате: администратор своего клуба или локальный администратор филиала ребенка
        'payment_income_branch',
        -- 0446, 0450: ссылки на создание клуба и список клубов только у владельца приложения (owner_private.is_app_owner внутри, отказ 42501); app_owner_me отвечает только про вошедшего
        'club_invite_create', 'club_invite_list', 'club_invite_revoke', 'app_owner_me', 'app_clubs',
        -- 0426: загрузка игроков из таблицы, её отмена и список; только администратор своего клуба (is_admin() и my_club внутри)
        'players_import', 'players_import_undo', 'players_import_list',
        -- 0447: выгрузка данных клуба; только владелец своего клуба (is_owner и my_club внутри)
        'club_export_begin', 'club_export_section',
        -- 0398 (#265): домашние видеозадания. Библиотека, назначение и проверка: администратор или тренер (homework_staff_club, homework_can_review внутри), включение раздела: только is_admin()
        -- 0413: группы пробного запуска выбирает администратор своего клуба (is_admin() и homework_staff_club внутри)
        'homework_show',
        'homework_set_enabled', 'homework_library', 'homework_task_save', 'homework_task_status', 'homework_assign', 'homework_unassign', 'homework_queue', 'homework_review', 'homework_review_cancel',
        -- 0398: семья видит и отправляет только за своего игрока (homework_is_family), согласие дает только родитель (is_guardian_of), путь к видео после homework_can_review или homework_is_family; чужим и без пользователя отказ 42501
        'homework_state', 'homework_player', 'homework_consent_set', 'homework_submit_begin', 'homework_upload_path', 'homework_withdraw', 'homework_video_path',
        -- 0430 (#265): дистанционная подписка. Управление, оплата и тренер: только администратор своего клуба (remote_admin_club внутри); список учеников: сотрудник (homework_staff_club)
        'remote_admin', 'remote_settings_save', 'remote_set_coach', 'remote_confirm_payment', 'remote_void_payment', 'remote_students',
        -- 0430: семья видит только своих учеников; заявку подает взрослый (аккаунту ребенка 42501), закрывает ее автор или администратор клуба
        'remote_state', 'remote_apply', 'remote_leave');

select is(
  (select coalesce(string_agg(proname, ', ' order by proname), '') from pg_temp.unexpected_authenticated_definers),
  '', 'список функций, доступных вошедшим пользователям, не расширился без решения');

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and p.prokind = 'f' and p.provolatile = 'v' and p.proname like 'is\_%'),
  0, 'проверочные функции is_* объявлены stable');

-- Новый стандарт для SECURITY DEFINER (ревью #926): фиксированный пустой search_path и полностью квалифицированные объекты.
-- Функции с этим стандартом перечислены здесь; каждую новую SECURITY DEFINER функцию добавляйте в список сразу при создании.
select is(
  (select coalesce(string_agg(p.proname, ', ' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('eq_notify_parent_enabled', 'eq_notify_parent_send', 'eq_notify_parent_status', 'eq_notify_parent_event', 'eq_notify_parent_created', 'group_roster_on_date', 'roster_access_ok', 'mark_attendance', 'eq_kit_sizes', 'eq_sizes_save', 'eq_size_assert', 'eq_player_location', 'eq_parent_create_order', 'eq_parent_create_batch', 'eq_parent_make_order', 'eq_parent_batch_key', 'eq_parent_edit_order', 'eq_parent_cancel_order', 'eq_parent_lock_order', 'eq_parent_lines_snapshot', 'eq_edit_order', 'eq_edit_line', 'eq_add_line', 'eq_delete_line', 'eq_edit_snapshot', 'eq_admin_edit_log', 'eq_parent_orders', 'owner_income_summary', 'owner_income_list', 'owner_income_breakdown', 'camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible', 'owner_expense_categories', 'owner_expense_category_save', 'owner_expense_category_archive', 'owner_expense_add', 'owner_expense_update', 'owner_expense_void', 'owner_expense_list', 'owner_expense_summary', 'owner_expense_templates', 'owner_expense_template_save', 'owner_expense_template_archive', 'owner_expense_template_delete', 'owner_expense_add_from_template', 'owner_salary_staff', 'owner_salary_accrual_add', 'owner_salary_accrual_void', 'owner_salary_payment_add', 'owner_salary_payment_void', 'owner_salary_summary', 'owner_salary_detail', 'owner_pay_rate_add', 'owner_pay_rate_void', 'owner_pay_rates', 'owner_salary_calc_preview', 'owner_salary_calc_apply', 'owner_salary_close_preview', 'owner_salary_close', 'owner_salary_closes', 'owner_salary_close_detail', 'owner_report_summary', 'owner_report_set_complete',
        -- 0269 (#269, шаг 4а): бюджет мероприятий и сборов; только активный Owner, клуб из реестра
        'owner_direction_report', 'owner_other_income_add', 'owner_other_income_void', 'owner_other_income_list', 'cash_handover_assign', 'cash_handover_cancel', 'cash_refund_issue', 'cash_refund_void', 'cash_refund_registry', 'cash_settlement_repay', 'cash_settlement_void', 'cash_settlement_overview', 'cash_handover_create', 'cash_handover_decide', 'cash_handover_list', 'cash_handover_my_balance', 'cash_handover_owner_overview', 'cash_handover_role', 'owner_event_budget', 'owner_budget_line_save', 'owner_budget_line_archive', 'owner_expense_link', 'owner_expense_unlink', 'owner_event_expense_add', 'owner_budget_expense_candidates', 'owner_income_subscriptions', 'owner_income_services', 'owner_income_month_summary', 'parent_payment_history', 'notifications_failed_recent',
        -- 0287: статистика посещаемости по датам состава группы
        'attendance_stats',
        -- 0289: число мест на индивидуальном или вратарском занятии
        'ind_session_cap', 'ind_set_capacity',
        -- 0471 (#699): ручной контакт родителя и его служебные функции
        'player_manual_telegram_contact', 'player_manual_telegram_advance', 'player_manual_telegram_guardian_added', 'player_manual_telegram_source_changed', 'player_manual_telegram_policy_changed',
        -- 0334 (#951): RLS-помощники на пустом search_path
        'has_location_admin', 'my_locations', 'my_children', 'my_tournaments', 'parents_roster_snapshot', 'coach_squad',
        -- 0347 (#1234): долг мероприятия без отмененных записей
        'club_event_get', 'club_event_participants_list', 'club_event_pay', 'service_payments_event_guard',
        -- 0485 (#1643): цвет клуба из кабинета владельца приложения
        'club_color_revision', 'app_club_colors', 'app_club_color_set',
        -- 0479 (#1228): возврат за мероприятие
        'club_event_refund_sources', 'club_event_record_refund', 'club_event_refund_state', 'service_payments_event_refund_guard', 'club_event_refund_finalize', 'club_event_refund_key', 'club_event_participant_set_price',
        -- 0482 (#951): проверки доступа и публичная карточка
        'camp_assert_admin', 'camp_documents_can_read', 'camp_is_confirmed', 'camp_participant_mine', 'club_event_assert_admin', 'consent_current_version', 'consent_new_model_for', 'eq_assert_admin', 'event_assert_admin', 'event_assert_staff', 'has_consent', 'ind_assert_admin', 'match_assert_fees', 'parent_access_ok', 'parental_consent_link_check', 'pcl_parent_ok', 'player_team_of', 'public_player_card', 'rsvp_assert_staff', 'sdc_check_access', 'tl_assert_admin',
        -- 0492 (#951): функции триггеров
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
        'tournament_fee_delete_guard', 'waitlist_trg_booked', 'waitlist_trg_extra_session', 'waitlist_trg_freed', 'waitlist_trg_ind_session',
        -- 0483 (#951): внутренние функции на языке SQL; eq_bundle_run сюда не входит: ее вариант с шестью аргументами еще не переведен
        'booking_notify_enabled', 'booking_tg_kind', 'camp_broadcast_participant_ids', 'camp_broadcast_player_ids', 'camp_broadcast_targets', 'camp_broadcast_unreachable', 'camp_broadcast_unreachable_participants', 'camp_document_is_current', 'camp_notify_enabled', 'camp_tariff_reprice_counts', 'champ_guest_eligible', 'champ_guest_scope', 'club_event_isolation_ok', 'club_event_log_add', 'club_event_snapshot', 'debt_reminder_plan', 'eq_bundle_setting', 'eq_number_taken', 'eq_price', 'event_fee_recalc', 'event_player_covered', 'extra_eligible', 'extra_log', 'extra_recipients', 'extra_session_cap', 'first_wave_has_booking', 'ind_price', 'match_fee_recalc', 'mp_paid', 'notify_direction_enabled', 'notify_pref_default', 'player_added_day', 'player_added_month', 'player_paused_month', 'points_group_at', 'points_rules_for', 'rsvp_fee_allowed', 'rsvp_log', 'rule_for', 'sdc_notify_enabled', 'sdc_recipients', 'service_payment_original', 'tariff_for', 'tp_paid')
      and not (p.prosecdef and p.proconfig = array['search_path=""'])),
  '', 'функции нового стандарта (0237, 0238, 0242, 0243, 0245, 0247, 0249, 0250, 0253, 0254, 0256, 0257, 0258, 0259, 0260, 0264, 0265, 0266, 0267, 0269, 0272, 0275, 0277, 0284, 0287, 0289, 0312, 0334, 0336) объявлены SECURITY DEFINER с search_path = пусто');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('eq_notify_parent_enabled', 'eq_notify_parent_send', 'eq_notify_parent_status', 'eq_notify_parent_event', 'eq_notify_parent_created', 'group_roster_on_date', 'roster_access_ok', 'mark_attendance', 'eq_kit_sizes', 'eq_sizes_save', 'eq_size_assert', 'eq_player_location', 'eq_parent_create_order', 'eq_parent_create_batch', 'eq_parent_make_order', 'eq_parent_batch_key', 'eq_parent_edit_order', 'eq_parent_cancel_order', 'eq_parent_lock_order', 'eq_parent_lines_snapshot', 'eq_edit_order', 'eq_edit_line', 'eq_add_line', 'eq_delete_line', 'eq_edit_snapshot', 'eq_admin_edit_log', 'eq_parent_orders', 'owner_income_summary', 'owner_income_list', 'owner_income_breakdown', 'camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible', 'owner_expense_categories', 'owner_expense_category_save', 'owner_expense_category_archive', 'owner_expense_add', 'owner_expense_update', 'owner_expense_void', 'owner_expense_list', 'owner_expense_summary', 'owner_expense_templates', 'owner_expense_template_save', 'owner_expense_template_archive', 'owner_expense_template_delete', 'owner_expense_add_from_template', 'owner_salary_staff', 'owner_salary_accrual_add', 'owner_salary_accrual_void', 'owner_salary_payment_add', 'owner_salary_payment_void', 'owner_salary_summary', 'owner_salary_detail', 'owner_pay_rate_add', 'owner_pay_rate_void', 'owner_pay_rates', 'owner_salary_calc_preview', 'owner_salary_calc_apply', 'owner_salary_close_preview', 'owner_salary_close', 'owner_salary_closes', 'owner_salary_close_detail', 'owner_report_summary', 'owner_report_set_complete',
        -- 0269 (#269, шаг 4а): бюджет мероприятий и сборов; только активный Owner, клуб из реестра
        'owner_direction_report', 'owner_other_income_add', 'owner_other_income_void', 'owner_other_income_list', 'cash_handover_assign', 'cash_handover_cancel', 'cash_refund_issue', 'cash_refund_void', 'cash_refund_registry', 'cash_settlement_repay', 'cash_settlement_void', 'cash_settlement_overview', 'cash_handover_create', 'cash_handover_decide', 'cash_handover_list', 'cash_handover_my_balance', 'cash_handover_owner_overview', 'cash_handover_role', 'owner_event_budget', 'owner_budget_line_save', 'owner_budget_line_archive', 'owner_expense_link', 'owner_expense_unlink', 'owner_event_expense_add', 'owner_budget_expense_candidates', 'owner_income_subscriptions', 'owner_income_services', 'owner_income_month_summary', 'parent_payment_history', 'notifications_failed_recent',
        -- 0287: статистика посещаемости по датам состава группы
        'attendance_stats',
        -- 0289: число мест на индивидуальном или вратарском занятии
        'ind_session_cap', 'ind_set_capacity',
        -- 0471 (#699): ручной контакт родителя и его служебные функции
        'player_manual_telegram_contact', 'player_manual_telegram_advance', 'player_manual_telegram_guardian_added', 'player_manual_telegram_source_changed', 'player_manual_telegram_policy_changed',
        -- 0334 (#951): RLS-помощники на пустом search_path
        'has_location_admin', 'my_locations', 'my_children', 'my_tournaments', 'parents_roster_snapshot', 'coach_squad',
        -- 0347 (#1234): долг мероприятия без отмененных записей
        'club_event_get', 'club_event_participants_list', 'club_event_pay', 'service_payments_event_guard',
        -- 0485 (#1643): цвет клуба из кабинета владельца приложения
        'club_color_revision', 'app_club_colors', 'app_club_color_set',
        -- 0479 (#1228): возврат за мероприятие
        'club_event_refund_sources', 'club_event_record_refund', 'club_event_refund_state', 'service_payments_event_refund_guard', 'club_event_refund_finalize', 'club_event_refund_key', 'club_event_participant_set_price',
        -- 0482 (#951): проверки доступа и публичная карточка
        'camp_assert_admin', 'camp_documents_can_read', 'camp_is_confirmed', 'camp_participant_mine', 'club_event_assert_admin', 'consent_current_version', 'consent_new_model_for', 'eq_assert_admin', 'event_assert_admin', 'event_assert_staff', 'has_consent', 'ind_assert_admin', 'match_assert_fees', 'parent_access_ok', 'parental_consent_link_check', 'pcl_parent_ok', 'player_team_of', 'public_player_card', 'rsvp_assert_staff', 'sdc_check_access', 'tl_assert_admin',
        -- 0492 (#951): функции триггеров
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
        'tournament_fee_delete_guard', 'waitlist_trg_booked', 'waitlist_trg_extra_session', 'waitlist_trg_freed', 'waitlist_trg_ind_session',
        -- 0483 (#951): внутренние функции на языке SQL; eq_bundle_run сюда не входит: ее вариант с шестью аргументами еще не переведен
        'booking_notify_enabled', 'booking_tg_kind', 'camp_broadcast_participant_ids', 'camp_broadcast_player_ids', 'camp_broadcast_targets', 'camp_broadcast_unreachable', 'camp_broadcast_unreachable_participants', 'camp_document_is_current', 'camp_notify_enabled', 'camp_tariff_reprice_counts', 'champ_guest_eligible', 'champ_guest_scope', 'club_event_isolation_ok', 'club_event_log_add', 'club_event_snapshot', 'debt_reminder_plan', 'eq_bundle_setting', 'eq_number_taken', 'eq_price', 'event_fee_recalc', 'event_player_covered', 'extra_eligible', 'extra_log', 'extra_recipients', 'extra_session_cap', 'first_wave_has_booking', 'ind_price', 'match_fee_recalc', 'mp_paid', 'notify_direction_enabled', 'notify_pref_default', 'player_added_day', 'player_added_month', 'player_paused_month', 'points_group_at', 'points_rules_for', 'rsvp_fee_allowed', 'rsvp_log', 'rule_for', 'sdc_notify_enabled', 'sdc_recipients', 'service_payment_original', 'tariff_for', 'tp_paid')),
  267, 'функции нового стандарта (0237, 0238, 0242, 0243, 0245, 0247, 0249, 0250, 0253, 0254, 0256, 0257, 0258, 0259, 0260, 0264, 0265, 0266, 0267, 0269, 0272, 0275, 0277, 0284, 0287, 0289, 0312, 0323, 0325, 0326, 0334, 0336) на месте');

-- Синтетическая функция не читает данные и исчезает при откате теста.
create function public.service_waive_state(text) returns jsonb
language sql security definer set search_path = '' as 'select null::jsonb';
revoke all on function public.service_waive_state(text) from public, anon, authenticated, service_role;
grant execute on function public.service_waive_state(text) to authenticated;
select ok(
  exists (select 1 from pg_temp.unexpected_authenticated_definers where oid = 'public.service_waive_state(text)'::regprocedure),
  'allowlist 0351 не разрешает другой перегрузке service_waive_state доступ authenticated');

select * from finish();
rollback;
