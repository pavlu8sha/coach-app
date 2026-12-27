-- #1008, этап 3: заполнение после 0477 и обновления экранов (см. docs/acceptance/group-flags-1008.md).
-- Вставьте вместо [] JSON-массив из согласованных backfill_item из свежего предпросмотра.
-- Пустой список ничего не меняет. Сохраните возвращенный rollback_items: в нем только измененные группы.
with locale_guard as (
  select 'ИНДИВИДУАЛЬНЫЕ / ВРАТАРСКИЕ' ~* 'индивидуальн' and 'ВРАТАРСКИЕ' ~* 'вратарск' as supported
), approved as (
  select id, plays_matches, row_version
  from jsonb_to_recordset($items$[]$items$::jsonb)
    as a(id uuid, plays_matches boolean, row_version text)
), changed as (
  update public.groups g
  set plays_matches = a.plays_matches
  from approved a cross join locale_guard l
  where l.supported and g.id = a.id and g.plays_matches is null
    and g.xmin::text || ':' || g.ctid::text = a.row_version
    -- Сверяем правило еще раз; «не играет» при существующих матчах или турнирах требует отдельного решения.
    and a.plays_matches = (g.name !~* 'индивидуальн|вратарск|weekends|isani')
    and (a.plays_matches
         or not exists (select 1 from public.matches m where m.club_id = g.club_id and m.team in (g.name, regexp_replace(g.name, '-[A-Z]$', '')))
        and not exists (select 1 from public.tournaments t where t.club_id = g.club_id and t.team in (g.name, regexp_replace(g.name, '-[A-Z]$', ''))))
  returning g.id, g.plays_matches, g.xmin::text || ':' || g.ctid::text as row_version
)
select (select coalesce(jsonb_agg(to_jsonb(c) order by c.id), '[]'::jsonb) from changed c) as rollback_items,
       case when not l.supported then 'Локаль базы не поддерживает обработку кириллицы для #1008. Не запускайте заполнение: проверьте настройки с администратором БД.' end as locale_error
from locale_guard l;
