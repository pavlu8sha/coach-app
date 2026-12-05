-- Проверка ключевых функций и прав доступа после применения миграций. Только чтение. Каждая строка должна быть ok = true.
with expected(fn, for_app) as (values
  ('create_child_code(uuid)', true), ('redeem_child_code(text)', true),
  ('enqueue_to_guardians(uuid,text,text)', false), ('notify_payment()', false), ('notify_bonus()', false), ('notify_coach_group()', false),
  ('create_subscription_month(date)', true), ('debtors(date)', true), ('parent_debts()', true),
  ('attendance_stats(date,date)', true), ('match_stats(date,date,text)', true),
  ('ind_create_session(date,time,boolean,text)', true), ('ind_set_paid(uuid,uuid,boolean)', true), ('ind_set_attended(uuid,uuid,boolean)', true), ('ind_book(uuid,uuid)', false),
  ('extra_create_session(date,numeric,text)', true), ('extra_set_paid(uuid,uuid,boolean,text,numeric)', true), ('extra_set_attended(uuid,uuid,boolean)', true),
  ('eq_create_order(uuid,jsonb,text,text,boolean,text,numeric,uuid)', true), ('eq_add_payment(uuid,numeric)', true), ('eq_set_issued(uuid,text,boolean,text,date)', true), ('eq_catalog_save(text,numeric,date)', true),
  ('eq_digest_run()', false), ('eq_sewing_summary()', true), ('eq_sewing_mark(uuid[],uuid)', true), ('eq_sewing_unmark(uuid)', true), ('eq_digest_enabled(uuid)', false), ('eq_notify_each_enabled(uuid)', false), ('eq_notify_each_order()', false), ('eq_sewing_lines_reset()', false),
  ('owner_me()', true), ('owner_income_summary(date,date)', true), ('owner_income_breakdown(date,date,date,date)', true), ('owner_income_list(date,date,text,integer,integer)', true), ('eq_kit_sizes()', true), ('eq_sizes_save(text,text[])', true), ('eq_size_assert(uuid,text,text)', false), ('eq_player_location(uuid)', false),
  ('eq_parent_create_order(uuid,jsonb,text,text,uuid)', true), ('eq_parent_create_batch(jsonb,uuid)', true), ('eq_parent_make_order(uuid,jsonb,text,text,uuid)', false), ('eq_parent_batch_key(uuid,uuid)', false),
  ('eq_parent_edit_order(uuid,jsonb,text,text)', true), ('eq_parent_cancel_order(uuid,text)', true), ('eq_parent_lock_order(uuid,boolean)', false), ('eq_parent_lines_snapshot(uuid)', false),
  ('camp_save(uuid,text,text,date,date,numeric,date,date,boolean)', true), ('camp_pay(uuid,numeric,text,date,text,text)', true), ('camp_cancel_payment(uuid)', true),
  ('tl_add(date,text,text,text,time,time,text,boolean)', true), ('tl_confirm(date,text,text,time,time,text,text[])', true),
  ('parent_calendar(uuid,date,date)', true),
  ('lead_set_status(uuid,text,text)', true), ('points_start()', true), ('set_points_start(date)', true)
)
select fn,
       to_regprocedure(fn) is not null as exists_,
       coalesce(has_function_privilege('authenticated', to_regprocedure(fn), 'execute'), false) as app_can_call,
       for_app as app_should_call,
       to_regprocedure(fn) is not null and coalesce(has_function_privilege('authenticated', to_regprocedure(fn), 'execute'), false) = for_app as ok
from expected
union all
select 'таблица ' || t, to_regclass(t) is not null, null, null, to_regclass(t) is not null
from unnest(array['child_codes', 'child_links', 'extra_sessions', 'extra_bookings', 'equipment_issues', 'individual_regulars', 'lead_drafts', 'notifications', 'equipment_sizes', 'equipment_order_batches', 'equipment_sewing_batches', 'owner_private.grants']) t
union all
select 'RLS включён: ' || t, true, null, null, coalesce((select relrowsecurity from pg_class where oid = to_regclass(t)), false)
from unnest(array['child_codes', 'extra_sessions', 'extra_bookings', 'equipment_issues', 'individual_regulars', 'lead_drafts', 'notifications', 'equipment_sizes', 'equipment_order_batches', 'equipment_sewing_batches', 'owner_private.grants']) t
union all
-- Закрытые таблицы (0237, 0238): у PUBLIC, anon, authenticated, service_role нет ни одной привилегии на таблицу и на её колонки.
-- has_table_privilege / has_any_column_privilege учитывают фактические ACL, в том числе права, выданные через PUBLIC; 'public' означает псевдороль PUBLIC.
-- Дополнительно проверяется сам ACL таблицы (aclexplode): записей для этих ролей нет, в том числе с grant option. Любое нарушение даёт строку с ok = false.
select 'нет привилегий у ' || r || ': ' || t, true, null, null,
       to_regclass(t) is not null
       and not exists (select 1 from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) pr where has_table_privilege(r, to_regclass(t), pr))
       and not exists (select 1 from unnest(array['select', 'insert', 'update', 'references']) pr where has_any_column_privilege(r, to_regclass(t), pr))
       -- и в самом ACL таблицы нет записей для роли (в том числе с grant option); relacl IS NULL (только владелец) даёт пустой набор, ложных срабатываний нет
       and not exists (select 1 from pg_class c cross join lateral aclexplode(c.relacl) x
                       where c.oid = to_regclass(t)
                         and ((r = 'public' and x.grantee = 0) or (r <> 'public' and x.grantee = (select oid from pg_roles where rolname = r))))
from unnest(array['equipment_sizes', 'equipment_order_batches', 'equipment_sewing_batches']) t cross join unnest(array['public', 'anon', 'authenticated', 'service_role']) r
union all
-- 0245: полный ACL функций правки и отмены: публичные RPC исполняет только authenticated; внутренние функции не исполняет никто из PUBLIC, anon, authenticated, service_role.
select 'ACL 0245: ' || f.fn || ' у ' || r, true, null, null,
       to_regprocedure(f.fn) is not null and has_function_privilege(r, to_regprocedure(f.fn), 'execute') = (r = 'authenticated' and f.pub)
from (values ('public.eq_parent_edit_order(uuid,jsonb,text,text)', true), ('public.eq_parent_cancel_order(uuid,text)', true), ('public.eq_parent_lock_order(uuid,boolean)', false), ('public.eq_parent_lines_snapshot(uuid)', false)) f(fn, pub)
cross join unnest(array['public', 'anon', 'authenticated', 'service_role']) r
union all
-- 0249: полный ACL админских функций правки и внутренних функций журнала: публичные только authenticated, внутренние никому.
select 'ACL 0249: ' || f.fn || ' у ' || r, true, null, null,
       to_regprocedure(f.fn) is not null and has_function_privilege(r, to_regprocedure(f.fn), 'execute') = (r = 'authenticated' and f.pub)
from (values ('public.eq_edit_order(uuid,text,text,boolean,text,numeric)', true), ('public.eq_edit_line(uuid,text,int)', true), ('public.eq_add_line(uuid,text,text,int)', true), ('public.eq_delete_line(uuid)', true), ('public.eq_edit_snapshot(uuid)', false), ('public.eq_admin_edit_log(uuid,text,jsonb)', false)) f(fn, pub)
cross join unnest(array['public', 'anon', 'authenticated', 'service_role']) r
union all
-- 0253: полный ACL функции безопасного вида заказов родителя: исполняет только authenticated.
select 'ACL 0253: public.eq_parent_orders(uuid) у ' || r, true, null, null,
       to_regprocedure('public.eq_parent_orders(uuid)') is not null and has_function_privilege(r, to_regprocedure('public.eq_parent_orders(uuid)'), 'execute') = (r = 'authenticated')
from unnest(array['public', 'anon', 'authenticated', 'service_role']) r
union all
select '0249: тела админских функций правки пишут журнал (eq_admin_edit_log)', true, null, null,
       (select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.eq_edit_order(uuid,text,text,boolean,text,numeric)'), to_regprocedure('public.eq_edit_line(uuid,text,int)'), to_regprocedure('public.eq_add_line(uuid,text,text,int)'), to_regprocedure('public.eq_delete_line(uuid)')) and p.prosecdef and p.proconfig = array['search_path=""'] and position('eq_admin_edit_log' in p.prosrc) > 0)
union all
select 'ACL контура owner_private: схема, таблица, функции, owner_me (ни у PUBLIC, anon, authenticated, service_role нет лишних прав)', to_regnamespace('owner_private') is not null, null, null,
       to_regnamespace('owner_private') is not null and not exists (select 1 from (select 'schema:' || r from pg_namespace n cross join unnest(array['anon', 'authenticated', 'service_role']) r where n.nspname = 'owner_private' and (has_schema_privilege(r, n.oid, 'usage') or has_schema_privilege(r, n.oid, 'create')) union all select 'schema:PUBLIC' from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a where n.nspname = 'owner_private' and a.grantee = 0 union all select 'table:' || c.relname || ':' || r from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r where n.nspname = 'owner_private' and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f') and (has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate,references,trigger') or has_any_column_privilege(r, c.oid, 'select,insert,update,references')) union all select 'table:' || c.relname || ':PUBLIC' from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where n.nspname = 'owner_private' and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f') and a.grantee = 0 union all select 'function:' || p.proname || ':' || r from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join unnest(array['anon', 'authenticated', 'service_role']) r where n.nspname = 'owner_private' and has_function_privilege(r, p.oid, 'execute') union all select 'function:' || p.proname || ':PUBLIC' from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where n.nspname = 'owner_private' and a.grantee = 0 union all select 'column:' || c.relname || '.' || a.attname || ':PUBLIC' from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace, aclexplode(a.attacl) x where n.nspname = 'owner_private' and a.attnum > 0 and not a.attisdropped and a.attacl is not null and x.grantee = 0 union all select 'public.owner_me:' || r from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid = to_regprocedure('public.owner_me()') and has_function_privilege(r, p.oid, 'execute') union all select 'public.owner_me:PUBLIC' from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = to_regprocedure('public.owner_me()') and a.grantee = 0) q)
union all
select 'owner_me(): EXECUTE у authenticated', to_regprocedure('public.owner_me()') is not null, null, null, coalesce(has_function_privilege('authenticated', to_regprocedure('public.owner_me()'), 'execute'), false)
union all
select 'owner_income (0242): STABLE, SECURITY DEFINER, search_path пусто; anon, service_role и PUBLIC не исполняют; owner_private.income_* закрыты', to_regprocedure('public.owner_income_summary(date,date)') is not null, null, null,
       (select count(*) = 4 from pg_proc p where p.oid in (to_regprocedure('public.owner_income_summary(date,date)'), to_regprocedure('public.owner_income_list(date,date,text,integer,integer)'), to_regprocedure('owner_private.income_guard(date,date)'), to_regprocedure('owner_private.income_rows(uuid[],date,date)')) and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']) and coalesce(has_function_privilege('authenticated', to_regprocedure('public.owner_income_summary(date,date)'), 'execute'), false) and coalesce(has_function_privilege('authenticated', to_regprocedure('public.owner_income_list(date,date,text,integer,integer)'), 'execute'), false) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid in (to_regprocedure('public.owner_income_summary(date,date)'), to_regprocedure('public.owner_income_list(date,date,text,integer,integer)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid in (to_regprocedure('owner_private.income_guard(date,date)'), to_regprocedure('owner_private.income_rows(uuid[],date,date)')) and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid in (to_regprocedure('public.owner_income_summary(date,date)'), to_regprocedure('public.owner_income_list(date,date,text,integer,integer)'), to_regprocedure('owner_private.income_guard(date,date)'), to_regprocedure('owner_private.income_rows(uuid[],date,date)')) and a.grantee = 0)
union all
select 'owner_income_breakdown (0243): STABLE, SECURITY DEFINER, search_path пусто; anon, service_role и PUBLIC не исполняют; owner_private.income_dims закрыта', to_regprocedure('public.owner_income_breakdown(date,date,date,date)') is not null, null, null,
       (select count(*) = 2 from pg_proc p where p.oid in (to_regprocedure('public.owner_income_breakdown(date,date,date,date)'), to_regprocedure('owner_private.income_dims(uuid[],date,date)')) and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']) and coalesce(has_function_privilege('authenticated', to_regprocedure('public.owner_income_breakdown(date,date,date,date)'), 'execute'), false) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'service_role']) r where p.oid = to_regprocedure('public.owner_income_breakdown(date,date,date,date)') and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p cross join unnest(array['anon', 'authenticated', 'service_role']) r where p.oid = to_regprocedure('owner_private.income_dims(uuid[],date,date)') and has_function_privilege(r, p.oid, 'execute')) and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid in (to_regprocedure('public.owner_income_breakdown(date,date,date,date)'), to_regprocedure('owner_private.income_dims(uuid[],date,date)')) and a.grantee = 0)
union all
select '0247 пачка 1: 26 функций (RLS-предикаты и anon) STABLE, SECURITY DEFINER, search_path пусто; authenticated исполняет все; гость (anon) только прежние 8', true, null, null,
       (select count(*) = 26 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible') and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute'))
       and (select coalesce(string_agg(p.proname, ', ' order by p.proname), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('camp_has_my_child', 'camp_location', 'camp_owns_participant', 'camp_public', 'camp_visible_to_parent', 'can_see_team', 'club_event_current_club', 'extra_place', 'group_location', 'group_rating', 'is_admin', 'is_any_coach', 'is_any_guardian', 'is_coach_of_club', 'is_coach_of_group', 'is_coach_of_player', 'is_coach_of_subscription', 'is_guardian_in_group', 'is_guardian_of', 'is_location_admin', 'is_match_staff', 'is_self_player', 'player_location', 'points_start', 'rsvp_is_invited_guardian', 'rsvp_match_visible') and has_function_privilege('anon', p.oid, 'execute')) = 'camp_public, group_rating, is_admin, is_coach_of_group, is_coach_of_player, is_coach_of_subscription, is_guardian_in_group, is_guardian_of'
order by ok, 1;
