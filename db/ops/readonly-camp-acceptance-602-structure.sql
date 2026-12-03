-- Только чтение. Production-приёмка самостоятельной записи на сборы (Issue #602), часть 1: структура и права.
-- Ничего не меняет, не вызывает функции сборов, не читает персональные данные. Безопасно на любой базе: объект,
-- которого нет, даёт NOT_APPLIED, а не ошибку (уроки 2026-11-16: только to_regclass / to_regprocedure).
-- Запускать после db/ops/preflight.sql: строки 0010, 0074, 0101, 0160, 0161, 0165, 0166, 0167, 0169, 0170, 0172, 0173,
-- 0175, 0176, 0182, 0187, 0190, 0191, 0231 там должны быть APPLIED. Этот файл проверяет то, чего preflight не видит:
-- права на функции и таблицы в базе с привилегиями Supabase по умолчанию, search_path, RLS и выключатель camps.notify.
-- Читать результат: status = OK везде, кроме строк INFO. Любая другая строка (NOT_APPLIED, WRONG_ACL, RLS_OFF,
-- PRIV_OPEN, OPEN_POLICY, NO_SEARCH_PATH, NOTIFY_ON) блокирует приёмку до разбора.
-- Хранилище PDF: db/ops/readonly-camp-docs-storage.sql (бакет camp-docs закрыт, политик чтения нет).
-- Edge Functions, cron и секреты из SQL не видны: см. docs/CAMP_ACCEPTANCE_602_REPORT.md, раздел «Только в production».
with acl(sig, anon_x, auth_x, svc_x) as (values
  ('camp_public(text)',                                        true,  true,  null::boolean),
  ('camp_seats(uuid)',                                         false, true,  null),
  ('camp_set_public(uuid,text,integer)',                       false, true,  null),
  ('camp_terms_save(uuid,jsonb)',                              false, true,  null),
  ('camp_parent_register(uuid,uuid,uuid,text)',                false, true,  null),
  ('camp_parent_update(uuid,uuid,text)',                       false, true,  null),
  ('camp_parent_cancel(uuid)',                                 false, true,  null),
  ('camp_register(uuid,uuid,uuid,numeric,text,text)',          false, true,  null),
  ('camp_register_guest(uuid,text,text,uuid,numeric,text,text)', false, true, null),
  ('camp_update_participant(uuid,uuid,numeric,text,text,text)', false, true, null),
  ('camp_apply(uuid,text,date,text,text,uuid,text)',           false, true,  null),
  ('camp_application_decide(uuid,boolean,text)',               false, true,  null),
  ('camp_pay(uuid,numeric,text,date,text,text)',               false, true,  null),
  ('camp_cancel_payment(uuid)',                                false, true,  null),
  ('camp_refund(uuid,numeric,date,text,uuid)',                 false, true,  null),
  ('camp_replace_participant(uuid,uuid,text)',                 false, true,  null),
  ('camp_tariff_save(uuid,text,numeric,boolean)',              false, true,  null),
  ('camp_tariff_reprice_preview(uuid,text,numeric)',           false, true,  null),
  ('camp_documents_list(uuid)',                                false, true,  null),
  ('camp_document_path(uuid)',                                 false, true,  null),
  ('camp_document_begin(uuid,text,bigint,uuid)',               false, true,  null),
  ('camp_document_admin_list(uuid)',                           false, true,  null),
  ('camp_document_remove(uuid)',                               false, true,  null),
  ('camp_document_finish(uuid,boolean)',                       false, false, true),
  ('camp_broadcast_preview(uuid,text,text)',                   false, true,  null),
  ('camp_broadcast_send(uuid,text,text,integer,text)',         false, true,  null),
  ('camp_broadcast_list(uuid)',                                false, true,  null),
  ('camp_broadcast_recipients(uuid)',                          false, true,  null),
  ('camp_broadcast_audience(uuid,text,text)',                  false, false, null),
  ('camp_broadcast_targets(uuid,text,text)',                   false, false, null),
  ('camp_broadcast_check(uuid,text,text)',                     false, false, null),
  ('camp_broadcast_participant_ids(uuid,uuid)',                false, false, null),
  ('camp_broadcast_unreachable_participants(uuid)',            false, false, null),
  ('camp_notify_enabled(uuid)',                                false, false, null),
  ('camp_participant_mine(uuid)',                              false, false, null),
  ('camp_tariff_reprice_counts(uuid,numeric,numeric)',         false, false, null),
  ('claim_notifications(integer)',                             false, false, true)
), f as (
  select a.*, to_regprocedure('public.' || a.sig) as oid from acl a
)
select 'function_acl' as check_name, sig as object_name,
       case when oid is null then 'NOT_APPLIED'
            when has_function_privilege('anon', oid, 'execute') is distinct from anon_x
              or has_function_privilege('authenticated', oid, 'execute') is distinct from auth_x
              or (svc_x is not null and has_function_privilege('service_role', oid, 'execute') is distinct from svc_x) then 'WRONG_ACL'
            else 'OK' end as status,
       case when oid is null then null
            else format('anon=%s authenticated=%s service_role=%s',
                        has_function_privilege('anon', oid, 'execute'),
                        has_function_privilege('authenticated', oid, 'execute'),
                        has_function_privilege('service_role', oid, 'execute')) end as detail
  from f
union all
-- Все функции сборов с SECURITY DEFINER обязаны иметь фиксированный search_path
select 'definer_search_path', p.oid::regprocedure::text,
       case when exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%') then 'OK' else 'NO_SEARCH_PATH' end,
       null
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.prosecdef
   and (p.proname like 'camp\_%' or p.proname in ('claim_notifications', 'parent_access_ok', 'is_guardian_of'))
union all
-- RLS на таблицах сборов
select 'table_rls', t.name,
       case when to_regclass('public.' || t.name) is null then 'NOT_APPLIED'
            when not (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.' || t.name)) then 'RLS_OFF'
            else 'OK' end,
       null
  from (values ('camps'), ('camp_tariffs'), ('camp_participants'), ('camp_payments'), ('camp_applications'),
               ('camp_participant_events'), ('camp_cancel_terms'), ('camp_participant_replacements'),
               ('camp_documents'), ('camp_broadcasts'), ('camp_broadcast_messages'), ('camp_change_log')) as t(name)
union all
-- Права на таблицы: anon не пишет (SELECT от Supabase по умолчанию допустим, пока RLS не пускает anon: см. anon_open_policy);
-- authenticated не имеет запрещённых миграциями прав (0161, 0165, 0169, 0170, 0191)
select 'table_privileges', t.name,
       case when to_regclass('public.' || t.name) is null then 'NOT_APPLIED'
            when has_table_privilege('anon', to_regclass('public.' || t.name), 'insert,update,delete,truncate')
              or has_table_privilege('authenticated', to_regclass('public.' || t.name), t.forbidden)
              or has_table_privilege('service_role', to_regclass('public.' || t.name), t.svc_forbidden) then 'PRIV_OPEN'
            else 'OK' end,
       case when to_regclass('public.' || t.name) is null then null
            else 'authenticated запрещено: ' || t.forbidden || '; service_role запрещено: ' || t.svc_forbidden || '; есть у service_role: '
                 || coalesce((select string_agg(p, ',') from unnest(string_to_array('insert,update,delete,truncate', ',')) p
                               where has_table_privilege('service_role', to_regclass('public.' || t.name), p)), '-') end
  from (values ('camps',                         'insert,update,delete,truncate', 'insert,update,delete,truncate'),
               ('camp_payments',                 'delete,truncate',               'delete,truncate'),
               ('camp_participants',             'delete,truncate',               'delete,truncate'),
               ('camp_applications',             'insert,update,delete,truncate', 'insert,update,delete,truncate'),
               ('camp_participant_events',       'insert,update,delete,truncate', 'insert,update,delete,truncate'),
               ('camp_cancel_terms',             'insert,update,delete,truncate', 'insert,update,delete,truncate'),
               ('camp_participant_replacements', 'insert,update,delete,truncate', 'insert,update,delete,truncate'),
               ('camp_documents',                'select,insert,update,delete,truncate', 'insert,update,delete,truncate'),
               ('camp_broadcasts',               'select,insert,update,delete,truncate', 'insert,update,delete,truncate'),
               ('camp_broadcast_messages',       'select,insert,update,delete,truncate', 'insert,update,delete,truncate'),
               ('camp_change_log',               'insert,update,delete,truncate', 'insert,update,delete,truncate')) as t(name, forbidden, svc_forbidden)
union all
-- Политики RLS на таблицах сборов, пускающие anon или public безусловно (qual = true): таких быть не должно
select 'anon_open_policy', tablename || '.' || policyname,
       case when (roles && array['anon', 'public']::name[]) and (qual = 'true' or with_check = 'true') then 'OPEN_POLICY' else 'OK' end,
       'roles=' || roles::text || ' cmd=' || cmd
  from pg_policies where schemaname = 'public' and tablename like 'camp%'
union all
-- Выключатель уведомлений по сборам: до отдельного слова владельца у каждого клуба выключен (строки нет или off)
select 'camps_notify', coalesce(cl.name, '(клубов нет)'),
       case when s.value is not null and lower(trim(s.value)) in ('on', 'true', '1', 'да') then 'NOTIFY_ON' else 'OK' end,
       'значение: ' || coalesce(s.value, '(строки нет, то есть выключено)')
  from (select 1) one
  left join clubs cl on true
  left join club_settings s on s.club_id = cl.id and s.key = 'camps.notify' and s.scope = ''
union all
-- Очередь уведомлений по сборам: непустая очередь до включения не ожидается
select 'camp_notifications_queue', n.kind || ' / ' || n.state, 'INFO', 'сообщений: ' || count(*)
  from notifications n where n.kind like 'camp%' group by n.kind, n.state
order by 1, 2;
