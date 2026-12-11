-- Только чтение, ничего не меняет. Номер из заказов экипировки и игровой номер профиля игрока (docs/EQUIPMENT_NUMBER_PROFILE_ACCEPTANCE.md, часть 1).
-- Запускать в SQL Editor целиком. Показывает по каждому активному игроку с номером в заказе: что будет с профилем при переносе.
-- Вердикты: перенести | уже совпадает | в профиле другой номер | не число 1..99 | нет командной группы | номер занят в команде.
-- Переносит только вердикт «перенести» (скрипт equipment-number-to-profile.sql); расхождения («в профиле другой номер») вручную решает владелец.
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
         (pr.jersey_number is not null and pr.jersey_team = b.team and pr.jersey_season_start = b.season) as prof_valid,
         exists (select 1 from player_jersey_history h where h.team = b.team and h.season_start = b.season and h.number = b.n and h.valid_to is null and h.player_id <> b.player_id) as taken
  from base b left join player_profiles pr on pr.player_id = b.player_id
), counted as (
  select j.*, (select count(*) from joined k where k.n = j.n and k.team = j.team and not k.prof_valid and not k.taken) as same_in_list
  from joined j
)
select p.full_name, g.name as group_name, c.order_number as "номер в заказе", c.prof_n as "номер в профиле", c.prof_valid as "действует в сезоне",
       case
         when c.n is null then 'не число 1..99'
         when c.team is null then 'нет командной группы'
         when c.prof_valid and c.prof_n = c.n then 'уже совпадает'
         when c.prof_valid then 'в профиле другой номер'
         when c.taken or c.same_in_list > 1 then 'номер занят в команде'
         else 'перенести'
       end as "вердикт"
from counted c join players p on p.id = c.player_id left join groups g on g.id = p.group_id
order by 6, g.name, p.full_name;
