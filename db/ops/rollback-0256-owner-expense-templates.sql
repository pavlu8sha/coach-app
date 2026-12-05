-- Откат 0256 (#269, шаг 1б): убрать шаблоны постоянных расходов Owner.
-- ВНИМАНИЕ: откат УНИЧТОЖАЕТ все шаблоны и отметку template_id у расходов (колонка удаляется). Сами расходы и категории остаются.
-- Перед откатом выгрузите данные: select * from owner_private.expense_templates; select id, template_id from owner_private.expenses where template_id is not null;
-- Записи public.audit_log остаются. Журнал расходов (0250), реестр владельцев (0240) и поступления (0242, 0243) не затрагиваются.
-- Применять только владельцу БД, после решения владельца продукта. Все имена квалифицированы схемой (одноимённый объект в pg_temp не подменит удаляемый).
begin;
drop function if exists public.owner_expense_add_from_template(uuid, uuid, date, numeric, text, text, text);
drop function if exists public.owner_expense_template_delete(uuid);
drop function if exists public.owner_expense_template_archive(uuid, boolean);
drop function if exists public.owner_expense_template_save(uuid, text, uuid, numeric, text, text, text);
drop function if exists public.owner_expense_templates(boolean);
-- Сериализация расхода возвращается к виду 0250 (без template_id) до удаления колонки.
create or replace function owner_private.expense_to_json(e owner_private.expenses) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', e.id, 'category_id', e.category_id,
    'category_name', (select c.name from owner_private.expense_categories c where c.id = e.category_id),
    'spent_on', e.spent_on, 'amount', e.amount, 'location', e.location, 'method', e.method, 'comment', e.comment,
    'created_at', e.created_at, 'updated_at', e.updated_at,
    'voided', e.voided_at is not null, 'voided_at', e.voided_at, 'void_reason', e.void_reason)
$$;
drop function if exists owner_private.expense_template_to_json(owner_private.expense_templates);
drop function if exists owner_private.expense_template_check(uuid, uuid, uuid, numeric, text, text, text);
alter table owner_private.expenses drop column if exists template_id;
drop table if exists owner_private.expense_templates;
commit;
