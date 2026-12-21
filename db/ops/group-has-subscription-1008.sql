-- #1008: заполнение после 0349 и обновления веб-клиента (см. docs/acceptance/group-flags-1008.md).
-- Вставьте вместо [] JSON-массив из согласованных backfill_item из свежего предпросмотра.
-- Пустой список ничего не меняет. Сохраните возвращенный rollback_items: в нем только измененные группы.
with locale_guard as (
  -- Проверяем именно поведение старых lower/regex, а не имя локали: оно зависит от провайдера PostgreSQL.
  select lower('ИНДИВИДУАЛЬНЫЕ / ВРАТАРСКИЕ') = 'индивидуальные / вратарские'
     and E'\t ИНДИВИДУАЛЬНЫЕ' ~* '^\s*индивидуальн' as supported
), approved as (
  select id, has_subscription, row_version
  from jsonb_to_recordset($items$[]$items$::jsonb)
    as a(id uuid, has_subscription boolean, row_version text)
), changed as (
  update public.groups g
  set has_subscription = a.has_subscription
  from approved a cross join locale_guard l
  where l.supported and g.id = a.id and g.has_subscription is null
    and g.xmin::text || ':' || g.ctid::text = a.row_version
    -- Сверяем старые условия ещё раз: точное имя (все финансовые пути), префиксы
    -- «Все долги» и напоминаний. При расхождении нужен отдельный ручной выбор.
    and a.has_subscription = (lower(g.name) <> 'индивидуальные / вратарские')
    and a.has_subscription = not (g.name ~* '^\s*индивидуальн')
    and a.has_subscription = not (lower(btrim(g.name)) like 'индивидуальн%')
  returning g.id, g.has_subscription, g.xmin::text || ':' || g.ctid::text as row_version
)
select (select coalesce(jsonb_agg(to_jsonb(c) order by c.id), '[]'::jsonb) from changed c) as rollback_items,
       case when not l.supported then 'Локаль базы не поддерживает обработку кириллицы для #1008. Не запускайте заполнение: проверьте настройки с администратором БД.' end as locale_error
from locale_guard l;
