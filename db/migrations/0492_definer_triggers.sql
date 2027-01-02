-- 0492 (#951, пятая пачка): 57 функций триггеров переводятся на новый стандарт SECURITY DEFINER:
-- search_path пустой, все объекты названы со схемой. Логика, результаты, права и сами триггеры не меняются.
-- Условия: docs/acceptance/security-951-batch5-0492.md. Откат: db/ops/rollback-0492-definer-triggers.sql.
-- Тело берется из базы как есть. К именам таблиц и функций схемы public добавляется public: таблицы после from, join, into, update и как тип переменной,
-- функции перед скобкой. Если после этого осталась таблица без схемы или изменилось что-то, кроме public., миграция отказывает целиком.
-- payment_history_audit не входит: payment_set_method (0410) перед записью сверяет ее тело и путь дословно, переводить их нужно вместе.
-- Данные не меняются. Повторное применение безопасно.
do $m$
declare fn text; f regprocedure; src text; def text; acl aclitem[]; bad text; tabs text; funs text;
begin
  select string_agg(c.relname, '|') into tabs from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm');
  -- функции, у которых есть тезка среди встроенных, не трогаем: без схемы база и так выбирает встроенную
  select string_agg(distinct p.proname, '|') into funs from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^[a-z_][a-z_0-9]*$'
    and not exists (select 1 from pg_catalog.pg_proc b where b.pronamespace = 'pg_catalog'::regnamespace and b.proname = p.proname);
  foreach fn in array array[
    'attendance_own_visit_sync', 'camp_change_log_write', 'camp_notify_application', 'camp_participants_log', 'camp_participants_seat_guard',
    'camps_capacity_guard', 'club_articles_stamp', 'consent_doc_versions_guard', 'consent_doc_versions_keep_open', 'consent_doc_versions_no_delete',
    'consent_links_lock', 'consent_mode_guard', 'consent_on_link_delete', 'consent_versions_lock', 'eq_notify_each_order', 'eq_paid_sync', 'eq_sewing_lines_reset',
    'eq_sync_status_with_issues', 'event_cancelled_guard', 'fee_player_cascade_guard', 'match_invitations_former_guard', 'match_rating_trg_matches',
    'match_rating_trg_players', 'match_revisions_log_match', 'match_revisions_log_player', 'notify_bonus', 'notify_points_ledger', 'parental_consent_event_guard',
    'parental_consent_state_guard', 'player_delete_audit', 'player_profiles_after_write', 'player_profiles_before_write', 'player_profiles_close_jersey',
    'player_profiles_create', 'players_clear_jersey_on_team_change', 'players_group_history_sync', 'points_trg_extra', 'points_trg_extra_row',
    'points_trg_group_session', 'points_trg_group_session_row', 'points_trg_individual', 'points_trg_individual_row', 'points_trg_match_players',
    'points_trg_matches', 'points_trg_series_attendance', 'points_trg_series_session', 'points_trg_session_guest', 'points_trg_start_changed',
    'rsvp_invitations_stage', 'rsvp_matches_details_notify', 'rsvp_matches_notify', 'rsvp_notice_flush', 'tournament_fee_delete_guard', 'waitlist_trg_booked',
    'waitlist_trg_extra_session', 'waitlist_trg_freed', 'waitlist_trg_ind_session']
  loop
    f := to_regprocedure('public.' || fn || '()');
    -- на неполной базе (без более старой миграции) функции может не быть; строка preflight 0492 тогда остается NOT_APPLIED
    if f is null then raise notice '0492: пропущена %', fn; continue; end if;
    select p.proacl into acl from pg_catalog.pg_proc p where p.oid = f;
    src := pg_catalog.pg_get_functiondef(f);
    def := pg_catalog.regexp_replace(src, '(\m(?:from|join|into|update)\s+)(' || tabs || ')\M(?!\.)', '\1public.\2', 'gi');
    def := pg_catalog.regexp_replace(def, '(\m[a-z_]\w*\s+)(' || tabs || ')(\s*;)', '\1public.\2\3', 'g');
    def := pg_catalog.regexp_replace(def, '(?<![\w.''])(' || funs || ')(?=\s*\()', 'public.\1', 'g');
    def := pg_catalog.regexp_replace(def, '\n SET search_path TO [^\n]*\n', E'\n SET search_path TO ''''\n');
    -- страж: после from и join не остается таблицы без схемы (кроме is distinct from и имени из with)
    select pg_catalog.string_agg(m[1], ', ') into bad
      from pg_catalog.regexp_matches(pg_catalog.regexp_replace(def, '\mdistinct\s+from\M', '', 'gi'), '\m(?:from|join)\s+([a-z_]\w*)\M(?![.(])', 'gi') m
     where def !~* ('\mwith\s+' || m[1] || '\s+as\s*\(');
    if bad is not null then raise exception '0492: в % остался объект без схемы: %', fn, bad using errcode = '55000'; end if;
    if pg_catalog.replace(pg_catalog.regexp_replace(def, '\n SET search_path TO [^\n]*\n', E'\n'), 'public.', '')
       <> pg_catalog.replace(pg_catalog.regexp_replace(src, '\n SET search_path TO [^\n]*\n', E'\n'), 'public.', '') then
      raise exception '0492: в % изменилось не только имя схемы', fn using errcode = '55000';
    end if;
    execute def;
    if acl is distinct from (select p.proacl from pg_catalog.pg_proc p where p.oid = f) then raise exception '0492: права % изменились', fn using errcode = '55000'; end if;
  end loop;
end $m$;
