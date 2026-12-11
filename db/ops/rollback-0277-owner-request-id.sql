-- Откат 0277 (#1023): возвращает прежние функции без p_request (тела 0250, 0256, 0265, 0257, 0275) и удаляет уникальные индексы и колонки request_id.
-- Данные записей не затрагиваются; сохранённые ключи операций стираются (после отката повтор запроса снова создаст запись). Запускать целиком в SQL Editor.
-- Перед откатом экран приложения (отправляет p_request) нужно вернуть к версии без ключа, иначе его вызовы получат «функция не найдена».
begin;
drop function if exists public.owner_expense_add(uuid, date, numeric, text, text, text, uuid);
drop function if exists public.owner_expense_add_from_template(uuid, uuid, date, numeric, text, text, text, uuid);
drop function if exists public.owner_salary_accrual_add(text, date, text, numeric, text, uuid);
drop function if exists public.owner_salary_payment_add(text, date, numeric, text, date, text, uuid);
drop function if exists public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid, uuid);
create or replace function public.owner_expense_add(p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; v jsonb; r owner_private.expenses;
begin
  club := owner_private.expense_club();
  v := owner_private.expense_check(club, null, p_category, p_spent_on, p_amount, p_location, p_method, p_comment);
  insert into owner_private.expenses (club_id, category_id, spent_on, amount, location, method, comment, created_by)
    values (club, p_category, p_spent_on, (v ->> 'amount')::numeric, v ->> 'location', v ->> 'method', v ->> 'comment', public.current_user_id())
    returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (public.current_user_id(), 'owner_expense.add', 'owner_expense', r.id, to_jsonb(r));
  return owner_private.expense_to_json(r);
end $$;

create or replace function public.owner_expense_add_from_template(p_template uuid, p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; v jsonb; r owner_private.expenses;
begin
  club := owner_private.expense_club();
  if p_template is null or not exists (select 1 from owner_private.expense_templates t where t.id = p_template and t.club_id = club and t.archived_at is null) then
    raise exception 'bad template' using errcode = '22023';
  end if;
  v := owner_private.expense_check(club, null, p_category, p_spent_on, p_amount, p_location, p_method, p_comment);
  insert into owner_private.expenses (club_id, category_id, spent_on, amount, location, method, comment, created_by, template_id)
    values (club, p_category, p_spent_on, (v ->> 'amount')::numeric, v ->> 'location', v ->> 'method', v ->> 'comment', public.current_user_id(), p_template)
    returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (public.current_user_id(), 'owner_expense.add', 'owner_expense', r.id, to_jsonb(r));
  return owner_private.expense_to_json(r);
end $$;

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
  perform owner_private.salary_period_open(club, p_period);
  insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, created_by)
    values (club, nm, p_period, p_kind, amt, why, public.current_user_id()) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (public.current_user_id(), 'owner_salary_accrual.add', 'owner_salary_accrual', r.id, to_jsonb(r));
  return owner_private.salary_accrual_to_json(r);
end $$;

create or replace function public.owner_salary_payment_add(p_staff text, p_paid_on date, p_amount numeric, p_method text, p_period date, p_comment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; nm text; amt numeric; com text; r owner_private.salary_payments;
begin
  club := owner_private.expense_club();
  nm := owner_private.salary_staff_name(club, p_staff);
  if p_paid_on is null or p_paid_on < date '2020-01-01' or p_paid_on > (now() at time zone 'Asia/Tbilisi')::date + 31 then
    raise exception 'bad date' using errcode = '22023';
  end if;
  amt := round(p_amount, 2);
  if amt is null or amt <= 0 or amt > 10000000 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_method is null or p_method not in ('Наличные', 'Перевод') then raise exception 'bad method' using errcode = '22023'; end if;
  if p_period is not null and (p_period <> date_trunc('month', p_period)::date or p_period < date '2020-01-01') then
    raise exception 'bad period' using errcode = '22023';
  end if;
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  insert into owner_private.salary_payments (club_id, staff, paid_on, amount, method, period, comment, created_by)
    values (club, nm, p_paid_on, amt, p_method, p_period, com, public.current_user_id()) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (public.current_user_id(), 'owner_salary_payment.add', 'owner_salary_payment', r.id, to_jsonb(r));
  return owner_private.salary_payment_to_json(r);
end $$;

create or replace function public.owner_other_income_add(p_received_on date, p_amount numeric, p_source text, p_method text, p_comment text, p_kind text, p_target uuid, p_line uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; src text; met text; com text; r owner_private.other_income;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  if p_amount is null or round(p_amount, 2) <= 0 or round(p_amount, 2) > 10000000 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_received_on is null or p_received_on > (now() at time zone 'Asia/Tbilisi')::date or p_received_on < (now() at time zone 'Asia/Tbilisi')::date - 1830 then
    raise exception 'bad date' using errcode = '22023';
  end if;
  src := btrim(coalesce(p_source, ''));
  if char_length(src) < 1 or char_length(src) > 120 then raise exception 'bad source' using errcode = '22023'; end if;
  met := nullif(btrim(coalesce(p_method, '')), '');
  if met is not null and met not in ('Наличные', 'Перевод') then raise exception 'bad method' using errcode = '22023'; end if;
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  if (p_kind is null) <> (p_target is null) then raise exception 'bad target' using errcode = '22023'; end if;
  if p_kind is null and p_line is not null then raise exception 'bad line' using errcode = '22023'; end if;
  if p_kind is not null then perform owner_private.budget_target(club, p_kind, p_target); end if;
  perform owner_private.budget_income_line(club, p_kind, p_target, p_line);
  insert into owner_private.other_income (club_id, received_on, amount, source, method, comment, target_kind, target_id, line_id, created_by)
    values (club, p_received_on, round(p_amount, 2), src, met, com, p_kind, p_target, p_line, uid) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'owner_other_income.add', 'owner_other_income', r.id, to_jsonb(r));
  return owner_private.other_income_to_json(r);
end $$;

revoke all on function public.owner_expense_add(uuid, date, numeric, text, text, text),
  public.owner_expense_add_from_template(uuid, uuid, date, numeric, text, text, text),
  public.owner_salary_accrual_add(text, date, text, numeric, text),
  public.owner_salary_payment_add(text, date, numeric, text, date, text),
  public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.owner_expense_add(uuid, date, numeric, text, text, text),
  public.owner_expense_add_from_template(uuid, uuid, date, numeric, text, text, text),
  public.owner_salary_accrual_add(text, date, text, numeric, text),
  public.owner_salary_payment_add(text, date, numeric, text, date, text),
  public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid) to authenticated;
drop index if exists owner_private.expenses_request_uq;
drop index if exists owner_private.salary_accruals_request_uq;
drop index if exists owner_private.salary_payments_request_uq;
drop index if exists owner_private.other_income_request_uq;
alter table owner_private.expenses drop column if exists request_id;
alter table owner_private.salary_accruals drop column if exists request_id;
alter table owner_private.salary_payments drop column if exists request_id;
alter table owner_private.other_income drop column if exists request_id;
commit;
