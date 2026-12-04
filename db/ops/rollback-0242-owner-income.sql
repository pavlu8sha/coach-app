-- Откат 0242 (#269 PR-B): убрать функции подтверждённых поступлений Owner. Данных функции не содержат, откат ничего не теряет.
-- Реестр владельцев (0240) не затрагивается. Применять только владельцу БД, после решения владельца продукта.
-- Все имена квалифицированы схемой: одноимённый объект в pg_temp не должен подменить удаляемый.
begin;
do $$
begin
  if to_regprocedure('public.owner_income_breakdown(date,date,date,date)') is not null then
    raise exception 'rollback 0242 refused: 0245 objects exist, run db/ops/rollback-0245-owner-income-breakdown.sql first' using errcode = '55000';
  end if;
end $$;
drop function if exists public.owner_income_summary(date, date);
drop function if exists public.owner_income_list(date, date, text, int, int);
drop function if exists owner_private.income_guard(date, date);
drop function if exists owner_private.income_rows(uuid[], date, date);
commit;
