-- #1008: откат только записей из конкретного заполнения 0349, не откат схемы.
-- В той же базе вставьте вместо [] сохраненный rollback_items из его результата.
-- Любая последующая запись в группу (даже с тем же флагом) защищена версией строки.
-- Пропущенные группы проверьте вручную. Не пересчитывайте для них row_version.
with original_fill as (
  select id, has_subscription, row_version
  from jsonb_to_recordset($items$[]$items$::jsonb)
    as f(id uuid, has_subscription boolean, row_version text)
), reverted as (
  update public.groups g
  set has_subscription = null
  from original_fill f
  where g.id = f.id and g.has_subscription = f.has_subscription
    and g.xmin::text || ':' || g.ctid::text = f.row_version
  returning g.id
)
select coalesce(jsonb_agg(r.id order by r.id), '[]'::jsonb) as reverted_ids
from reverted r;
