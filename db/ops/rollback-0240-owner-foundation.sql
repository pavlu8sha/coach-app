-- Откат 0240 (#269 PR-A): убрать контур Owner. Применять только владельцу БД, после решения владельца продукта.
-- Защита: откат отказывает, пока в реестре есть строки (назначения и их история не теряются молча). Если строки есть,
-- сначала сохраните их (select * from owner_private.grants) и решите судьбу истории; audit_log с записями 'owner_grant.*' остаётся.
-- Все имена квалифицированы схемой: одноимённый объект в pg_temp не должен подменить удаляемый.
begin;
do $$
begin
  if to_regclass('owner_private.grants') is not null and exists (select 1 from owner_private.grants) then
    raise exception 'rollback 0240 refused: owner_private.grants is not empty' using errcode = '55000';
  end if;
end $$;
do $$
begin
  if to_regprocedure('public.owner_income_summary(date,date)') is not null or to_regprocedure('public.owner_income_list(date,date,text,integer,integer)') is not null or to_regprocedure('public.owner_income_breakdown(date,date,date,date)') is not null then
    raise exception 'rollback 0240 refused: 0242/0245 objects exist, run db/ops/rollback-0245-owner-income-breakdown.sql and db/ops/rollback-0242-owner-income.sql first' using errcode = '55000';
  end if;
end $$;
drop function if exists public.owner_me();
drop schema if exists owner_private cascade;
commit;
