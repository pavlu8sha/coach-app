-- 0258: #269, шаг 2 (этап 2б-1). Ставки оплаты Owner с датой действия. Условия: docs/acceptance/owner-finance-269-salary-rates-2026-12-05.md (Б1–Б7).
-- Что создаётся:
--  * owner_private.pay_rates: закрытая таблица (прав у public, anon, authenticated, service_role нет);
--  * owner_private.pay_rate_on(club, staff, kind, date): ставка на дату работы (для расчёта этапа 2б-2);
--  * публичные RPC (только authenticated, только активный Owner): owner_pay_rate_add, owner_pay_rate_void, owner_pay_rates.
-- Сотрудник записывается именем, как в 2а (owner_private.salary_staff_name). Расчёта сумм нет, подтверждения работы нет:
--   фактом работы будет проведённая тренировка и тренер матча из журнала (этап 2б-2).
-- Записи не правятся и не удаляются: новая версия с более поздней датой, ошибочную отменяют с причиной.
-- Все функции: SECURITY DEFINER, search_path = '' (пусто), объекты с квалификацией схемой, клуб только из реестра Owner (owner_private.expense_club()).
-- Журнал изменений: public.audit_log (entity = 'pay_rate').

create table if not exists owner_private.pay_rates (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete restrict,
  staff text not null check (char_length(staff) between 1 and 80 and staff = btrim(staff)),
  kind text not null check (kind in ('training', 'match')),
  amount numeric(12,2) not null check (amount > 0 and amount <= 100000),
  valid_from date not null check (valid_from >= date '2020-01-01'),
  created_by uuid references public.users(id),
  created_at timestamptz not null default clock_timestamp(),
  voided_at timestamptz,
  voided_by uuid references public.users(id),
  void_reason text check (void_reason is null or char_length(void_reason) between 1 and 500),
  constraint pay_rates_void_check check ((voided_at is null and voided_by is null and void_reason is null) or (voided_at is not null and void_reason is not null))
);
create unique index if not exists pay_rates_active_uq on owner_private.pay_rates (club_id, staff, kind, valid_from) where voided_at is null;
alter table owner_private.pay_rates enable row level security;
revoke all on owner_private.pay_rates from public, anon, authenticated, service_role;

create or replace function owner_private.pay_rate_on(p_club uuid, p_staff text, p_kind text, p_date date) returns numeric
language sql stable security definer set search_path = '' as $$
  select r.amount from owner_private.pay_rates r
  where r.club_id = p_club and r.staff = p_staff and r.kind = p_kind and r.voided_at is null and r.valid_from <= p_date
  order by r.valid_from desc, r.created_at desc limit 1
$$;

create or replace function owner_private.pay_rate_to_json(r owner_private.pay_rates, p_current boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'staff', r.staff, 'kind', r.kind, 'amount', r.amount, 'valid_from', r.valid_from,
    'created_at', r.created_at, 'voided', r.voided_at is not null, 'voided_at', r.voided_at, 'void_reason', r.void_reason, 'current', p_current)
$$;

create or replace function public.owner_pay_rate_add(p_staff text, p_kind text, p_amount numeric, p_valid_from date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; nm text; amt numeric; today date; r owner_private.pay_rates;
begin
  club := owner_private.expense_club();
  nm := owner_private.salary_staff_name(club, p_staff);
  if p_kind is null or p_kind not in ('training', 'match') then raise exception 'bad kind' using errcode = '22023'; end if;
  amt := round(p_amount, 2);
  if amt is null or amt <= 0 or amt > 100000 then raise exception 'bad amount' using errcode = '22023'; end if;
  today := (now() at time zone 'Asia/Tbilisi')::date;
  if p_valid_from is null or p_valid_from < date '2020-01-01' or p_valid_from > today + 366 then
    raise exception 'bad date' using errcode = '22023';
  end if;
  if exists (select 1 from owner_private.pay_rates x where x.club_id = club and x.staff = nm and x.kind = p_kind and x.valid_from = p_valid_from and x.voided_at is null) then
    raise exception 'duplicate' using errcode = '22023';
  end if;
  insert into owner_private.pay_rates (club_id, staff, kind, amount, valid_from, created_by)
    values (club, nm, p_kind, amt, p_valid_from, public.current_user_id()) returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (public.current_user_id(), 'owner_pay_rate.add', 'pay_rate', r.id, to_jsonb(r));
  return owner_private.pay_rate_to_json(r, false);
end $$;

create or replace function public.owner_pay_rate_void(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid; why text; old owner_private.pay_rates; r owner_private.pay_rates;
begin
  club := owner_private.expense_club();
  why := btrim(coalesce(p_reason, ''));
  select * into old from owner_private.pay_rates x where x.id = p_id and x.club_id = club for update;
  if not found then raise exception 'not found' using errcode = '22023'; end if;
  if old.voided_at is not null then raise exception 'already voided' using errcode = '22023'; end if;
  if char_length(why) < 1 or char_length(why) > 500 then raise exception 'bad reason' using errcode = '22023'; end if;
  update owner_private.pay_rates x set voided_at = now(), voided_by = public.current_user_id(), void_reason = why
    where x.id = p_id returning * into r;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'owner_pay_rate.void', 'pay_rate', r.id, to_jsonb(old), to_jsonb(r));
  return owner_private.pay_rate_to_json(r, false);
end $$;

-- Все версии клуба, с отменёнными; у пары «сотрудник, вид» помечена версия, действующая сегодня (Тбилиси).
create or replace function public.owner_pay_rates() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid; today date;
begin
  club := owner_private.expense_club();
  today := (now() at time zone 'Asia/Tbilisi')::date;
  return coalesce((
    select jsonb_agg(owner_private.pay_rate_to_json(r, r.voided_at is null and r.valid_from = (
        select max(y.valid_from) from owner_private.pay_rates y
        where y.club_id = r.club_id and y.staff = r.staff and y.kind = r.kind and y.voided_at is null and y.valid_from <= today))
      order by lower(r.staff), r.staff, r.kind, r.valid_from desc, r.created_at desc)
    from owner_private.pay_rates r where r.club_id = club), '[]'::jsonb);
end $$;

revoke all on function owner_private.pay_rate_on(uuid, text, text, date), owner_private.pay_rate_to_json(owner_private.pay_rates, boolean) from public, anon, authenticated, service_role;
revoke all on function public.owner_pay_rate_add(text, text, numeric, date), public.owner_pay_rate_void(uuid, text), public.owner_pay_rates() from public, anon, authenticated, service_role;
grant execute on function public.owner_pay_rate_add(text, text, numeric, date), public.owner_pay_rate_void(uuid, text), public.owner_pay_rates() to authenticated;
