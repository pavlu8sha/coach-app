-- #1519: подтверждение состояния долга семьи. Не меняет расчеты и старые RPC.
begin;
create or replace function public.parent_debt_status()
returns table(actor_id uuid, player_id uuid, status text)
language sql stable security definer set search_path = '' as $$
  with kids as materialized (
    select c.player_id, c.status = 'active' and exists (
      select 1 from public.club_settings s
      where s.club_id = p.club_id and s.key = 'parent_debt_enabled' and s.value = 'true'
    ) as visible
    from public.my_children() c
    join public.players p on p.id = c.player_id
  ), balances as materialized (
    select d.player_id, d.debt from public.parent_debts() d
    union all
    select d.player_id, d.debt from public.parent_dues_with_payment_status() d
  )
  select public.current_user_id(), k.player_id,
    case when k.visible is not true then 'unavailable'
         when exists (select 1 from balances b where b.player_id = k.player_id and b.debt > 0) then 'due'
         when exists (select 1 from balances b where b.player_id = k.player_id and b.debt is distinct from 0::numeric) then 'unavailable'
         else 'clear' end
  from kids k order by k.player_id
$$;
revoke execute on function public.parent_debt_status() from public, anon, service_role;
grant execute on function public.parent_debt_status() to authenticated;
commit;
