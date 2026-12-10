-- 0263: «К пошиву» показывает позиции, переданные в пошив, но не выданные (#652, решение владельца 10.12).
-- Причина: позиции заказов от 01.12 («Принят в заказ») попали в разовую отметку «передано в пошив» от 04.12, поэтому в списке группы они есть, а в «К пошиву» нет.
-- Добавляется ключ sent в ответ eq_sewing_summary: позиции с неотменённой передачей, по заказу и комплекту нет выдачи, заказ new/accepted, не больше 300 строк.
-- Остальной ответ и права без изменений (тело eq_sewing_summary взято из 0252). Откат: db/ops/rollback-0263-eq-sewing-sent.sql (возвращает тело 0252).
create or replace function public.eq_sewing_summary() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c uuid; res jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  with el as (
    select l.id, l.order_id, l.kit, l.size, l.quantity, o.player_id, o.inscription, o.number, o.source
      from public.equipment_order_lines l
      join public.equipment_orders o on o.id = l.order_id
     where o.club_id = c and o.status in ('new', 'accepted') and l.sewing_batch_id is null
       and not exists (select 1 from public.equipment_issues i where i.order_id = l.order_id and i.kit = l.kit)
  ), agg as (
    select el.kit, el.size, sum(el.quantity)::int as qty, count(distinct el.order_id)::int as orders, min(s.sort) as sort
      from el left join public.equipment_sizes s on s.club_id = c and s.kit = el.kit and s.size = el.size
     group by el.kit, el.size
  ), bat as (
    select b.id, b.seq, b.created_at, b.created_by_name, b.qty
      from public.equipment_sewing_batches b where b.club_id = c and b.undone_at is null order by b.seq desc limit 10
  ), sentl as (
    select l.id, l.order_id, l.kit, l.size, l.quantity, p.full_name as player, g.name as grp, b.created_at as batch_at
      from public.equipment_order_lines l
      join public.equipment_orders o on o.id = l.order_id
      join public.equipment_sewing_batches b on b.id = l.sewing_batch_id and b.club_id = c and b.undone_at is null
      left join public.players p on p.id = o.player_id
      left join public.groups g on g.id = p.group_id
     where o.club_id = c and o.status in ('new', 'accepted')
       and not exists (select 1 from public.equipment_issues i where i.order_id = l.order_id and i.kit = l.kit)
     order by p.full_name nulls last, l.kit, l.id
     limit 300
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('kit', a.kit, 'size', a.size, 'qty', a.qty, 'orders', a.orders) order by a.kit, (a.size is null), a.sort nulls last, a.size) from agg a), '[]'::jsonb),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('line_id', e.id, 'order_id', e.order_id, 'player', p.full_name, 'group', g.name, 'kit', e.kit, 'size', e.size,
                                                            'qty', e.quantity, 'inscription', e.inscription, 'number', e.number, 'source', e.source)
                                         order by e.kit, (e.size is null), e.size, p.full_name, e.id)
                         from el e left join public.players p on p.id = e.player_id left join public.groups g on g.id = p.group_id), '[]'::jsonb),
    'total_qty', coalesce((select sum(quantity) from el), 0)::int,
    'total_orders', (select count(distinct order_id) from el)::int,
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'created_at', b.created_at, 'by', b.created_by_name, 'qty', b.qty,
                                                              'can_undo', b.seq = (select max(seq) from bat)) order by b.seq desc) from bat b), '[]'::jsonb),
    'sent', coalesce((select jsonb_agg(jsonb_build_object('line_id', s.id, 'order_id', s.order_id, 'player', s.player, 'group', s.grp, 'kit', s.kit, 'size', s.size,
                                                           'qty', s.quantity, 'batch_at', s.batch_at) order by s.player nulls last, s.kit, s.id) from sentl s), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke execute on function public.eq_sewing_summary() from public, anon, authenticated, service_role;
grant execute on function public.eq_sewing_summary() to authenticated;
