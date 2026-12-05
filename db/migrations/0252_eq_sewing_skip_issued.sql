-- 0252: «К пошиву» не показывает уже выданные вещи (решение владельца 04.12, находка по Grishin Roma).
-- Было (0241): строки заказов в статусах «Новый»/«Принят в заказ» без учёта выдачи; выданный комплект оставался в списке, пока заказ не стал «Выдан».
-- Стало: строка не входит в сводку, если по её заказу и комплекту есть запись выдачи (equipment_issues), как в eq_all_kits_issued.
-- Остальное тело eq_sewing_summary без изменений (взято из 0241). Откат: db/ops/rollback-0252-eq-sewing-skip-issued.sql.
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
                                                              'can_undo', b.seq = (select max(seq) from bat)) order by b.seq desc) from bat b), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke execute on function public.eq_sewing_summary() from public, anon, authenticated, service_role;
grant execute on function public.eq_sewing_summary() to authenticated;
