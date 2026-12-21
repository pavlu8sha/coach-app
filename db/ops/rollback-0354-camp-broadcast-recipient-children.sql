-- Откат 0354 (#969): возвращает camp_broadcast_recipients в форме 0172 (имя, состояние, причина), без детей.
-- Данные не меняются. Перед откатом выложить веб без колонки детей или оставить текущий: экран без нее показывает только имя.
begin;

drop function if exists public.camp_broadcast_recipients(uuid);

create function public.camp_broadcast_recipients(bid uuid)
returns table (name text, state text, error text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform camp_assert_admin();
  return query
    select camp_notify_name(u.display_name), coalesce(n.state, 'cleared'), left(n.last_error, 200)
      from camp_broadcast_messages m
      left join notifications n on n.id = m.notification_id
      left join users u on u.id = m.user_id
     where m.broadcast_id = bid
     order by 1, m.user_id;
end $$;

revoke execute on function public.camp_broadcast_recipients(uuid) from public, anon, authenticated, service_role;
grant execute on function public.camp_broadcast_recipients(uuid) to authenticated;

commit;
