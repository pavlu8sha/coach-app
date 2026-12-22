-- Откат 0240 (#269 PR-A): убрать контур Owner. Применять только владельцу БД, после решения владельца продукта.
-- Защита: откат отказывает, пока в реестре есть строки (назначения и их история не теряются молча). Если строки есть,
-- сначала сохраните их (select * from owner_private.grants) и решите судьбу истории; audit_log с записями 'owner_grant.*' остаётся.
-- Все имена квалифицированы схемой: одноимённый объект в pg_temp не должен подменить удаляемый.
begin;
-- Guard the same tables as 0351: no waiver layer can be installed while this rollback checks/drops.
do $waiver_guard$
begin
  if to_regclass('public.extra_bookings') is not null then
    lock table public.extra_bookings in access share mode nowait;
  end if;
  if to_regclass('public.own_visits') is not null then
    lock table public.own_visits in access share mode nowait;
  end if;
  if to_regclass('owner_private.extra_waivers') is not null
     or to_regclass('owner_private.own_visit_waivers') is not null
     or to_regclass('owner_private.service_waiver_audit') is not null
     or to_regprocedure('public.extra_waive(uuid,uuid,text,text)') is not null
     or to_regprocedure('public.own_visit_waive(uuid,uuid,text,text)') is not null
     or to_regprocedure('public.service_waive_state(text,uuid[],boolean,boolean)') is not null
     or to_regprocedure('public.service_waive_state(text,uuid[],boolean)') is not null then
    raise exception 'rollback 0240 refused: 0351 objects exist; resolve 0351 before continuing' using errcode = '55000';
  end if;
end $waiver_guard$;
do $$
begin
  if to_regclass('owner_private.grants') is not null and exists (select 1 from owner_private.grants) then
    raise exception 'rollback 0240 refused: owner_private.grants is not empty' using errcode = '55000';
  end if;
end $$;
do $$
begin
  if to_regprocedure('public.owner_income_summary(date,date)') is not null or to_regprocedure('public.owner_income_list(date,date,text,integer,integer)') is not null or to_regprocedure('public.owner_income_breakdown(date,date,date,date)') is not null then
    raise exception 'rollback 0240 refused: 0242/0243 objects exist, run db/ops/rollback-0243-owner-income-breakdown.sql and db/ops/rollback-0242-owner-income.sql first' using errcode = '55000';
  end if;
end $$;
drop function if exists public.owner_me();
drop schema if exists owner_private cascade;
commit;
