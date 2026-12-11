-- Откат 0269 (#269, шаг 4а): убрать бюджеты мероприятий и сборов и привязки расходов.
-- ВНИМАНИЕ: откат стирает строки бюджета и связи «расход — мероприятие/сбор» (owner_private.event_budget_lines, owner_private.expense_targets). Перед откатом выгрузить.
-- Сами расходы журнала, платежи и записи public.audit_log (action 'owner_budget.%') остаются.
-- Применять только владельцу БД, после решения владельца продукта. Все имена квалифицированы схемой.
begin;
drop function if exists public.owner_event_budget(text, uuid);
drop function if exists public.owner_budget_expense_candidates(date, date);
drop function if exists public.owner_event_expense_add(text, uuid, uuid, uuid, date, numeric, text, text, text);
drop function if exists public.owner_expense_unlink(uuid);
drop function if exists public.owner_expense_link(uuid, text, uuid, uuid);
drop function if exists public.owner_budget_line_archive(uuid, boolean);
drop function if exists public.owner_budget_line_save(text, uuid, uuid, text, text, numeric);
drop function if exists owner_private.budget_line_for_expense(uuid, text, uuid, uuid, uuid);
drop function if exists owner_private.budget_target(uuid, text, uuid);
drop table if exists owner_private.expense_targets;
drop table if exists owner_private.event_budget_lines;
commit;
