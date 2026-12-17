-- Откат 0293: booking_family_notice как в 0176, без кнопки «Записаться». Уже поставленные в очередь сообщения с кнопкой
-- остаются в notifications и будут отправлены с ней; нажатие обрабатывает бот, как и кнопку из меню записи.
begin;

CREATE OR REPLACE FUNCTION public.booking_family_notice(c uuid, direction text, nk text, ref uuid, pls uuid[], head text, tail text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record;
begin
  if c is null or not booking_notify_enabled(c) or coalesce(cardinality(pls), 0) = 0 then return; end if;
  for r in select g.user_id, string_agg(pl.full_name, ', ' order by pl.full_name) as names, array_agg(pl.id order by pl.full_name) as pids
             from player_guardians g join players pl on pl.id = g.player_id
            where g.player_id = any(pls) and parent_access_ok(g.user_id, g.player_id)
            group by g.user_id loop
    if ref is not null and not booking_notice_once(nk, ref, r.user_id) then continue; end if;
    if direction is null then perform enqueue_notification(r.user_id, nk, head || r.names || tail, r.pids);
    else perform enqueue_direction_notification(r.user_id, direction, nk, head || r.names || tail, r.pids); end if;
  end loop;
end $function$;

commit;
