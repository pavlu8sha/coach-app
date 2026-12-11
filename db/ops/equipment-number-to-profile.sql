-- ЗАПИСЬ. Перенос номера из последнего заказа экипировки в игровой номер профиля (docs/EQUIPMENT_NUMBER_PROFILE_ACCEPTANCE.md, часть 1).
-- Сначала запустить readonly-equipment-number-vs-profile.sql и посмотреть вердикты. Переносится только вердикт «перенести».
-- Исключения: впишите имена (как в предпросмотре) в массив ниже, например array['Starostenko Timofey']; по умолчанию пусто.
-- Профиль пишется обычным путём (триггер player_profiles_before_write сам ставит команду и сезон и ведёт историю номеров); имя, фамилия, позиция и заказы не меняются.
with excl as (select array[]::text[] as names),
latest as (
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
), todo as (
  select c.player_id, c.n from counted c join players p on p.id = c.player_id cross join excl e
  where c.n is not null and c.team is not null and not c.prof_valid and not c.taken and c.same_in_list = 1
    and p.full_name <> all (e.names)
), written as (
  insert into player_profiles (player_id, jersey_number)
  select player_id, n from todo
  on conflict (player_id) do update set jersey_number = excluded.jersey_number
  returning player_id, jersey_number
)
select p.full_name, g.name as group_name, w.jersey_number as "записан номер"
from written w join players p on p.id = w.player_id left join groups g on g.id = p.group_id
order by g.name, p.full_name;
