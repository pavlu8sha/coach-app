-- Откат 0259 (#269, шаг 2, этап 2б-2): убрать расчёт начислений из журнала.
-- ВНИМАНИЕ: откат стирает в начислениях источник, дату работы и применённую ставку (колонки удаляются). Сами начисления, ставки (0258) и зарплаты (0257) остаются.
-- Если после отката применить 0259 снова, прежние расчётные начисления будут без источника, и повторный расчёт задвоит их: перед повторным применением отмените их с причиной или не применяйте.
-- Перед откатом выгрузите данные: select * from owner_private.salary_accruals where source is not null;
-- Записи public.audit_log (action = 'owner_salary_accrual.calc') остаются.
-- Применять только владельцу БД, после решения владельца продукта. Все имена квалифицированы схемой.
begin;
drop function if exists public.owner_salary_calc_apply(date);
drop function if exists public.owner_salary_calc_preview(date);
drop function if exists owner_private.salary_calc_basis(text, date, text, numeric, date);
drop function if exists owner_private.salary_calc_rows(uuid, date);
drop function if exists owner_private.salary_calc_check_month(date);
drop index if exists owner_private.salary_accruals_source_uq;
alter table owner_private.salary_accruals drop constraint if exists salary_accruals_source_check;
alter table owner_private.salary_accruals drop column if exists rate_valid_from;
alter table owner_private.salary_accruals drop column if exists rate_amount;
alter table owner_private.salary_accruals drop column if exists work_date;
alter table owner_private.salary_accruals drop column if exists source_key;
alter table owner_private.salary_accruals drop column if exists source;
create or replace function owner_private.salary_accrual_to_json(a owner_private.salary_accruals) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'staff', a.staff, 'period', a.period, 'kind', a.kind, 'amount', a.amount, 'basis', a.basis,
    'created_at', a.created_at, 'voided', a.voided_at is not null, 'voided_at', a.voided_at, 'void_reason', a.void_reason)
$$;
revoke all on function owner_private.salary_accrual_to_json(owner_private.salary_accruals) from public, anon, authenticated, service_role;
commit;
