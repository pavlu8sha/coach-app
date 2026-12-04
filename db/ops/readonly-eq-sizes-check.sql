-- Только чтение, ничего не меняет. Запускать в SQL Editor ДО миграции 0237 (#652): названия позиций каталога и локации групп.
-- 1) Позиции каталога: какие названия есть и какой начальный список размеров получит каждая (по правилам 0237).
select btrim(kit) as kit,
       case lower(regexp_replace(btrim(kit), '\s+', ' ', 'g'))
         when 'тренировочная форма' then 'KIT: 116, 128, 140, 152, 164, S, M, L, XL'
         when 'игровая форма' then 'KIT: 116, 128, 140, 152, 164, S, M, L, XL'
         when 'вратарская форма' then 'KIT: 116, 128, 140, 152, 164, S, M, L, XL'
         when 'спортивный костюм' then 'OUTER: 128, 134, 140, 146, 152, 158, 164, 170, S, M, L, XL'
         when 'дождевик' then 'OUTER: 128, 134, 140, 146, 152, 158, 164, 170, S, M, L, XL'
         else 'списка не будет (задаётся через eq_sizes_save)' end as initial_sizes,
       count(*) as price_rows, max(valid_from) as last_price_from
from equipment_catalog
group by btrim(kit)
order by 1;
-- 2) Названия позиций в заказах, которых нет в каталоге (для справки).
select l.kit, count(*) as lines
from equipment_order_lines l
where not exists (select 1 from equipment_catalog c where btrim(c.kit) = btrim(l.kit))
group by l.kit order by 2 desc;
-- 3) Локации групп: значения и сколько активных игроков в них (пустая локация даст заказ без локации).
select coalesce(nullif(btrim(g.location), ''), '(пусто)') as location, count(distinct g.id) as groups, count(p.id) filter (where p.status = 'active') as active_players
from groups g left join players p on p.group_id = g.id
group by 1 order by 1;
-- 4) Активные игроки без группы (серверная локация вернёт пусто).
select count(*) as active_players_without_group from players where status = 'active' and group_id is null;
