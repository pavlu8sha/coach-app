-- Откат 0265 (#269, шаг 2, этап 2в): убрать закрытие зарплатного периода.
-- ВНИМАНИЕ: откат стирает все снимки закрытых месяцев (таблица owner_private.salary_period_closes) и снова разрешает начислять в закрытые месяцы. Сами начисления, выплаты и ставки остаются.
-- Перед откатом выгрузите снимки: select * from owner_private.salary_period_closes;
-- Записи public.audit_log (action = 'owner_salary.close') остаются.
-- Функции начисления и расчёта возвращаются к версиям 0257 и 0259 (без проверки закрытого месяца).
-- Применять только владельцу БД, после решения владельца продукта. Все имена квалифицированы схемой.
begin;
drop function if exists public.owner_salary_close_detail(date);
drop function if exists public.owner_salary_closes();
drop function if exists public.owner_salary_close(date, boolean);
drop function if exists public.owner_salary_close_preview(date);
create or replace function public.owner_salary_accrual_add(p_staff text, p_period date, p_kind text, p_amount numeric, p_basis text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; nm text; amt numeric; why text; r owner_private.salary_accruals;
begin
  club := owner_private.expense_club();
  nm := owner_private.salary_staff_name(club, p_staff);
  if p_period is null or p_period <> date_trunc('month', p_period)::date or p_period < date '2020-01-01'
     or p_period > (date_trunc('month', now() at time zone 'Asia/Tbilisi') + interval '12 months')::date then
    raise exception 'bad period' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('fixed', 'training', 'match', 'initiative', 'bonus', 'compensation', 'correction') then
    raise exception 'bad kind' using errcode = '22023';
  end if;
  amt := round(p_amount, 2);
  if amt is null or amt = 0 or abs(amt) > 10000000 or (amt < 0 and p_kind <> 'correction') then
    raise exception 'bad amount' using errcode = '22023';
  end if;
  why := btrim(coalesce(p_basis, ''));
  if char_length(why) < 1 or char_length(why) > 500 then raise exception 'bad basis' using errcode = '22023'; end if;
  insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, created_by)
    values (club, nm, p_period, p_kind, amt, why, public.current_user_id()) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (public.current_user_id(), 'owner_salary_accrual.add', 'owner_salary_accrual', r.id, to_jsonb(r));
  return owner_private.salary_accrual_to_json(r);
end $$;
create or replace function public.owner_salary_accrual_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; why text; old owner_private.salary_accruals; r owner_private.salary_accruals;
begin
  club := owner_private.expense_club();
  why := btrim(coalesce(p_reason, ''));
  select * into old from owner_private.salary_accruals a where a.id = p_id and a.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if old.voided_at is not null then raise exception 'already voided' using errcode = '22023'; end if;
  if char_length(why) < 1 or char_length(why) > 500 then raise exception 'bad reason' using errcode = '22023'; end if;
  update owner_private.salary_accruals a set voided_at = now(), voided_by = public.current_user_id(), void_reason = why
    where a.id = p_id returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'owner_salary_accrual.void', 'owner_salary_accrual', r.id, to_jsonb(old), to_jsonb(r));
  return owner_private.salary_accrual_to_json(r);
end $$;
create or replace function public.owner_salary_calc_apply(p_month date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; n int; amt numeric;
begin
  club := owner_private.expense_club();
  perform owner_private.salary_calc_check_month(p_month);
  perform pg_advisory_xact_lock(hashtextextended('salary_calc:' || club::text || ':' || p_month::text, 0));
  with ins as (
    insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, created_by, source, source_key, work_date, rate_amount, rate_valid_from)
      select club, c.staff, p_month, c.source, c.rate_amount, owner_private.salary_calc_basis(c.source, c.work_date, c.title, c.rate_amount, c.rate_valid_from),
        public.current_user_id(), c.source, c.source_key, c.work_date, c.rate_amount, c.rate_valid_from
      from owner_private.salary_calc_rows(club, p_month) c where c.status = 'new'
      on conflict do nothing
      returning *
  ), aud as (
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      select public.current_user_id(), 'owner_salary_accrual.calc', 'owner_salary_accrual', i.id, to_jsonb(i) from ins i
      returning 1
  )
  select count(*), coalesce(sum(i.amount), 0) into n, amt from ins i;
  return jsonb_build_object('month', p_month, 'created', n, 'amount', amt);
end $$;
drop function if exists owner_private.salary_close_to_json(owner_private.salary_period_closes);
drop function if exists owner_private.salary_close_snapshot(uuid, date);
drop function if exists owner_private.salary_period_open(uuid, date);
drop function if exists owner_private.salary_close_check_month(date);
drop table if exists owner_private.salary_period_closes;
commit;
