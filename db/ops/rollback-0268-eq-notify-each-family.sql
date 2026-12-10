-- Откат 0268: возвращает eq_notify_each_order() к телу из 0241 (сообщение на каждый заказ). Триггер и выключатель не меняются.
create or replace function public.eq_notify_each_order() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid; body text;
begin
  if new.source is distinct from 'parent' or not public.eq_notify_each_enabled(new.club_id) then return null; end if;
  select string_agg(x.kit || coalesce(' ' || x.size, '') || ' × ' || x.qty::text, ', ' order by x.kit, (x.size is null), x.size) into body
    from (select l.kit, l.size, sum(l.quantity)::int as qty from public.equipment_order_lines l where l.order_id = new.id group by l.kit, l.size) x;
  if body is null then return null; end if;
  for u in
    select x.id from public.users x
     where x.is_admin and x.notifications_enabled
       and (x.club_id = new.club_id or (x.club_id is null and (select count(*) from public.clubs) = 1))
     order by x.id
  loop
    perform public.enqueue_notification(u, 'eq_order', 'Новый заказ экипировки: ' || body);
  end loop;
  return null;
exception when others then
  raise warning 'eq_notify_each_order: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.eq_notify_each_order() from public, anon, authenticated, service_role;
