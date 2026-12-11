-- Только чтение, ничего не меняет. Предпросмотр split-full-name-2026.sql (условия: docs/acceptance/split-full-name-2026-12-11.md).
-- Результат 1: что будет записано. Результат 2: проблемы, из-за которых скрипт остановится. Результат 3: пропущены (колонки уже заполнены).
with ov(full_name, last_name, first_name) as (values
  ('Daniel van Rhoon', 'van Rhoon', 'Daniel'), ('Imanuel Charles McLure', 'Charles McLure', 'Imanuel'), ('Makhmad Ogly Reval', 'Ogly Reval', 'Makhmad')),
plan as (
  select p.id, p.full_name, x.w, array_length(x.w, 1) n, o.last_name ov_last, o.first_name ov_first
  from players p join player_profiles pr on pr.player_id = p.id
  left join ov o on o.full_name = p.full_name
  cross join lateral (select regexp_split_to_array(btrim(p.full_name), '\s+') w) x
  where pr.first_name is null and pr.last_name is null
), res as (
  select id, full_name,
    case when ov_last is not null then ov_last when n = 2 then w[1] end new_last,
    case when ov_first is not null then ov_first when n = 2 then w[2] when n = 1 then w[1] end new_first,
    ov_last is not null is_override
  from plan
)
select r.full_name, r.new_last as last_name, r.new_first as first_name, r.is_override as full_name_will_change,
  case when r.new_last is not null and r.new_first is not null then r.new_last || ' ' || r.new_first end as full_name_after
from res r where r.new_first is not null order by r.is_override desc, r.new_last nulls first, r.full_name;

select 'нет правила (нужно решение)' as problem, p.full_name from players p join player_profiles pr on pr.player_id = p.id
where pr.first_name is null and pr.last_name is null
  and p.full_name not in ('Daniel van Rhoon', 'Imanuel Charles McLure', 'Makhmad Ogly Reval')
  and (btrim(p.full_name) = '' or array_length(regexp_split_to_array(btrim(p.full_name), '\s+'), 1) > 2)
union all
select 'нет профиля', p.full_name from players p where not exists (select 1 from player_profiles pr where pr.player_id = p.id);

select p.full_name, pr.last_name, pr.first_name from players p join player_profiles pr on pr.player_id = p.id
where pr.first_name is not null or pr.last_name is not null order by 1;
