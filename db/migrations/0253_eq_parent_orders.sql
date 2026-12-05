-- 0253 (#652): безопасный вид заказов экипировки для родителя. Условия: docs/acceptance/eq-652-stage7-parent-orders-history-2026-12-05.md.
-- Новая функция eq_parent_orders(p): заказы своих детей (по parent_access_ok и текущему клубу), строки, смены статуса, события
-- cancel/restore/edit и платежи; признак enabled (выключатель 'equipment.parent_order') и can_edit по каждому заказу.
-- Только чтение (stable). Не отдаёт авторов, имена сотрудников, идентификаторы пользователей, ключи запросов, снимки «до/после»,
-- примечания и способ оплаты платежей, служебные события, входящий остаток. Таблицы, политики и права существующих таблиц не меняются.
-- Функция SECURITY DEFINER: search_path = '' (пусто), все объекты квалифицированы как public.*. Применять в SQL Editor целиком,
-- сначала db/ops/preflight.sql.

create or replace function public.eq_parent_orders(p uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public.current_user_id();
  c uuid := public.club_event_current_club();
  sw boolean;
  res jsonb;
begin
  if uid is null or c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  -- Параметр: только ребёнок этого родителя (чужой и несуществующий неотличимы).
  if p is not null and not exists (
       select 1 from public.players pl
        where pl.id = p and pl.club_id = c
          and exists (select 1 from public.player_guardians pg where pg.player_id = pl.id and pg.user_id = uid)
          and public.parent_access_ok(uid, pl.id)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce((select lower(btrim(value)) in ('on', 'true', '1', 'да') from public.club_settings where club_id = c and key = 'equipment.parent_order' limit 1), false) into sw;

  select jsonb_build_object('enabled', sw, 'orders', coalesce(jsonb_agg(x.j order by x.ordered_on desc, x.created_at desc nulls last, x.id), '[]'::jsonb))
    into res
    from (
      select o.id, o.ordered_on, o.created_at,
        jsonb_build_object(
          'id', o.id, 'player_id', o.player_id, 'player_name', pl.full_name, 'status', o.status, 'source', o.source,
          'ordered_on', o.ordered_on, 'created_at', o.created_at,
          'total', o.total, 'paid', o.paid, 'due', o.total - o.paid, 'bundle_adjustment', o.bundle_adjustment,
          'inscription', o.inscription, 'number', o.number, 'location', o.location,
          'cancel_reason', case when o.status = 'cancelled' then o.cancel_reason end,
          'can_edit', (sw and o.source = 'parent' and o.status = 'new' and o.paid = 0
                       and not exists (select 1 from public.service_payments sp where sp.kind = 'equipment' and sp.ref_id = o.id)
                       and not exists (select 1 from public.equipment_order_lines sl where sl.order_id = o.id and sl.sewing_batch_id is not null)),
          'lines', (select coalesce(jsonb_agg(jsonb_build_object('kit', l.kit, 'size', l.size, 'quantity', l.quantity, 'unit_price', l.unit_price) order by l.kit, l.size, l.id), '[]'::jsonb)
                      from public.equipment_order_lines l where l.order_id = o.id),
          'statuses', (select coalesce(jsonb_agg(jsonb_build_object('status', h.status, 'at', h.changed_at) order by h.changed_at, h.id), '[]'::jsonb)
                         from public.equipment_order_status_history h where h.order_id = o.id),
          'events', (select coalesce(jsonb_agg(jsonb_build_object('event', e.event, 'at', e.created_at,
                                                                  'by', case when coalesce(e.data->>'source', '') = 'parent' then 'parent' else 'club' end,
                                                                  'reason', case when e.event = 'cancel' then e.reason end) order by e.created_at, e.id), '[]'::jsonb)
                       from public.equipment_order_events e where e.order_id = o.id and e.event in ('cancel', 'restore', 'edit')),
          'payments', (select coalesce(jsonb_agg(jsonb_build_object('op', s.op, 'amount', s.amount, 'paid_on', s.paid_on) order by s.paid_on, (s.amount < 0), s.created_at, s.id), '[]'::jsonb)
                         from public.service_payments s where s.kind = 'equipment' and s.ref_id = o.id and s.op in ('payment', 'reversal', 'refund'))
        ) as j
      from public.equipment_orders o
      join public.players pl on pl.id = o.player_id
      where pl.club_id = c
        and (p is null or pl.id = p)
        and exists (select 1 from public.player_guardians pg where pg.player_id = pl.id and pg.user_id = uid)
        and public.parent_access_ok(uid, pl.id)
      order by o.ordered_on desc, o.created_at desc nulls last, o.id
      limit 200
    ) x;
  return res;
end $$;
revoke execute on function public.eq_parent_orders(uuid) from public, anon, authenticated, service_role;
grant execute on function public.eq_parent_orders(uuid) to authenticated;
