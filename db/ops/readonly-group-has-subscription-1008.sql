-- #1008: предпросмотр заполнения. Ничего не меняет.
-- Для записи возьмите только backfill_item согласованных строк из нужного клуба.
with legacy as (
  select g.id, g.club_id, g.name, g.has_subscription as current,
         g.xmin::text || ':' || g.ctid::text as row_version,
         lower(g.name) <> 'индивидуальные / вратарские' as exact_subscription,
         not (g.name ~* '^\s*индивидуальн') as club_dues_subscription,
         not (lower(btrim(g.name)) like 'индивидуальн%') as reminder_subscription
  from public.groups g
), classified as (
  select l.*,
         case
           when l.current is not null then l.current
           when l.exact_subscription = l.club_dues_subscription
            and l.exact_subscription = l.reminder_subscription then l.exact_subscription
         end as proposed
  from legacy l
)
select g.id, g.club_id, g.name, g.current, g.proposed,
       case
         when g.current is not null then 'уже задано'
         when g.proposed is null then 'старые правила расходятся: решить вручную'
         when g.proposed then 'все старые правила: абонемент есть'
         else 'все старые правила: абонемента нет'
       end as reason,
       g.exact_subscription, g.club_dues_subscription, g.reminder_subscription,
       (select count(*) from public.players p where p.group_id = g.id and p.status = 'active') as active_players,
       case when g.current is null and g.proposed is not null then
         jsonb_build_object('id', g.id, 'has_subscription', g.proposed, 'row_version', g.row_version)
       end as backfill_item
from classified g
order by g.proposed nulls first, g.club_id, g.name, g.id;
