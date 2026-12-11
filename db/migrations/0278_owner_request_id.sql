-- 0278: #1023. Идемпотентность ручных операций Owner: расход, расход из шаблона, начисление, выплата, прочее поступление.
-- Условия: docs/acceptance/owner-finance-1023-idempotency-2026-12-11.md (Р1–Р10). Тесты: db/tests/rls_owner_idempotency_test.sql, db/tests/concurrency_owner_idempotency.sh.
-- Что делает: пять RPC получают необязательный p_request uuid (default null). Колонка request_id и уникальный индекс (created_by, request_id) where request_id is not null
--  в owner_private.expenses, salary_accruals, salary_payments, other_income. Повтор с тем же ключом и теми же значениями возвращает первую запись с duplicate = true;
--  тот же ключ с другими значениями: 'request id reused' (22023); без ключа поведение прежнее (переходный период, Р9). Один и тот же ключ обрабатывается по очереди
--  (pg_advisory_xact_lock по автору и ключу), уникальный индекс держит инвариант. Поиск дубля идёт до проверок состояния (закрытый период, архивная категория),
--  чтобы повтор после закрытия периода возвращал первую запись; проверки значений выполняются при создании новой записи.
-- Переходный период (Р9): ключ необязателен, пока в club_settings нет значения 'on' для 'owner.require_request_id' (scope пустой). После выкладки экрана Павел включает его одним запросом
--  (db/ops/owner-require-request-id-1023.sql, откат: удалить строку), и вызов без ключа получает 'request id required' (22023). Функции при этом не переразвёртываются.
-- Старые сигнатуры (без p_request) удаляются, чтобы не было неоднозначности; вызов по старой схеме работает через default null.
-- Не меняется: тела правок и отмен, owner_salary_calc_apply (защищён source/source_key), исторические строки (request_id пуст), права (только authenticated, Owner внутри).
-- Откат: db/ops/rollback-0278-owner-request-id.sql.

alter table owner_private.expenses add column if not exists request_id uuid;
alter table owner_private.salary_accruals add column if not exists request_id uuid;
alter table owner_private.salary_payments add column if not exists request_id uuid;
alter table owner_private.other_income add column if not exists request_id uuid;
create unique index if not exists expenses_request_uq on owner_private.expenses (created_by, request_id) where request_id is not null;
create unique index if not exists salary_accruals_request_uq on owner_private.salary_accruals (created_by, request_id) where request_id is not null;
create unique index if not exists salary_payments_request_uq on owner_private.salary_payments (created_by, request_id) where request_id is not null;
create unique index if not exists other_income_request_uq on owner_private.other_income (created_by, request_id) where request_id is not null;

drop function if exists public.owner_expense_add(uuid, date, numeric, text, text, text);
drop function if exists public.owner_expense_add_from_template(uuid, uuid, date, numeric, text, text, text);
drop function if exists public.owner_salary_accrual_add(text, date, text, numeric, text);
drop function if exists public.owner_salary_payment_add(text, date, numeric, text, date, text);
drop function if exists public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid);

-- Расход (тело 0250 + ключ)
create or replace function public.owner_expense_add(p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text, p_request uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; v jsonb; r owner_private.expenses; ex owner_private.expenses;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  if p_request is null and exists (select 1 from public.club_settings cs where cs.club_id = club and cs.key = 'owner.require_request_id' and cs.scope = '' and cs.value = 'on') then
    raise exception 'request id required' using errcode = '22023';
  end if;
  if p_request is not null then
    perform pg_advisory_xact_lock(hashtextextended('owner_expense:' || uid::text || ':' || p_request::text, 0));
    select * into ex from owner_private.expenses e where e.created_by = uid and e.request_id = p_request;
    if found then
      if ex.club_id is distinct from club or ex.template_id is not null or ex.category_id is distinct from p_category or ex.spent_on is distinct from p_spent_on
         or ex.amount is distinct from round(p_amount, 2) or ex.location is distinct from nullif(btrim(coalesce(p_location, '')), '')
         or ex.method is distinct from nullif(btrim(coalesce(p_method, '')), '') or ex.comment is distinct from nullif(btrim(coalesce(p_comment, '')), '') then
        raise exception 'request id reused' using errcode = '22023';
      end if;
      return owner_private.expense_to_json(ex) || jsonb_build_object('duplicate', true);
    end if;
  end if;
  v := owner_private.expense_check(club, null, p_category, p_spent_on, p_amount, p_location, p_method, p_comment);
  insert into owner_private.expenses (club_id, category_id, spent_on, amount, location, method, comment, created_by, request_id)
    values (club, p_category, p_spent_on, (v ->> 'amount')::numeric, v ->> 'location', v ->> 'method', v ->> 'comment', uid, p_request)
    returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'owner_expense.add', 'owner_expense', r.id, to_jsonb(r));
  return owner_private.expense_to_json(r) || jsonb_build_object('duplicate', false);
end $$;

-- Расход из шаблона (тело 0256 + ключ; ключ общий с обычным расходом, различие по template_id)
create or replace function public.owner_expense_add_from_template(p_template uuid, p_category uuid, p_spent_on date, p_amount numeric, p_location text, p_method text, p_comment text, p_request uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; v jsonb; r owner_private.expenses; ex owner_private.expenses;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  if p_request is null and exists (select 1 from public.club_settings cs where cs.club_id = club and cs.key = 'owner.require_request_id' and cs.scope = '' and cs.value = 'on') then
    raise exception 'request id required' using errcode = '22023';
  end if;
  if p_request is not null then
    perform pg_advisory_xact_lock(hashtextextended('owner_expense:' || uid::text || ':' || p_request::text, 0));
    select * into ex from owner_private.expenses e where e.created_by = uid and e.request_id = p_request;
    if found then
      if ex.club_id is distinct from club or ex.template_id is distinct from p_template or ex.category_id is distinct from p_category or ex.spent_on is distinct from p_spent_on
         or ex.amount is distinct from round(p_amount, 2) or ex.location is distinct from nullif(btrim(coalesce(p_location, '')), '')
         or ex.method is distinct from nullif(btrim(coalesce(p_method, '')), '') or ex.comment is distinct from nullif(btrim(coalesce(p_comment, '')), '') then
        raise exception 'request id reused' using errcode = '22023';
      end if;
      return owner_private.expense_to_json(ex) || jsonb_build_object('duplicate', true);
    end if;
  end if;
  if p_template is null or not exists (select 1 from owner_private.expense_templates t where t.id = p_template and t.club_id = club and t.archived_at is null) then
    raise exception 'bad template' using errcode = '22023';
  end if;
  v := owner_private.expense_check(club, null, p_category, p_spent_on, p_amount, p_location, p_method, p_comment);
  insert into owner_private.expenses (club_id, category_id, spent_on, amount, location, method, comment, created_by, template_id, request_id)
    values (club, p_category, p_spent_on, (v ->> 'amount')::numeric, v ->> 'location', v ->> 'method', v ->> 'comment', uid, p_template, p_request)
    returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'owner_expense.add', 'owner_expense', r.id, to_jsonb(r));
  return owner_private.expense_to_json(r) || jsonb_build_object('duplicate', false);
end $$;

-- Начисление (тело 0265 + ключ)
create or replace function public.owner_salary_accrual_add(p_staff text, p_period date, p_kind text, p_amount numeric, p_basis text, p_request uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; nm text; amt numeric; why text; r owner_private.salary_accruals; ex owner_private.salary_accruals;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  if p_request is null and exists (select 1 from public.club_settings cs where cs.club_id = club and cs.key = 'owner.require_request_id' and cs.scope = '' and cs.value = 'on') then
    raise exception 'request id required' using errcode = '22023';
  end if;
  nm := owner_private.salary_staff_name(club, p_staff);
  amt := round(p_amount, 2);
  why := btrim(coalesce(p_basis, ''));
  if p_request is not null then
    perform pg_advisory_xact_lock(hashtextextended('owner_salary_accrual:' || uid::text || ':' || p_request::text, 0));
    select * into ex from owner_private.salary_accruals a where a.created_by = uid and a.request_id = p_request;
    if found then
      if ex.club_id is distinct from club or lower(ex.staff) is distinct from lower(nm) or ex.period is distinct from p_period or ex.kind is distinct from p_kind
         or ex.amount is distinct from amt or ex.basis is distinct from why then
        raise exception 'request id reused' using errcode = '22023';
      end if;
      return owner_private.salary_accrual_to_json(ex) || jsonb_build_object('duplicate', true);
    end if;
  end if;
  if p_period is null or p_period <> date_trunc('month', p_period)::date or p_period < date '2020-01-01'
     or p_period > (date_trunc('month', now() at time zone 'Asia/Tbilisi') + interval '12 months')::date then
    raise exception 'bad period' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('fixed', 'training', 'match', 'initiative', 'bonus', 'compensation', 'correction') then
    raise exception 'bad kind' using errcode = '22023';
  end if;
  if amt is null or amt = 0 or abs(amt) > 10000000 or (amt < 0 and p_kind <> 'correction') then
    raise exception 'bad amount' using errcode = '22023';
  end if;
  if char_length(why) < 1 or char_length(why) > 500 then raise exception 'bad basis' using errcode = '22023'; end if;
  perform owner_private.salary_period_open(club, p_period);
  insert into owner_private.salary_accruals (club_id, staff, period, kind, amount, basis, created_by, request_id)
    values (club, nm, p_period, p_kind, amt, why, uid, p_request) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (uid, 'owner_salary_accrual.add', 'owner_salary_accrual', r.id, to_jsonb(r));
  return owner_private.salary_accrual_to_json(r) || jsonb_build_object('duplicate', false);
end $$;

-- Выплата (тело 0257 + ключ)
create or replace function public.owner_salary_payment_add(p_staff text, p_paid_on date, p_amount numeric, p_method text, p_period date, p_comment text, p_request uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; nm text; amt numeric; com text; r owner_private.salary_payments; ex owner_private.salary_payments;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  if p_request is null and exists (select 1 from public.club_settings cs where cs.club_id = club and cs.key = 'owner.require_request_id' and cs.scope = '' and cs.value = 'on') then
    raise exception 'request id required' using errcode = '22023';
  end if;
  nm := owner_private.salary_staff_name(club, p_staff);
  amt := round(p_amount, 2);
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if p_request is not null then
    perform pg_advisory_xact_lock(hashtextextended('owner_salary_payment:' || uid::text || ':' || p_request::text, 0));
    select * into ex from owner_private.salary_payments y where y.created_by = uid and y.request_id = p_request;
    if found then
      if ex.club_id is distinct from club or lower(ex.staff) is distinct from lower(nm) or ex.paid_on is distinct from p_paid_on or ex.amount is distinct from amt
         or ex.method is distinct from p_method or ex.period is distinct from p_period or ex.comment is distinct from com then
        raise exception 'request id reused' using errcode = '22023';
      end if;
      return owner_private.salary_payment_to_json(ex) || jsonb_build_object('duplicate', true);
    end if;
  end if;
  if p_paid_on is null or p_paid_on < date '2020-01-01' or p_paid_on > (now() at time zone 'Asia/Tbilisi')::date + 31 then
    raise exception 'bad date' using errcode = '22023';
  end if;
  if amt is null or amt <= 0 or amt > 10000000 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_method is null or p_method not in ('Наличные', 'Перевод') then raise exception 'bad method' using errcode = '22023'; end if;
  if p_period is not null and (p_period <> date_trunc('month', p_period)::date or p_period < date '2020-01-01') then
    raise exception 'bad period' using errcode = '22023';
  end if;
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  insert into owner_private.salary_payments (club_id, staff, paid_on, amount, method, period, comment, created_by, request_id)
    values (club, nm, p_paid_on, amt, p_method, p_period, com, uid, p_request) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (uid, 'owner_salary_payment.add', 'owner_salary_payment', r.id, to_jsonb(r));
  return owner_private.salary_payment_to_json(r) || jsonb_build_object('duplicate', false);
end $$;

-- Прочее поступление (тело 0275 + ключ)
create or replace function public.owner_other_income_add(p_received_on date, p_amount numeric, p_source text, p_method text, p_comment text, p_kind text, p_target uuid, p_line uuid, p_request uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; uid uuid; src text; met text; com text; r owner_private.other_income; ex owner_private.other_income;
begin
  club := owner_private.expense_club();
  uid := public.current_user_id();
  if p_request is null and exists (select 1 from public.club_settings cs where cs.club_id = club and cs.key = 'owner.require_request_id' and cs.scope = '' and cs.value = 'on') then
    raise exception 'request id required' using errcode = '22023';
  end if;
  src := btrim(coalesce(p_source, ''));
  met := nullif(btrim(coalesce(p_method, '')), '');
  com := nullif(btrim(coalesce(p_comment, '')), '');
  if p_request is not null then
    perform pg_advisory_xact_lock(hashtextextended('owner_other_income:' || uid::text || ':' || p_request::text, 0));
    select * into ex from owner_private.other_income o where o.created_by = uid and o.request_id = p_request;
    if found then
      if ex.club_id is distinct from club or ex.received_on is distinct from p_received_on or ex.amount is distinct from round(p_amount, 2) or ex.source is distinct from src
         or ex.method is distinct from met or ex.comment is distinct from com or ex.target_kind is distinct from p_kind or ex.target_id is distinct from p_target
         or ex.line_id is distinct from p_line then
        raise exception 'request id reused' using errcode = '22023';
      end if;
      return owner_private.other_income_to_json(ex) || jsonb_build_object('duplicate', true);
    end if;
  end if;
  if p_amount is null or round(p_amount, 2) <= 0 or round(p_amount, 2) > 10000000 then raise exception 'bad amount' using errcode = '22023'; end if;
  if p_received_on is null or p_received_on > (now() at time zone 'Asia/Tbilisi')::date or p_received_on < (now() at time zone 'Asia/Tbilisi')::date - 1830 then
    raise exception 'bad date' using errcode = '22023';
  end if;
  if char_length(src) < 1 or char_length(src) > 120 then raise exception 'bad source' using errcode = '22023'; end if;
  if met is not null and met not in ('Наличные', 'Перевод') then raise exception 'bad method' using errcode = '22023'; end if;
  if com is not null and char_length(com) > 500 then raise exception 'bad comment' using errcode = '22023'; end if;
  if (p_kind is null) <> (p_target is null) then raise exception 'bad target' using errcode = '22023'; end if;
  if p_kind is null and p_line is not null then raise exception 'bad line' using errcode = '22023'; end if;
  if p_kind is not null then perform owner_private.budget_target(club, p_kind, p_target); end if;
  perform owner_private.budget_income_line(club, p_kind, p_target, p_line);
  insert into owner_private.other_income (club_id, received_on, amount, source, method, comment, target_kind, target_id, line_id, created_by, request_id)
    values (club, p_received_on, round(p_amount, 2), src, met, com, p_kind, p_target, p_line, uid, p_request) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after) values (uid, 'owner_other_income.add', 'owner_other_income', r.id, to_jsonb(r));
  return owner_private.other_income_to_json(r) || jsonb_build_object('duplicate', false);
end $$;

-- Права: только authenticated (Owner проверяется внутри), явные REVOKE; повторный запуск безопасен.
revoke all on function public.owner_expense_add(uuid, date, numeric, text, text, text, uuid),
  public.owner_expense_add_from_template(uuid, uuid, date, numeric, text, text, text, uuid),
  public.owner_salary_accrual_add(text, date, text, numeric, text, uuid),
  public.owner_salary_payment_add(text, date, numeric, text, date, text, uuid),
  public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.owner_expense_add(uuid, date, numeric, text, text, text, uuid),
  public.owner_expense_add_from_template(uuid, uuid, date, numeric, text, text, text, uuid),
  public.owner_salary_accrual_add(text, date, text, numeric, text, uuid),
  public.owner_salary_payment_add(text, date, numeric, text, date, text, uuid),
  public.owner_other_income_add(date, numeric, text, text, text, text, uuid, uuid, uuid) to authenticated;
