-- #1008, этап 3: откат только записей из конкретного заполнения, не откат схемы 0477.
-- В той же базе вставьте вместо [] сохраненный rollback_items из его результата.
-- Любая последующая запись в группу (даже с тем же признаком) защищена версией строки.
-- Пропущенные группы проверьте вручную. Не пересчитывайте для них row_version.
with original_fill as (
  select id, plays_matches, row_version
  from jsonb_to_recordset($items$[]$items$::jsonb)
    as f(id uuid, plays_matches boolean, row_version text)
), reverted as (
  update public.groups g
  set plays_matches = null
  from original_fill f
  where g.id = f.id and g.plays_matches = f.plays_matches
    and g.xmin::text || ':' || g.ctid::text = f.row_version
  returning g.id
)
select coalesce(jsonb_agg(r.id order by r.id), '[]'::jsonb) as reverted_ids
from reverted r;
