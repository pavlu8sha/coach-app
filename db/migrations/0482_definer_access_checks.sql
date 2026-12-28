-- 0482 (#951, третья пачка): 20 внутренних проверок доступа и публичная карточка игрока переводятся на новый стандарт SECURITY DEFINER:
-- search_path пустой, все объекты названы со схемой. Логика, сигнатуры, результаты и права не меняются.
-- Условия: docs/acceptance/security-951-batch3-0482.md. Откат: db/ops/rollback-0482-definer-access-checks.sql.
-- Тело берется из базы как есть, к именам из списка добавляется public. Если после этого в теле остался объект без схемы,
-- миграция отказывает целиком. Данные не меняются. Повторное применение безопасно.
do $m$
declare r record; f regprocedure; def text; acl aclitem[]; bad text;
  -- функции и таблицы, которые встречаются в этих телах; поля и переменные с такими именами в них не используются
  names constant text := 'camp_is_confirmed|camp_location|camp_participants|club_event_current_club|club_profile|club_settings|consent_current_version|consent_new_model_for|consent_doc_versions|'
    || 'consent_test_parents|current_season_start|current_user_id|groups|has_consent|is_admin|is_any_coach|is_guardian_of|is_location_admin|is_match_staff|matches|'
    || 'match_assert_club|parent_access_ok|parental_consent_events|parental_consents|player_card_links|player_guardians|player_profiles|player_team|player_team_of|players|'
    || 'roster_access_ok|tbilisi_day|tournaments';
begin
  for r in select x.sig from unnest(array[
    'camp_assert_admin()', 'camp_documents_can_read(uuid)', 'camp_is_confirmed(uuid,uuid)', 'camp_participant_mine(uuid)', 'club_event_assert_admin()',
    'consent_current_version(text)', 'consent_new_model_for(uuid,uuid)', 'eq_assert_admin()', 'event_assert_admin()', 'event_assert_staff()', 'has_consent(uuid,uuid,text)', 'ind_assert_admin()',
    'match_assert_fees(uuid)', 'parent_access_ok(uuid,uuid)', 'parental_consent_link_check(uuid,uuid)', 'pcl_parent_ok(uuid)', 'player_team_of(uuid)', 'public_player_card(text)',
    'rsvp_assert_staff(uuid)', 'sdc_check_access(uuid)', 'tl_assert_admin()']) x(sig)
  loop
    f := to_regprocedure('public.' || r.sig);
    -- на неполной базе (без более старой миграции) функции или ее таблицы может не быть; строка preflight 0482 тогда остается NOT_APPLIED
    if f is null or (r.sig = 'public_player_card(text)' and to_regclass('public.player_card_links') is null) then raise notice '0482: пропущена %', r.sig; continue; end if;
    select p.proacl into acl from pg_catalog.pg_proc p where p.oid = f;
    def := pg_catalog.pg_get_functiondef(f);
    def := pg_catalog.regexp_replace(def, '(?<![\w.''])(' || names || ')\M(?!'')', 'public.\1', 'g');
    def := pg_catalog.regexp_replace(def, '\n SET search_path TO [^\n]*\n', E'\n SET search_path TO ''''\n');
    -- страж: после from и join не остается таблицы без схемы (поле в extract отличается точкой после псевдонима)
    select pg_catalog.string_agg(m[1], ', ') into bad from pg_catalog.regexp_matches(def, '\m(?:from|join)\s+([a-z_][a-z_0-9]*)\M(?![.(])', 'gi') m;
    if bad is not null then raise exception '0482: в % остался объект без схемы: %', r.sig, bad using errcode = '55000'; end if;
    execute def;
    if acl is distinct from (select p.proacl from pg_catalog.pg_proc p where p.oid = f) then raise exception '0482: права % изменились', r.sig using errcode = '55000'; end if;
  end loop;
end $m$;
