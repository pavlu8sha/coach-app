-- 0263: #269, Поступления: абонементы за месяц (по месяцу абонемента, а не по дате платежа). Условия: docs/acceptance/owner-finance-269-income-subs-2026-12-10.md (А1–А5).
-- Что создаётся: public.owner_income_subscriptions(p_month) (только authenticated, только активный Owner), только чтение.
-- Платёж относится к месяцу абонемента по payments.pay_month (0059), как в долгах. Клуб: через owner_private.income_guard (реестр Owner, 0242).
-- Чего нет: записи данных, динамического SQL, обработчиков исключений, изменения существующих функций и прав.
-- Функция: SECURITY DEFINER, STABLE, search_path = '' (пусто), объекты с квалификацией схемой.

create or replace function public.owner_income_subscriptions(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid[]; res jsonb;
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month < date '2020-01-01'
     or p_month > (date_trunc('month', now() at time zone 'Asia/Tbilisi') + interval '1 month')::date then
    perform owner_private.income_guard(date '2020-01-01', date '2020-01-02');
    raise exception 'bad period' using errcode = '22023';
  end if;
  c := owner_private.income_guard(p_month, p_month);
  with subs as (
    select s.id, s.player_id, s.amount_due,
           (coalesce(s.written_off, false) or s.closed_kind is not null) as closed,
           coalesce((select sum(p.amount) from public.payments p where p.player_id = s.player_id and p.pay_month = p_month), 0) as paid
      from public.subscriptions s join public.players pl on pl.id = s.player_id
     where s.month = p_month and s.amount_due > 0 and pl.club_id = any (c)
  )
  select jsonb_build_object(
    'month', p_month,
    'count', count(*) filter (where not closed),
    'due_sum', coalesce(sum(amount_due) filter (where not closed), 0),
    'paid_sum', coalesce(sum(paid) filter (where not closed), 0),
    'paid_count', count(*) filter (where not closed and paid >= amount_due),
    'partial_count', count(*) filter (where not closed and paid > 0 and paid < amount_due),
    'unpaid_count', count(*) filter (where not closed and paid <= 0),
    'closed_count', count(*) filter (where closed),
    'other_paid_sum', coalesce((select sum(p.amount) from public.payments p join public.players pl on pl.id = p.player_id
        where pl.club_id = any (c) and p.pay_month = p_month
          and not exists (select 1 from subs x where x.player_id = p.player_id)), 0),
    'paid_in_month_for_other_sum', coalesce((select sum(p.amount) from public.payments p join public.players pl on pl.id = p.player_id
        where pl.club_id = any (c) and p.paid_on >= p_month and p.paid_on < (p_month + interval '1 month')::date and p.pay_month <> p_month), 0),
    'paid_for_month_outside_sum', coalesce((select sum(p.amount) from public.payments p join public.players pl on pl.id = p.player_id
        where pl.club_id = any (c) and p.pay_month = p_month and (p.paid_on < p_month or p.paid_on >= (p_month + interval '1 month')::date)), 0))
  into res from subs;
  return res;
end $$;

revoke all on function public.owner_income_subscriptions(date) from public, anon, authenticated, service_role;
grant execute on function public.owner_income_subscriptions(date) to authenticated;
