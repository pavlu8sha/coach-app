-- 0246: сводка о заказах экипировки считает и заказы, созданные администратором (решение владельца 04.12).
-- Было (0241): в сводку шли только заказы родителей (source = 'parent'). Стало: все не отменённые заказы клуба, ещё не вошедшие в сводку.
-- Заказы администратора, созданные после 0241 и до этой миграции, ещё не помечены и войдут в первую сводку; более старые помечены учтёнными при 0241.
-- Мгновенное сообщение (выключено) остаётся только для заказов родителей. Остальное тело функции без изменений.
-- Откат: db/ops/rollback-0246-eq-digest-admin-orders.sql.
create or replace function public.eq_digest_run() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c uuid; ids uuid[]; recips uuid[]; n int := 0; u uuid; r record;
  total int; ords int; cur_kit text; chunk text; acc text; rest int; cut boolean; body text;
begin
  for c in select id from public.clubs order by id loop
    if not public.eq_digest_enabled(c) then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended('eq_digest:' || c::text, 0));
    -- Получатели определяются ДО того, как заказы помечаются: нет получателей (нет админов или у всех отключены уведомления) — заказы остаются непомеченными
    -- и попадут в сводку после появления получателя. Строки получателей блокируются (for share): отключить уведомления между проверкой и постановкой нельзя.
    select array_agg(rc.id order by rc.id) into recips from (
      select x.id from public.users x
       where x.is_admin and x.notifications_enabled
         and (x.club_id = c or (x.club_id is null and (select count(*) from public.clubs) = 1))
       order by x.id for share) rc;
    if recips is null then continue; end if;
    with claimed as (
      update public.equipment_orders o set digest_sent_at = now()
       where o.club_id = c and o.status <> 'cancelled' and o.digest_sent_at is null
      returning o.id)
    select array_agg(id) into ids from claimed;
    if ids is null then continue; end if;
    select coalesce(sum(l.quantity), 0)::int, count(distinct l.order_id)::int into total, ords from public.equipment_order_lines l where l.order_id = any (ids);
    if total = 0 then continue; end if;

    acc := ''; cur_kit := null; rest := 0; cut := false;
    for r in
      select l.kit, l.size, sum(l.quantity)::int as qty
        from public.equipment_order_lines l
        left join public.equipment_sizes s on s.club_id = c and s.kit = l.kit and s.size = l.size
       where l.order_id = any (ids)
       group by l.kit, l.size, s.sort
       order by l.kit, (l.size is null), s.sort nulls last, l.size
    loop
      chunk := case when r.kit is distinct from cur_kit then r.kit || E'\n' else '' end
               || '  ' || coalesce(r.size, 'без размера') || ' — ' || r.qty::text || E'\n';
      if cut or length(acc) + length(chunk) > 3200 then
        cut := true; rest := rest + 1;
      else
        acc := acc || chunk; cur_kit := r.kit;
      end if;
    end loop;
    if rest > 0 then acc := acc || 'и ещё ' || rest::text || ' поз., смотрите «К пошиву»' || E'\n'; end if;
    body := '🧵 Заказы экипировки за сутки' || E'\n\n' || acc || E'\n'
            || 'Итого: ' || total::text || ' шт., заказов: ' || ords::text || E'\n'
            || 'Передать в пошив: приложение → Экипировка → К пошиву';

    foreach u in array recips loop
      perform public.enqueue_notification(u, 'eq_digest', body);
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function public.eq_digest_run() from public, anon, authenticated, service_role;
grant execute on function public.eq_digest_run() to service_role;
