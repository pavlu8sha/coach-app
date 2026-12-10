-- 0268: #652 AC-12. Одно сообщение админам на заказ нескольких детей. Условия: docs/acceptance/eq-652-ac12-family-order-2026-12-10.md.
-- Пересоздаётся только eq_notify_each_order() (0241). Один заказ: текст прежний. Пакет (заказы родителя с общими created_by и created_at):
-- сообщение отправляет заказ с наименьшим id, остальные молчат; в тексте состав по детям. Выключатель equipment.notify_each не меняется.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторный запуск безопасен.
create or replace function public.eq_notify_each_order() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid; body text; sib uuid[]; n int;
begin
  if new.source is distinct from 'parent' or not public.eq_notify_each_enabled(new.club_id) then return null; end if;
  select array_agg(o.id order by o.id) into sib from public.equipment_orders o
   where o.club_id = new.club_id and o.source = 'parent' and o.created_by is not distinct from new.created_by and o.created_at = new.created_at;
  n := coalesce(cardinality(sib), 0);
  if n > 1 then
    if new.id <> sib[1] then return null; end if;
    select string_agg(c.nm || ': ' || c.items, '; ' order by c.nm, c.pid) into body from (
      select p.full_name as nm, o.player_id as pid,
             (select string_agg(x.kit || coalesce(' ' || x.size, '') || ' × ' || x.qty::text, ', ' order by x.kit, (x.size is null), x.size)
                from (select l.kit, l.size, sum(l.quantity)::int as qty from public.equipment_order_lines l where l.order_id = o.id group by l.kit, l.size) x) as items
        from public.equipment_orders o join public.players p on p.id = o.player_id
       where o.id = any (sib)) c where c.items is not null;
    if body is null then return null; end if;
    body := 'Новый заказ экипировки (' || n::text || ' ' || case when n % 10 = 1 and n % 100 <> 11 then 'ребёнок' when n % 10 between 2 and 4 and n % 100 not between 12 and 14 then 'ребёнка' else 'детей' end || '): ' || body;
  else
    select string_agg(x.kit || coalesce(' ' || x.size, '') || ' × ' || x.qty::text, ', ' order by x.kit, (x.size is null), x.size) into body
      from (select l.kit, l.size, sum(l.quantity)::int as qty from public.equipment_order_lines l where l.order_id = new.id group by l.kit, l.size) x;
    if body is null then return null; end if;
    body := 'Новый заказ экипировки: ' || body;
  end if;
  for u in
    select x.id from public.users x
     where x.is_admin and x.notifications_enabled
       and (x.club_id = new.club_id or (x.club_id is null and (select count(*) from public.clubs) = 1))
     order by x.id
  loop
    perform public.enqueue_notification(u, 'eq_order', body);
  end loop;
  return null;
exception when others then
  raise warning 'eq_notify_each_order: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.eq_notify_each_order() from public, anon, authenticated, service_role;
