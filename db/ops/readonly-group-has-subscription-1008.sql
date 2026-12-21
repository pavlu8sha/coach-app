-- #1008: предпросмотр заполнения. Ничего не меняет.
-- Для записи возьмите только backfill_item согласованных строк из нужного клуба.
with locale_guard as (
  -- Проверяем именно поведение старых lower/regex, а не имя локали: оно зависит от провайдера PostgreSQL.
  select lower('ИНДИВИДУАЛЬНЫЕ / ВРАТАРСКИЕ') = 'индивидуальные / вратарские'
     and E'\t ИНДИВИДУАЛЬНЫЕ' ~* '^\s*индивидуальн' as supported
), legacy as (
  select g.id, g.club_id, g.name, g.has_subscription as current,
         g.xmin::text || ':' || g.ctid::text as row_version,
         l.supported,
         case when l.supported then lower(g.name) <> 'индивидуальные / вратарские' end as exact_subscription,
         case when l.supported then not (g.name ~* '^\s*индивидуальн') end as club_dues_subscription,
         case when l.supported then not (lower(btrim(g.name)) like 'индивидуальн%') end as reminder_subscription
  from public.groups g cross join locale_guard l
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
         when not g.supported then 'Локаль базы не поддерживает обработку кириллицы для #1008. Не запускайте заполнение: проверьте настройки с администратором БД.'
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
