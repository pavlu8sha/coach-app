-- 0350 (#1004): полный итог долгов для «Требует внимания», без ограничения числа строк HTTP-ответа.
-- Расчет и проверка доступа остаются в club_dues(); обертка не получает привилегий владельца.
begin;

create or replace function public.attention_debt_summary()
returns table (debtor_count bigint, debt_total numeric)
language sql stable security invoker set search_path = '' as $$
  select count(distinct d.player_id), round(coalesce(sum(d.debt), 0::numeric), 2)
  from public.club_dues() d
  where d.debt > 0;
$$;

revoke execute on function public.attention_debt_summary() from public, anon;
grant execute on function public.attention_debt_summary() to authenticated;

commit;
