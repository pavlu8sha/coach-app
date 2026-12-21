-- Только чтение (#910, этап 2). Перед 0385: какие имена тренеров есть в учете, какие карточки созданы, есть ли дубли.
-- 1) Имена. Карточка с тем же именем (display_name) подсказывает, что связывать в «Реестре».
with s as (
  select l.club_id, btrim(regexp_replace(l.coach, '\s+', ' ', 'g')) name, 'тренировки' src, l.held_on d from public.training_log l where l.held
  union all select g.club_id, btrim(regexp_replace(m.coach, '\s+', ' ', 'g')), 'матчи: ' || m.role, g.played_on
    from public.match_staff m join public.matches g on g.id = m.match_id
  union all select g.club_id, btrim(regexp_replace(x, '\s+', ' ', 'g')), 'расписание', null
    from public.weekly_schedule w join public.groups g on g.id = w.group_id
    cross join lateral regexp_split_to_table(coalesce(w.coaches, ''), '[,;]') x
)
select s.club_id, s.name, s.src, count(*) as rows, min(s.d) as first_on, max(s.d) as last_on,
  exists (select 1 from public.trainers t where t.club_id = s.club_id and lower(btrim(t.display_name)) = lower(s.name)) as has_card
from s where s.name <> '' group by 1, 2, 3 order by 2, 3;

-- 2) Дубли: один тренер дважды отмечен проведенным на одном занятии. Пусто = хорошо. Миграция их не меняет;
--    каждую лишнюю строку могла посчитать зарплата, разбирать вручную.
select club_id, held_on, group_label, starts_at, coach, count(*) as rows, array_agg(id) as ids
from public.training_log where held
group by 1, 2, 3, 4, 5 having count(*) > 1 order by 2 desc;
