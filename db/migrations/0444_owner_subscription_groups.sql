-- 0444 (#1356, первый этап): кабинет владельца, абонементы одного месяца по группам: начислено, получено, осталось, с детализацией до платежей.
-- День и время считаются по часам клуба: сначала примените 0429 (public.club_tz()).
-- Условия: docs/acceptance/owner-subscription-groups-1356.md (Г1-Г8). Тесты: db/tests/rls_owner_subscription_groups_test.sql.
-- Группа берется из самого абонемента (subscriptions.group_id), а не текущая группа игрока. Не записана — отдельная строка без названия.
-- Счет тот же, что у карточки «За месяц абонемента» (0264): платеж относится к месяцу, за который внесен; закрытые вручную отдельно.
-- Филиал не выводится: в абонементе он не хранится (#1308). Только чтение, данные не меняются.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно. Откат: db/ops/rollback-0444-owner-subscription-groups.sql.
create or replace function public.owner_income_subscription_groups(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid[]; res jsonb;
begin
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month < date '2020-01-01'
     or p_month > (date_trunc('month', now() at time zone (select public.club_tz())) + interval '1 month')::date then
    perform owner_private.income_guard(date '2020-01-01', date '2020-01-02');
    raise exception 'bad period' using errcode = '22023';
  end if;
  c := owner_private.income_guard(p_month, p_month);
  with subs as (
    select s.id, s.group_id, pl.full_name, s.amount_due as due,
           (coalesce(s.written_off, false) or s.closed_kind is not null) as closed,
           coalesce(o.paid, 0) as paid, coalesce(o.ops, '[]'::jsonb) as ops
      from public.subscriptions s join public.players pl on pl.id = s.player_id
      left join lateral (
        select sum(p.amount) as paid,
               jsonb_agg(jsonb_build_object('id', p.id, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method) order by p.paid_on, p.id) as ops
          from public.payments p where p.player_id = s.player_id and p.pay_month = p_month) o on true
     where s.month = p_month and s.amount_due > 0 and pl.club_id = any (c)
  ), grp as (
    select x.group_id, gr.name,
           count(*) filter (where not x.closed) as cnt,
           coalesce(sum(x.due) filter (where not x.closed), 0) as due_sum,
           coalesce(sum(x.paid) filter (where not x.closed), 0) as paid_sum,
           coalesce(sum(greatest(x.due - x.paid, 0)) filter (where not x.closed), 0) as left_sum,
           coalesce(sum(greatest(x.paid - x.due, 0)) filter (where not x.closed), 0) as over_sum,
           count(*) filter (where x.closed) as closed_count,
           jsonb_agg(jsonb_build_object('id', x.id, 'player_name', x.full_name, 'due', x.due, 'paid', x.paid, 'closed', x.closed, 'ops', x.ops)
                     order by x.closed, (x.due - x.paid) desc, x.full_name, x.id) as rows_
      from subs x left join public.groups gr on gr.id = x.group_id
     group by x.group_id, gr.name
  )
  select jsonb_build_object('month', p_month,
    'count', coalesce(sum(cnt), 0), 'due_sum', coalesce(sum(due_sum), 0), 'paid_sum', coalesce(sum(paid_sum), 0),
    'left_sum', coalesce(sum(left_sum), 0), 'over_sum', coalesce(sum(over_sum), 0), 'closed_count', coalesce(sum(closed_count), 0),
    'groups', coalesce(jsonb_agg(jsonb_build_object('group_id', group_id, 'group_name', name, 'count', cnt, 'due_sum', due_sum, 'paid_sum', paid_sum,
      'left_sum', left_sum, 'over_sum', over_sum, 'closed_count', closed_count, 'rows', rows_) order by left_sum desc, name nulls last), '[]'::jsonb))
    into res from grp;
  return res;
end $$;
revoke execute on function public.owner_income_subscription_groups(date) from public, anon, service_role;
grant execute on function public.owner_income_subscription_groups(date) to authenticated;
