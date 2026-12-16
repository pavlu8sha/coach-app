-- #1153: дата оплаты для денежных операций; только сводка месяца относит абонемент к его pay_month.
create or replace function public.owner_income_month_summary(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  last_day date := (p_month + interval '1 month - 1 day')::date;
  clubs uuid[];
  cash jsonb;
  subs jsonb;
  cash_legacy integer;
  month_legacy integer;
begin
  clubs := owner_private.income_guard(p_month, last_day);
  if p_month <> date_trunc('month', p_month)::date then
    raise exception 'bad period' using errcode = '22023';
  end if;
  cash := public.owner_income_summary(p_month, last_day);
  select coalesce(jsonb_agg(j order by j->>'club_id', j->>'source'), '[]'::jsonb)
  into subs
  from (
    select e.j from jsonb_array_elements(cash->'sources') e(j) where e.j->>'source' <> 'subscription'
    union all
    select jsonb_build_object(
      'club_id', pl.club_id, 'source', 'subscription',
      'receipts_count', count(*) filter (where p.amount > 0),
      'receipts_sum', coalesce(sum(p.amount) filter (where p.amount > 0), 0),
      'reversals_count', count(*) filter (where p.amount < 0),
      'reversals_sum', coalesce(sum(p.amount) filter (where p.amount < 0), 0),
      'total_sum', sum(p.amount))
    from public.payments p join public.players pl on pl.id = p.player_id
    where p.pay_month = p_month and p.amount <> 0 and pl.club_id = any (clubs)
    group by pl.club_id
  ) rows;
  -- Корректируем также число старых строк, чтобы примечание относилось к сводке.
  select count(*) filter (where p.paid_on between p_month and last_day),
         count(*) filter (where p.pay_month = p_month)
    into cash_legacy, month_legacy
    from public.payments p join public.players pl on pl.id = p.player_id
   where pl.club_id = any (clubs) and p.amount <> 0 and p.recorded_at is null
     and (p.pay_month = p_month or p.paid_on between p_month and last_day);
  return cash || jsonb_build_object('sources', subs, 'legacy_without_recorded_at',
    (cash->>'legacy_without_recorded_at')::int - cash_legacy + month_legacy);
end $$;

revoke all on function public.owner_income_month_summary(date) from public, anon, authenticated, service_role;
grant execute on function public.owner_income_month_summary(date) to authenticated;
