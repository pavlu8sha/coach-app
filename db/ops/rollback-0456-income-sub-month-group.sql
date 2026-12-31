-- Откат 0456 (#1308, часть 1): разрезы поступлений владельца снова берут текущую группу ребенка, как в 0243.
-- Данных функция не содержит, откат ничего не теряет. Права не меняются.
begin;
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
         pl.group_id, g.name
    from owner_private.income_rows(p_clubs, p_from, p_to) r
    join public.players pl on pl.id = r.player_id
    left join public.groups g on g.id = pl.group_id
$$;
revoke all on function owner_private.income_dims(uuid[], date, date) from public, anon, authenticated, service_role;
commit;
