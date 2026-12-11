-- ЗАПИСЬ. Перенос номера из последнего заказа экипировки в игровой номер профиля (docs/EQUIPMENT_NUMBER_PROFILE_ACCEPTANCE.md, docs/PLAYER_JERSEY_DUPLICATES_ACCEPTANCE.md).
-- Сначала примените миграцию 0279 (по свежему preflight), затем запустите readonly-equipment-number-vs-profile.sql и посмотрите вердикты. Переносится только вердикт «перенести».
-- Без миграции 0279 скрипт останавливается с сообщением «ОШИБКА: сначала примените миграцию 0279».
-- Исключения: впишите имена (как в предпросмотре) в массив ниже, например array['Starostenko Timofey']; по умолчанию пусто.
-- Профиль пишется обычным путём (триггер player_profiles_before_write сам ставит команду и сезон и ведёт историю номеров); имя, фамилия, позиция и заказы не меняются.
with excl as (select array[]::text[] as names),
guard as (select (case when player_team('Isani') is null then 'ОШИБКА: сначала примените миграцию 0279' else '1' end)::int as ok),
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
  select b.*, (pr.jersey_number is not null and pr.jersey_team = b.team and pr.jersey_season_start = b.season) as prof_valid
  from base b left join player_profiles pr on pr.player_id = b.player_id
), todo as (
  select j.player_id, j.n from joined j join players p on p.id = j.player_id cross join excl e cross join guard
  where j.n is not null and j.team is not null and not j.prof_valid and p.full_name <> all (e.names) and guard.ok = 1
), written as (
  insert into player_profiles (player_id, jersey_number)
  select player_id, n from todo
  on conflict (player_id) do update set jersey_number = excluded.jersey_number
  returning player_id, jersey_number
)
select p.full_name, g.name as group_name, w.jersey_number as "записан номер"
from written w join players p on p.id = w.player_id left join groups g on g.id = p.group_id
order by g.name, p.full_name;
