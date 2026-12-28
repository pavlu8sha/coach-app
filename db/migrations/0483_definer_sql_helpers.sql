-- 0483 (#951, четвертая пачка): 46 внутренних функций на языке SQL переводятся на новый стандарт SECURITY DEFINER:
-- search_path пустой, все объекты названы со схемой. Логика, сигнатуры, результаты и права не меняются.
-- Условия: docs/acceptance/security-951-batch4-0483.md. Откат: db/ops/rollback-0483-definer-sql-helpers.sql.
-- Тело берется из базы как есть, к именам из списков добавляется public. Функцию SQL база проверяет при создании: если останется
-- таблица или функция без схемы, миграция откажет целиком. Данные не меняются. Повторное применение безопасно.
do $m$
declare r record; f regprocedure; def text; acl aclitem[];
  -- points_start без аргументов нужна прежнему виду points_rules_for (до 0382)
  -- таблицы: после from, join, update и insert into, а также типы в заголовке; функции: только перед скобкой
  tabs constant text := 'camp_documents|camp_participants|camp_payments|club_event_groups|club_event_log|club_events|club_settings|clubs|debt_reminder_recipients|debt_reminders'
    || '|equipment_catalog|equipment_orders|extra_activity|extra_session_groups|extra_session_players|extra_sessions|groups|individual_bookings'
    || '|individual_sessions|match_activity|match_fees|match_payments|match_players|matches|notification_prefs|player_group_history|player_guardians'
    || '|player_status_log|players|points_rule_versions|prices|rules|service_payments|tournament_fees|tournament_payments|tournaments|users';
  funs constant text := 'camp_broadcast_audience|camp_broadcast_targets|champ_guest_scope|current_user_id|debtors|eq_bundle_run|eq_num_norm|extra_cap|extra_eligible'
    || '|notify_pref_default|parent_access_ok|player_added_day|points_group_at|points_start_of|points_start|tbilisi_day';
begin
  set local check_function_bodies = on;
  for r in select x.sig from unnest(array[
    'booking_notify_enabled(uuid)', 'booking_tg_kind(uuid)', 'camp_broadcast_participant_ids(uuid,uuid)', 'camp_broadcast_player_ids(uuid,uuid)',
    'camp_broadcast_targets(uuid,text,text)', 'camp_broadcast_unreachable(uuid)', 'camp_broadcast_unreachable_participants(uuid)',
    'camp_document_is_current(camp_documents)', 'camp_notify_enabled(uuid)', 'camp_tariff_reprice_counts(uuid,numeric,numeric)',
    'champ_guest_eligible(uuid)', 'champ_guest_scope(uuid,boolean)', 'club_event_isolation_ok()', 'club_event_log_add(uuid,text,jsonb,jsonb)',
    'club_event_snapshot(uuid)', 'debt_reminder_plan(uuid,date)', 'eq_bundle_run(uuid,text,boolean,text)', 'eq_bundle_run(uuid,text,boolean,text,uuid)',
    'eq_bundle_setting(uuid,text)', 'eq_number_taken(uuid,uuid,text)', 'eq_price(uuid,text,date)', 'event_fee_recalc(uuid,uuid)',
    'event_player_covered(uuid,uuid)', 'extra_eligible(uuid,uuid)', 'extra_log(uuid,text,jsonb)', 'extra_recipients(uuid)', 'extra_session_cap(uuid)',
    'first_wave_has_booking(uuid,text)', 'ind_price(uuid,date)', 'match_fee_recalc(uuid,uuid)', 'mp_paid(uuid,uuid)',
    'notify_direction_enabled(uuid,text)', 'notify_pref_default(text)', 'player_added_day(uuid)', 'player_added_month(uuid)',
    'player_paused_month(uuid,date)', 'points_group_at(uuid,date)', 'points_rules_for(uuid,date)', 'rsvp_fee_allowed(text,uuid)',
    'rsvp_log(matches,text,jsonb)', 'rule_for(uuid,text,date)', 'sdc_notify_enabled(uuid)', 'sdc_recipients(uuid,date)',
    'service_payment_original(text,uuid,uuid)', 'tariff_for(uuid,uuid,date)', 'tp_paid(uuid,uuid)']) x(sig)
  loop
    f := to_regprocedure('public.' || r.sig);
    -- на неполной базе (без более старой миграции) функции может не быть или она еще в прежнем виде на plpgsql: пропускаем, строка preflight 0483 остается NOT_APPLIED
    if f is null or not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_language l on l.oid = p.prolang where p.oid = f and l.lanname = 'sql') then raise notice '0483: пропущена %', r.sig; continue; end if;
    select p.proacl into acl from pg_catalog.pg_proc p where p.oid = f;
    def := pg_catalog.pg_get_functiondef(f);
    def := pg_catalog.regexp_replace(def, '(?<![\w.''])(' || tabs || ')\M(?!'')', 'public.\1', 'g');
    def := pg_catalog.regexp_replace(def, '(?<![\w.''])(' || funs || ')\M(?=\s*\()', 'public.\1', 'g');
    def := pg_catalog.regexp_replace(def, '\n SET search_path TO [^\n]*\n', E'\n SET search_path TO ''''\n');
    execute def;
    if acl is distinct from (select p.proacl from pg_catalog.pg_proc p where p.oid = f) then raise exception '0483: права % изменились', r.sig using errcode = '55000'; end if;
  end loop;
end $m$;
