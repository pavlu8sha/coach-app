-- 0277: #269, Поступления: индивидуальные и дополнительные занятия по месяцу занятия (а не по дате платежа). Условия: docs/acceptance/owner-finance-269-income-services-2026-12-11.md (С1–С6).
-- Что создаётся: public.owner_income_services(p_month) (только authenticated, только активный Owner), только чтение.
-- Запись относится к месяцу по дате занятия (individual_sessions.starts_at, extra_sessions.starts_on); оплачено = сумма service_payments по занятию и игроку, независимо от даты платежа.
-- Деньги: только op payment/reversal/refund (как в общей модели доходов); opening_balance не считается (схема и так допускает его только для экипировки, 0188).
-- Клуб: через owner_private.income_guard (реестр Owner, 0242). Начислено: individual_bookings.amount; для доп. занятий extra_sessions.amount. Записи с нулевой суммой не считаются.
-- Чего нет: записи данных, динамического SQL, обработчиков исключений, изменения существующих функций и прав.
-- Функция: SECURITY DEFINER, STABLE, search_path = '' (пусто), объекты с квалификацией схемой.

create or replace function public.owner_income_services(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid[]; res jsonb; m_end date;
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month < date '2020-01-01'
     or p_month > (date_trunc('month', now() at time zone 'Asia/Tbilisi') + interval '1 month')::date then
    perform owner_private.income_guard(date '2020-01-01', date '2020-01-02');
    raise exception 'bad period' using errcode = '22023';
  end if;
  c := owner_private.income_guard(p_month, p_month);
  m_end := (p_month + interval '1 month')::date;
  with bk as (
    select 'individual'::text as kind, b.session_id as sid, b.player_id as pid, b.amount as due
      from public.individual_bookings b
      join public.individual_sessions s on s.id = b.session_id
      join public.players pl on pl.id = b.player_id
     where s.club_id = any (c) and pl.club_id = any (c) and b.amount > 0
       and s.starts_at >= p_month and s.starts_at < m_end
    union all
    select 'extra', b.session_id, b.player_id, s.amount
      from public.extra_bookings b
      join public.extra_sessions s on s.id = b.session_id
      join public.players pl on pl.id = b.player_id
     where s.club_id = any (c) and pl.club_id = any (c) and s.amount > 0
       and s.starts_on >= p_month and s.starts_on < m_end
  ), x as (
    select bk.kind, bk.due,
           coalesce((select sum(p.amount) from public.service_payments p
                      where p.kind = bk.kind and p.ref_id = bk.sid and p.player_id = bk.pid
                        and p.op in ('payment', 'reversal', 'refund')), 0) as paid
      from bk
  )
  select jsonb_build_object(
    'month', p_month,
    'individual', jsonb_build_object(
      'count', count(*) filter (where kind = 'individual'),
      'due_sum', coalesce(sum(due) filter (where kind = 'individual'), 0),
      'paid_sum', coalesce(sum(paid) filter (where kind = 'individual'), 0),
      'paid_count', count(*) filter (where kind = 'individual' and paid >= due),
      'partial_count', count(*) filter (where kind = 'individual' and paid > 0 and paid < due),
      'unpaid_count', count(*) filter (where kind = 'individual' and paid <= 0)),
    'extra', jsonb_build_object(
      'count', count(*) filter (where kind = 'extra'),
      'due_sum', coalesce(sum(due) filter (where kind = 'extra'), 0),
      'paid_sum', coalesce(sum(paid) filter (where kind = 'extra'), 0),
      'paid_count', count(*) filter (where kind = 'extra' and paid >= due),
      'partial_count', count(*) filter (where kind = 'extra' and paid > 0 and paid < due),
      'unpaid_count', count(*) filter (where kind = 'extra' and paid <= 0)),
    'paid_in_month_for_other_sum', coalesce((
      select sum(p.amount) from public.service_payments p
        join public.players pl on pl.id = p.player_id
       where pl.club_id = any (c) and p.kind in ('individual', 'extra') and p.paid_on >= p_month and p.paid_on < m_end
         and p.op in ('payment', 'reversal', 'refund')
         and not exists (select 1 from bk where bk.kind = p.kind and bk.sid = p.ref_id and bk.pid = p.player_id)), 0),
    'paid_for_month_outside_sum', coalesce((
      select sum(p.amount) from public.service_payments p
        join bk on bk.kind = p.kind and bk.sid = p.ref_id and bk.pid = p.player_id
       where p.op in ('payment', 'reversal', 'refund') and (p.paid_on < p_month or p.paid_on >= m_end)), 0))
  into res from x;
  return res;
end $$;

revoke all on function public.owner_income_services(date) from public, anon, authenticated, service_role;
grant execute on function public.owner_income_services(date) to authenticated;
