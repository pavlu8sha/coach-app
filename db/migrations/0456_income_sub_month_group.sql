-- #1308, часть 1 (правило владельца 19.12): оплата абонемента в разрезах поступлений владельца относится
-- к группе и филиалу абонемента того месяца, за который платят, а не к текущей группе ребенка.
-- Группа абонемента: по payments.subscription_id, иначе по (player_id, pay_month).
-- Оплата вперед (месяц платежа позже месяца оплаты) и абонемента нет: текущая группа, ее и получит абонемент при создании.
-- Оплата за свой или прошлый месяц без группы абонемента: группа и филиал не определены (null), без догадок.
-- От текущей даты и пояса клуба результат не зависит.
-- Остальные источники (сборы, матчи, турниры, услуги) как в 0243; их снимок филиала будет отдельной частью #1308.
-- Данные не меняются, сигнатура и права те же. Откат: db/ops/rollback-0456-income-sub-month-group.sql.
create or replace function owner_private.income_dims(p_clubs uuid[], p_from date, p_to date)
returns table (source text, source_id uuid, club_id uuid, amount numeric, paid_on date, method_key text, location text, group_id uuid, group_name text)
language sql stable security definer set search_path = '' as $$
  select r.source, r.source_id, r.club_id, r.amount, r.paid_on,
         case when r.method in ('Наличные', 'Перевод') then r.method else 'не указан' end,
         nullif(btrim(case r.source
           when 'subscription' then g.location
           when 'camp' then (select c.location from public.camps c where c.id = r.event_id)
           when 'service' then case r.kind
             when 'equipment' then (select eo.location from public.equipment_orders eo where eo.id = r.event_id)
             when 'extra' then (select es.place from public.extra_sessions es where es.id = r.event_id)
             when 'visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
             when 'own_visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
           end
         end), ''),
         g.id, g.name
    from owner_private.income_rows(p_clubs, p_from, p_to) r
    join public.players pl on pl.id = r.player_id
    left join public.payments pay on r.source = 'subscription' and pay.id = r.source_id
    left join lateral (
      select coalesce(
        (select s.group_id from public.subscriptions s where s.id = pay.subscription_id),
        (select s.group_id from public.subscriptions s where s.player_id = pay.player_id and s.month = pay.pay_month)
      ) as group_id,
      exists (select 1 from public.subscriptions s where s.id = pay.subscription_id or (s.player_id = pay.player_id and s.month = pay.pay_month)) as has_sub
    ) sub on r.source = 'subscription'
    left join public.groups g on g.id = case
      when r.source <> 'subscription' then pl.group_id
      when sub.has_sub then sub.group_id
      when pay.pay_month > date_trunc('month', pay.paid_on)::date then pl.group_id
    end
$$;
revoke all on function owner_private.income_dims(uuid[], date, date) from public, anon, authenticated, service_role;
