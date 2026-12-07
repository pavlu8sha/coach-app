-- 0257: #269, шаг 2 (этап 2а). Учёт зарплат Owner: начислено, выплачено, остаток. Условия: docs/acceptance/owner-finance-269-salaries-2026-12-05.md (З1–З16).
-- Что создаётся:
--  * owner_private.salary_accruals и owner_private.salary_payments: закрытые таблицы (прав у public, anon, authenticated, service_role нет);
--  * внутренние функции owner_private.salary_known(), salary_staff_name(), salary_accrual_to_json(), salary_payment_to_json(), salary_totals():
--    известные имена, приведение имени, сериализация, расчёт сводки;
--  * публичные RPC (только authenticated, только активный Owner): owner_salary_staff, owner_salary_accrual_add, owner_salary_accrual_void,
--    owner_salary_payment_add, owner_salary_payment_void, owner_salary_summary, owner_salary_detail.
-- Сотрудник записывается именем, как в training_log.coach и match_staff.coach (реестра тренеров #910 ещё нет; второй справочник не заводим).
-- Чего нет: правки записей (ошибку исправляют отменой с причиной и новой записью), автоматических расчётов, ставок, закрытия периода,
--   записи в журнал расходов шага 1 (выплата сама расход клуба, отчёт шага 3 возьмёт её из salary_payments), динамического SQL, обработчиков исключений.
-- Все функции: SECURITY DEFINER, search_path = '' (пусто), объекты с квалификацией схемой, клуб только из реестра Owner (owner_private.expense_club()).
-- Журнал изменений: public.audit_log (entity = 'owner_salary_accrual', 'owner_salary_payment').

create table if not exists owner_private.salary_accruals (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  staff text not null check (char_length(staff) between 1 and 80 and staff = btrim(staff)),
  period date not null check (period = date_trunc('month', period)::date and period >= date '2020-01-01'),
  kind text not null check (kind in ('fixed', 'training', 'match', 'initiative', 'bonus', 'compensation', 'correction')),
  amount numeric(12,2) not null check (amount <> 0 and abs(amount) <= 10000000 and (amount > 0 or kind = 'correction')),
  basis text not null check (char_length(basis) between 1 and 500),
  created_by uuid references public.users(id),
  created_at timestamptz not null default clock_timestamp(),
  voided_at timestamptz,
  voided_by uuid references public.users(id),
  void_reason text check (void_reason is null or char_length(void_reason) between 1 and 500),
  constraint salary_accruals_void_check check ((voided_at is null and voided_by is null and void_reason is null) or (voided_at is not null and void_reason is not null))
);
create index if not exists salary_accruals_club_staff_idx on owner_private.salary_accruals (club_id, staff, period);
alter table owner_private.salary_accruals enable row level security;
revoke all on owner_private.salary_accruals from public, anon, authenticated, service_role;

create table if not exists owner_private.salary_payments (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  staff text not null check (char_length(staff) between 1 and 80 and staff = btrim(staff)),
  paid_on date not null check (paid_on >= date '2020-01-01'),
  amount numeric(12,2) not null check (amount > 0 and amount <= 10000000),
  method text not null check (method in ('Наличные', 'Перевод')),
  period date check (period is null or (period = date_trunc('month', period)::date and period >= date '2020-01-01')),
  comment text check (comment is null or char_length(comment) between 1 and 500),
  created_by uuid references public.users(id),
  created_at timestamptz not null default clock_timestamp(),
  voided_at timestamptz,
  voided_by uuid references public.users(id),
  void_reason text check (void_reason is null or char_length(void_reason) between 1 and 500),
  constraint salary_payments_void_check check ((voided_at is null and voided_by is null and void_reason is null) or (voided_at is not null and void_reason is not null))
);
create index if not exists salary_payments_club_staff_idx on owner_private.salary_payments (club_id, staff, paid_on);
alter table owner_private.salary_payments enable row level security;
revoke all on owner_private.salary_payments from public, anon, authenticated, service_role;

-- Известные имена клуба без дублей по регистру и лишним пробелам: прежние записи зарплат, журнал тренировок, штат матчей (роль «Тренер»).
-- norm: ключ сравнения; name: написание (первым берётся написание из записей зарплат, затем из журнала тренировок, затем из матчей).
create or replace function owner_private.salary_known(p_club uuid) returns table (norm text, name text)
language sql stable security definer set search_path = '' as $$
  select distinct on (s.norm) s.norm, s.name from (
    select lower(regexp_replace(btrim(a.staff), '\s+', ' ', 'g')) norm, regexp_replace(btrim(a.staff), '\s+', ' ', 'g') name, 0 prio
      from owner_private.salary_accruals a where a.club_id = p_club
    union all
    select lower(regexp_replace(btrim(y.staff), '\s+', ' ', 'g')), regexp_replace(btrim(y.staff), '\s+', ' ', 'g'), 0
      from owner_private.salary_payments y where y.club_id = p_club
    union all
    select lower(regexp_replace(btrim(t.coach), '\s+', ' ', 'g')), regexp_replace(btrim(t.coach), '\s+', ' ', 'g'), 1
      from public.training_log t where t.club_id = p_club and btrim(t.coach) <> ''
    union all
    select lower(regexp_replace(btrim(ms.coach), '\s+', ' ', 'g')), regexp_replace(btrim(ms.coach), '\s+', ' ', 'g'), 2
      from public.match_staff ms join public.matches m on m.id = ms.match_id where m.club_id = p_club and ms.role = 'Тренер' and btrim(ms.coach) <> ''
  ) s order by s.norm, s.prio, s.name
$$;

-- Имя для записи: лишние пробелы убраны; если такое имя уже известно клубу, берётся его написание.
create or replace function owner_private.salary_staff_name(p_club uuid, p_raw text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare nm text; known text;
begin
  nm := btrim(regexp_replace(coalesce(p_raw, ''), '\s+', ' ', 'g'));
  if char_length(nm) < 1 or char_length(nm) > 80 then raise exception 'bad staff' using errcode = '22023'; end if;
  select k.name into known from owner_private.salary_known(p_club) k where k.norm = lower(nm);
  return coalesce(known, nm);
end $$;

create or replace function owner_private.salary_accrual_to_json(a owner_private.salary_accruals) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'staff', a.staff, 'period', a.period, 'kind', a.kind, 'amount', a.amount, 'basis', a.basis,
    'created_at', a.created_at, 'voided', a.voided_at is not null, 'voided_at', a.voided_at, 'void_reason', a.void_reason)
$$;

create or replace function owner_private.salary_payment_to_json(y owner_private.salary_payments) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', y.id, 'staff', y.staff, 'paid_on', y.paid_on, 'amount', y.amount, 'method', y.method, 'period', y.period, 'comment', y.comment,
    'created_at', y.created_at, 'voided', y.voided_at is not null, 'voided_at', y.voided_at, 'void_reason', y.void_reason)
$$;

-- Сводка по сотруднику (p_staff null: по всем): начислено за месяцы [p_from, p_to], выплачено по дате в тех же месяцах, остаток накопленный на конец p_to.
-- Отменённые записи не учитываются. Один набор строк и для списка, и для итогов, и для детализации.
create or replace function owner_private.salary_totals(p_club uuid, p_staff text, p_from date, p_to date)
returns table (staff text, accrued numeric, paid numeric, balance numeric)
language sql stable security definer set search_path = '' as $$
  with a as (
    select x.staff, x.period, x.amount from owner_private.salary_accruals x
    where x.club_id = p_club and x.voided_at is null and x.period <= p_to and (p_staff is null or x.staff = p_staff)
  ), y as (
    select z.staff, z.paid_on, z.amount from owner_private.salary_payments z
    where z.club_id = p_club and z.voided_at is null and z.paid_on < (p_to + interval '1 month')::date and (p_staff is null or z.staff = p_staff)
  ), names as (
    select a.staff from a union select y.staff from y
  )
  select n.staff,
    coalesce((select sum(a.amount) from a where a.staff = n.staff and a.period >= p_from), 0)::numeric,
    coalesce((select sum(y.amount) from y where y.staff = n.staff and y.paid_on >= p_from), 0)::numeric,
    (coalesce((select sum(a.amount) from a where a.staff = n.staff), 0) - coalesce((select sum(y.amount) from y where y.staff = n.staff), 0))::numeric
  from names n
$$;

create or replace function owner_private.salary_check_months(p_from date, p_to date) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_from is null or p_to is null or p_from <> date_trunc('month', p_from)::date or p_to <> date_trunc('month', p_to)::date
     or p_from > p_to or p_to > (p_from + interval '36 months')::date or p_from < date '2020-01-01' then
    raise exception 'bad period' using errcode = '22023';
  end if;
end $$;

create or replace function public.owner_salary_staff() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid;
begin
  club := owner_private.expense_club();
  return coalesce((select jsonb_agg(k.name order by lower(k.name), k.name) from owner_private.salary_known(club) k), '[]'::jsonb);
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

create or replace function public.owner_salary_payment_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; why text; old owner_private.salary_payments; r owner_private.salary_payments;
begin
  club := owner_private.expense_club();
  why := btrim(coalesce(p_reason, ''));
  select * into old from owner_private.salary_payments y where y.id = p_id and y.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if old.voided_at is not null then raise exception 'already voided' using errcode = '22023'; end if;
  if char_length(why) < 1 or char_length(why) > 500 then raise exception 'bad reason' using errcode = '22023'; end if;
  update owner_private.salary_payments y set voided_at = now(), voided_by = public.current_user_id(), void_reason = why
    where y.id = p_id returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'owner_salary_payment.void', 'owner_salary_payment', r.id, to_jsonb(old), to_jsonb(r));
  return owner_private.salary_payment_to_json(r);
end $$;

-- Сводка по сотрудникам: строки с ненулевым начислено, выплачено или остатком; итог считается из тех же строк.
create or replace function public.owner_salary_summary(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; rows_json jsonb; tot jsonb;
begin
  club := owner_private.expense_club();
  perform owner_private.salary_check_months(p_from, p_to);
  select coalesce(jsonb_agg(jsonb_build_object('staff', t.staff, 'accrued', t.accrued, 'paid', t.paid, 'balance', t.balance) order by lower(t.staff), t.staff), '[]'::jsonb)
    into rows_json
    from owner_private.salary_totals(club, null, p_from, p_to) t where t.accrued <> 0 or t.paid <> 0 or t.balance <> 0;
  select jsonb_build_object('accrued', coalesce(sum((r ->> 'accrued')::numeric), 0), 'paid', coalesce(sum((r ->> 'paid')::numeric), 0), 'balance', coalesce(sum((r ->> 'balance')::numeric), 0))
    into tot from jsonb_array_elements(rows_json) r;
  return jsonb_build_object('from', p_from, 'to', p_to, 'rows', rows_json, 'totals', tot);
end $$;

-- Детализация сотрудника за период: записи с отменёнными и итоги (те же, что в сводке).
create or replace function public.owner_salary_detail(p_staff text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; nm text; t record;
begin
  club := owner_private.expense_club();
  perform owner_private.salary_check_months(p_from, p_to);
  nm := owner_private.salary_staff_name(club, p_staff);
  select coalesce(sum(x.accrued), 0) accrued, coalesce(sum(x.paid), 0) paid, coalesce(sum(x.balance), 0) balance
    into t from owner_private.salary_totals(club, nm, p_from, p_to) x;
  return jsonb_build_object('staff', nm, 'from', p_from, 'to', p_to,
    'accrued', t.accrued, 'paid', t.paid, 'balance', t.balance,
    'accruals', coalesce((select jsonb_agg(owner_private.salary_accrual_to_json(a) order by a.period, a.created_at, a.id)
      from owner_private.salary_accruals a where a.club_id = club and a.staff = nm and a.period between p_from and p_to), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(owner_private.salary_payment_to_json(y) order by y.paid_on, y.created_at, y.id)
      from owner_private.salary_payments y where y.club_id = club and y.staff = nm and y.paid_on >= p_from and y.paid_on < (p_to + interval '1 month')::date), '[]'::jsonb));
end $$;

revoke all on function owner_private.salary_known(uuid), owner_private.salary_staff_name(uuid, text),
  owner_private.salary_accrual_to_json(owner_private.salary_accruals), owner_private.salary_payment_to_json(owner_private.salary_payments),
  owner_private.salary_totals(uuid, text, date, date), owner_private.salary_check_months(date, date) from public, anon, authenticated, service_role;
revoke all on function public.owner_salary_staff(), public.owner_salary_accrual_add(text, date, text, numeric, text), public.owner_salary_accrual_void(uuid, text),
  public.owner_salary_payment_add(text, date, numeric, text, date, text), public.owner_salary_payment_void(uuid, text),
  public.owner_salary_summary(date, date), public.owner_salary_detail(text, date, date) from public, anon, authenticated, service_role;
grant execute on function public.owner_salary_staff(), public.owner_salary_accrual_add(text, date, text, numeric, text), public.owner_salary_accrual_void(uuid, text),
  public.owner_salary_payment_add(text, date, numeric, text, date, text), public.owner_salary_payment_void(uuid, text),
  public.owner_salary_summary(date, date), public.owner_salary_detail(text, date, date) to authenticated;
