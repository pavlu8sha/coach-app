-- #1008: предпросмотр признака «есть абонемент» по группам. Только чтение, ничего не меняет.
-- proposed: что поставит db/ops/group-has-subscription-1008.sql; null — группу надо решить вручную.
select g.id, g.name, g.has_subscription as current,
       case
         when g.has_subscription is not null then g.has_subscription
         when lower(btrim(g.name)) = 'индивидуальные / вратарские' then false
         when lower(btrim(g.name)) !~ '^индивидуальн' then true
       end as proposed,
       case
         when g.has_subscription is not null then 'уже задано'
         when lower(btrim(g.name)) = 'индивидуальные / вратарские' then 'группа индивидуальных: абонемента нет'
         when lower(btrim(g.name)) !~ '^индивидуальн' then 'обычная группа: абонемент есть'
         else 'неоднозначно: решить вручную'
       end as reason,
       (select count(*) from public.players p where p.group_id = g.id and p.status = 'active') as active_players
from public.groups g
order by proposed nulls first, g.name;
