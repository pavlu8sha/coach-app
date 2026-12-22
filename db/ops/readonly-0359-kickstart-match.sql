-- Только чтение. Перед применением 0359: опознает ли миграция клуб как Kickstart (ревью #1344).
-- fills_kickstart = true  -> 0359 заполнит паспорт текущими данными Kickstart (единственный клуб, в названии «KickStart»).
-- fills_kickstart = false -> паспорт останется пустым: администратор заполняет его в «Настройки клуба» → «Паспорт клуба».
select c.id, c.name,
       (select count(*) from public.clubs) as clubs_total,
       (select count(*) from public.clubs) = 1
         and regexp_replace(lower(c.name), '[^a-z]', '', 'g') like '%kickstart%' as fills_kickstart
from public.clubs c
order by c.created_at;
