-- #1008, этап 3: предпросмотр заполнения groups.plays_matches. Ничего не меняет.
-- Для записи возьмите только backfill_item согласованных строк из нужного клуба.
with locale_guard as (
  -- Проверяем само поведение регулярных выражений с кириллицей, а не имя локали.
  select 'ИНДИВИДУАЛЬНЫЕ / ВРАТАРСКИЕ' ~* 'индивидуальн' and 'ВРАТАРСКИЕ' ~* 'вратарск' as supported
), legacy as (
  select g.id, g.club_id, g.name, g.plays_matches as current,
         g.xmin::text || ':' || g.ctid::text as row_version,
         l.supported,
         -- то же правило, что playsMatches в web/src/lib/coach.ts
         case when l.supported then g.name !~* 'индивидуальн|вратарск|weekends|isani' end as by_name,
         -- команда матча: название группы или название без буквы (U10-A → U10)
         (select count(*) from public.matches m where m.club_id = g.club_id and m.team in (g.name, regexp_replace(g.name, '-[A-Z]$', ''))) as team_matches,
         (select count(*) from public.tournaments t where t.club_id = g.club_id and t.team in (g.name, regexp_replace(g.name, '-[A-Z]$', ''))) as team_tournaments
  from public.groups g cross join locale_guard l
), classified as (
  select l.*,
         case when l.current is not null then l.current
              when l.by_name is false and l.team_matches + l.team_tournaments > 0 then null
              else l.by_name end as proposed
  from legacy l
)
select g.id, g.club_id, g.name, g.current, g.proposed,
       case
         when not g.supported then 'Локаль базы не поддерживает обработку кириллицы для #1008. Не запускайте заполнение: проверьте настройки с администратором БД.'
         when g.current is not null then 'уже задано'
         when g.proposed is null then 'по названию не играет, но матчи или турниры есть: решить вручную'
         when g.proposed then 'прежнее правило: играет матчи'
         else 'прежнее правило: матчи не играет'
       end as reason,
       g.team_matches, g.team_tournaments,
       (select count(*) from public.players p where p.group_id = g.id and p.status = 'active') as active_players,
       case when g.current is null and g.proposed is not null then
         jsonb_build_object('id', g.id, 'plays_matches', g.proposed, 'row_version', g.row_version)
       end as backfill_item
from classified g
order by g.proposed nulls first, g.club_id, g.name, g.id;
