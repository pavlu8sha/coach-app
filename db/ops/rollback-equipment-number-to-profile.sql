-- Откат переноса номера: снимает игровой номер только у перечисленных игроков (имена из вывода equipment-number-to-profile.sql).
-- По умолчанию список пуст и скрипт ничего не делает. Заказы экипировки не меняются, история номеров остаётся.
with names as (select array[]::text[] as list)
update player_profiles pr set jersey_number = null
from players p cross join names n
where p.id = pr.player_id and p.full_name = any (n.list) and pr.jersey_number is not null
returning p.full_name, 'номер снят' as result;
