-- Только чтение, ничего не меняет. Номер из заказов экипировки и игровой номер профиля игрока (docs/EQUIPMENT_NUMBER_PROFILE_ACCEPTANCE.md, docs/PLAYER_JERSEY_DUPLICATES_ACCEPTANCE.md).
-- Запускать в SQL Editor целиком (после применения миграции 0279). Показывает по каждому активному игроку с номером в заказе, что будет с профилем при переносе.
-- Вердикты: перенести | уже совпадает | в профиле другой номер | не число 1..99 | нет группы для номера (индивидуальные и вратарские).
-- Повтор номера в команде допустим (решение Павла 11.12.2026). Переносит только вердикт «перенести» (скрипт equipment-number-to-profile.sql); расхождения («в профиле другой номер») вручную решает владелец.
with latest as (
  select distinct on (eo.player_id) eo.player_id, btrim(eo.number) as order_number
  from equipment_orders eo
  where eo.player_id is not null and eo.status <> 'cancelled' and btrim(coalesce(eo.number, '')) <> ''
  order by eo.player_id, eo.ordered_on desc nulls last, eo.id
), base as (
  select l.player_id, l.order_number,
         case when l.order_number ~ '^[0-9]{1,2}$' and l.order_number::int between 1 and 99 then l.order_number::int end as n,
         player_team_of(l.player_id) as team,
         current_season_start(tbilisi_day(now())) as season
  from latest l join players p on p.id = l.player_id and p.status = 'active'
), joined as (
  select b.*, pr.jersey_number as prof_n,
         (pr.jersey_number is not null and pr.jersey_team = b.team and pr.jersey_season_start = b.season) as prof_valid
  from base b left join player_profiles pr on pr.player_id = b.player_id
)
select p.full_name, g.name as group_name, j.order_number as "номер в заказе", j.prof_n as "номер в профиле", j.prof_valid as "действует в сезоне",
       case
         when j.n is null then 'не число 1..99'
         when j.team is null then 'нет группы для номера'
         when j.prof_valid and j.prof_n = j.n then 'уже совпадает'
         when j.prof_valid then 'в профиле другой номер'
         else 'перенести'
       end as "вердикт"
from joined j join players p on p.id = j.player_id left join groups g on g.id = p.group_id
order by 6, g.name, p.full_name;
