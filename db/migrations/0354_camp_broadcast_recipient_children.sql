-- 0354 (#969): в результате рассылки по сбору рядом с родителем видны его дети, чтобы различать родителей
-- с одинаковыми именами и понимать, по какому ребенку сообщение не дошло.
-- Дети: активные игроки клуба сбора, к которым у пользователя есть доступ родителя (parent_access_ok), и гостевые записи
-- этого сбора, которые он оформил сам. Состояние, причина и порядок строк прежние (0172); меняется только форма ответа.
-- Доступ прежний: только администратор (camp_assert_admin), anon и прочие роли не получают.
begin;

drop function if exists public.camp_broadcast_recipients(uuid);

create function public.camp_broadcast_recipients(bid uuid)
returns table (name text, state text, error text, children text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.camp_assert_admin();
  return query
    select public.camp_notify_name(u.display_name), coalesce(n.state, 'cleared'), left(n.last_error, 200),
           (select string_agg(k.child, ', ' order by k.child)
              from (select btrim(p.full_name) as child
                      from public.player_guardians g
                      join public.players p on p.id = g.player_id
                     where g.user_id = m.user_id and public.parent_access_ok(g.user_id, g.player_id)
                       and p.status = 'active' and p.club_id = c.club_id
                    union
                    select btrim(cp.guest_name)
                      from public.camp_participants cp
                     where cp.camp_id = b.camp_id and cp.owner_user_id = m.user_id
                       and cp.player_id is null and nullif(btrim(cp.guest_name), '') is not null) k
             where k.child <> '')
      from public.camp_broadcast_messages m
      join public.camp_broadcasts b on b.id = m.broadcast_id
      join public.camps c on c.id = b.camp_id
      left join public.notifications n on n.id = m.notification_id
      left join public.users u on u.id = m.user_id
     where m.broadcast_id = bid
     order by 1, m.user_id;
end $$;

revoke execute on function public.camp_broadcast_recipients(uuid) from public, anon, authenticated, service_role;
grant execute on function public.camp_broadcast_recipients(uuid) to authenticated;

commit;
