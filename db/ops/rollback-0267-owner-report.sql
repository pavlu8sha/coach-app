-- Откат 0267 (#269, шаг 3): убрать отчёт «Итоги за период».
-- ВНИМАНИЕ: откат стирает отметку владельца «источники подтверждены полными» (таблица owner_private.report_sources); после повторного применения чистое движение снова скрыто.
-- Записи public.audit_log (action = 'owner_report.sources') остаются. Расходы, выплаты и поступления не затрагиваются.
-- Применять только владельцу БД, после решения владельца продукта. Все имена квалифицированы схемой.
begin;
drop function if exists public.owner_report_summary(date, date);
drop function if exists public.owner_report_set_complete(boolean);
drop table if exists owner_private.report_sources;
commit;
