-- 0260 (#652, этап 8): уведомления родителю о заказе экипировки (AC-11, AC-24). Условия: docs/acceptance/eq-652-stage8-parent-notifications-2026-12-06.md.
-- Новое (таблицы, права и существующие функции не меняются):
--  * eq_notify_parent_enabled(c): выключатель club_settings 'equipment.notify_parent' ('on', 'true', '1', 'да'; нет строки = выключено);
--  * eq_notify_parent_send(o, what, actor): сообщение опекунам ребёнка заказа через очередь (enqueue_notification с player_ids: подавление по согласию в очереди);
--  * триггер equipment_status_notify_parent на equipment_order_status_history: статусы accepted, sewing, ready, issued (создание заказа администратором само не сообщается);
--  * триггер equipment_events_notify_parent на equipment_order_events: cancel, restore, edit (отмена, восстановление, правка).
-- Не сообщается: свои действия родителя (автор действия исключён из получателей, второй опекун получает), заказы импорта, повтор того же статуса.
-- В тексте: имя ребёнка, событие, состав (позиция, размер, количество); без сумм, причин, примечаний, имён сотрудников и идентификаторов.
-- Сбой постановки в очередь (AC-24) перехватывается: операция сохраняется, пишется предупреждение.
-- Реальные сообщения не включаются этой миграцией: выключатель без строки равен «выключено», включает только Павел.
-- Функции SECURITY DEFINER: search_path = '' (пусто), все объекты public.*; у триггерных функций нет прав ни у одной роли. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторный запуск безопасен.

create or replace function public.eq_notify_parent_enabled(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select lower(btrim(value)) in ('on', 'true', '1', 'да') from public.club_settings where club_id = c and key = 'equipment.notify_parent' and scope = '' limit 1), false)
$$;
revoke execute on function public.eq_notify_parent_enabled(uuid) from public, anon, authenticated, service_role;

-- Постановка сообщений опекунам. what: готовая фраза о событии; actor: автор действия (ему сообщение не идёт); with_lines: добавить состав.
create or replace function public.eq_notify_parent_send(o uuid, what text, actor uuid, with_lines boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare eo public.equipment_orders; nm text; body text; lns text; u uuid;
begin
  select * into eo from public.equipment_orders where id = o;
  if not found or eo.source = 'import' or not public.eq_notify_parent_enabled(eo.club_id) then return; end if;
  select full_name into nm from public.players where id = eo.player_id;
  body := 'Экипировка: заказ' || coalesce(' для ' || nm, '') || ' ' || what || '.';
  if with_lines then
    select string_agg(x.kit || coalesce(' ' || nullif(btrim(x.size), ''), '') || case when x.qty > 1 then ' ×' || x.qty::text else '' end, ', ' order by x.kit, x.size)
      into lns
      from (select l.kit, l.size, sum(l.quantity)::int as qty from public.equipment_order_lines l where l.order_id = o group by l.kit, l.size) x;
    if lns is not null then body := body || ' Состав: ' || lns || '.'; end if;
  end if;
  for u in
    select g.user_id from public.player_guardians g
     where g.player_id = eo.player_id and g.user_id is distinct from actor
       and public.parent_access_ok(g.user_id, eo.player_id)
     order by g.user_id
  loop
    perform public.enqueue_notification(u, 'eq_order_parent', body, array[eo.player_id]);
  end loop;
end $$;
revoke execute on function public.eq_notify_parent_send(uuid, text, uuid, boolean) from public, anon, authenticated, service_role;

create or replace function public.eq_notify_parent_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare eo public.equipment_orders; prev text; what text;
begin
  if new.status not in ('accepted', 'sewing', 'ready', 'issued') then return null; end if;
  select * into eo from public.equipment_orders where id = new.order_id;
  if not found or eo.source = 'import' then return null; end if;
  select h.status into prev from public.equipment_order_status_history h where h.order_id = new.order_id and h.id < new.id order by h.id desc limit 1;
  if prev is not distinct from new.status then return null; end if; -- повтор того же статуса
  what := case new.status when 'accepted' then 'принят в заказ' when 'sewing' then 'передан в пошив' when 'ready' then 'готов к выдаче' else 'выдан' end;
  perform public.eq_notify_parent_send(new.order_id, what, new.changed_by, true);
  return null;
exception when others then
  raise warning 'eq_notify_parent_status: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.eq_notify_parent_status() from public, anon, authenticated, service_role;

create or replace function public.eq_notify_parent_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare by_parent boolean; what text;
begin
  if new.event not in ('cancel', 'restore', 'edit') then return null; end if;
  by_parent := coalesce(new.data->>'source', '') = 'parent';
  what := case new.event
            when 'cancel' then 'отменён ' || case when by_parent then 'родителем' else 'клубом' end
            when 'restore' then 'восстановлен'
            else 'изменён ' || case when by_parent then 'родителем' else 'клубом' end end;
  perform public.eq_notify_parent_send(new.order_id, what, new.created_by, true);
  return null;
exception when others then
  raise warning 'eq_notify_parent_event: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.eq_notify_parent_event() from public, anon, authenticated, service_role;

drop trigger if exists equipment_status_notify_parent on public.equipment_order_status_history;
create trigger equipment_status_notify_parent after insert on public.equipment_order_status_history
  for each row execute function public.eq_notify_parent_status();
drop trigger if exists equipment_events_notify_parent on public.equipment_order_events;
create trigger equipment_events_notify_parent after insert on public.equipment_order_events
  for each row execute function public.eq_notify_parent_event();
