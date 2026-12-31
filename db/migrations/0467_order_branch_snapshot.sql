-- #1308, часть 2г (решение владельца 25.12, вариант 1А): у заказа экипировки филиал дохода = филиал группы ребенка
-- на момент оформления заказа (строка equipment_orders). Снимок группы и ее филиала пишет триггер при вставке заказа;
-- клиент их не задает и не меняет. Поле location заказа (доступ локальных админов, кассовая сверка) не меняется.
-- Оплаты, возвраты и исправления по заказу наследуют снимок. Заказы до этой миграции (снимка нет) в разрезах владельца
-- как раньше: филиал = location заказа, группа текущая. Заказ без ребенка или ребенок без группы: филиал и группа
-- не определены. Исторические записи не пересчитываются.
-- branch_group_id без внешнего ключа: обнуление по ключу при удалении группы меняло бы отмененный заказ, а его
-- меняет только eq_orders_guard. Удаленная группа в разрезе показывается как «не определена».
-- Откат: db/ops/rollback-0467-order-branch-snapshot.sql.
alter table public.equipment_orders add column if not exists branch_group_id uuid;
alter table public.equipment_orders add column if not exists branch text;
alter table public.equipment_orders add column if not exists branch_snap_at timestamptz;

create or replace function public.equipment_order_branch_snap() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.branch_group_id := null; new.branch := null;
    select p.group_id, nullif(btrim(g.location), '') into new.branch_group_id, new.branch
      from public.players p left join public.groups g on g.id = p.group_id where p.id = new.player_id;
    new.branch_snap_at := pg_catalog.now();
  else
    -- снимок неизменяем
    new.branch_group_id := old.branch_group_id; new.branch := old.branch; new.branch_snap_at := old.branch_snap_at;
  end if;
  return new;
end $$;
revoke execute on function public.equipment_order_branch_snap() from public, anon, authenticated, service_role;
drop trigger if exists equipment_orders_branch_snap on public.equipment_orders;
create trigger equipment_orders_branch_snap before insert or update on public.equipment_orders
  for each row execute function public.equipment_order_branch_snap();

create or replace function owner_private.income_dims(p_clubs uuid[], p_from date, p_to date)
returns table (source text, source_id uuid, club_id uuid, amount numeric, paid_on date, method_key text, location text, group_id uuid, group_name text)
language sql stable security definer set search_path = '' as $$
  select r.source, r.source_id, r.club_id, r.amount, r.paid_on,
         case when r.method in ('Наличные', 'Перевод') then r.method else 'не указан' end,
         nullif(btrim(case r.source
           when 'subscription' then g.location
           when 'camp' then case when cpt.branch_snap_at is not null then cpt.branch else (select c.location from public.camps c where c.id = r.event_id) end
           when 'match' then case when mfee.branch_snap_at is not null then mfee.branch end
           when 'service' then case r.kind
             when 'equipment' then case when eo.branch_snap_at is not null then eo.branch else (select eo2.location from public.equipment_orders eo2 where eo2.id = r.event_id) end
             when 'extra' then (select es.place from public.extra_sessions es where es.id = r.event_id)
             when 'visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
             when 'own_visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
             when 'event' then case when cep.branch_snap_at is not null then cep.branch end
           end
         end), ''),
         g.id, g.name
    from owner_private.income_rows(p_clubs, p_from, p_to) r
    join public.players pl on pl.id = r.player_id
    left join public.payments pay on r.source = 'subscription' and pay.id = r.source_id
    left join public.camp_payments cpay on r.source = 'camp' and cpay.id = r.source_id
    left join public.camp_participants cpt on cpt.id = cpay.participant_id
    left join public.match_payments mpay on r.source = 'match' and mpay.id = r.source_id
    left join public.match_fees mfee on mfee.match_id = mpay.match_id and mfee.player_id = mpay.player_id
    left join public.equipment_orders eo on r.source = 'service' and r.kind = 'equipment' and eo.id = r.event_id
    left join public.club_event_participants cep on r.source = 'service' and r.kind = 'event' and cep.event_id = r.event_id and cep.player_id = r.player_id
    left join lateral (
      select coalesce(
        (select s.group_id from public.subscriptions s where s.id = pay.subscription_id),
        (select s.group_id from public.subscriptions s where s.player_id = pay.player_id and s.month = pay.pay_month)
      ) as group_id,
      exists (select 1 from public.subscriptions s where s.id = pay.subscription_id or (s.player_id = pay.player_id and s.month = pay.pay_month)) as has_sub
    ) sub on r.source = 'subscription'
    left join public.groups g on g.id = case
      when r.source = 'camp' and cpt.branch_snap_at is not null then cpt.branch_group_id
      when r.source = 'match' and mfee.branch_snap_at is not null then mfee.branch_group_id
      when r.source = 'service' and r.kind = 'event' and cep.branch_snap_at is not null then cep.branch_group_id
      when r.source = 'service' and r.kind = 'equipment' and eo.branch_snap_at is not null then eo.branch_group_id
      when r.source <> 'subscription' then pl.group_id
      when sub.has_sub then sub.group_id
      when pay.pay_month > date_trunc('month', pay.paid_on)::date then pl.group_id
    end
$$;

revoke all on function owner_private.income_dims(uuid[], date, date) from public, anon, authenticated, service_role;
