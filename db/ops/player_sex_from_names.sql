-- #864: разовая расстановка пола по имени (не миграция). Надежного признака пола в базе нет, поэтому это угадывание по имени.
-- Трогает только игроков с пустым полом (что поставлено вручную, не меняется). Спорные имена остаются пустыми: их ставят в форме.
-- Шаг 1 (только чтение): psql -v apply=0 -f db/ops/player_sex_from_names.sql — показывает итог по группам и спорных.
-- Шаг 2 (запись): psql -v apply=1 -f db/ops/player_sex_from_names.sql — то же и запись в одной транзакции.
\if :{?apply}
\else
  \set apply 0
\endif
begin;

create temporary view player_sex_guess as
with base as (
  select p.id, p.full_name, g.name as group_name,
         lower(btrim(coalesce(nullif(pp.first_name, ''), nullif(split_part(btrim(p.full_name), ' ', 2), ''), p.full_name))) as fn,
         lower(btrim(coalesce(nullif(pp.last_name, ''), split_part(btrim(p.full_name), ' ', 1)))) as ln
    from players p
    left join player_profiles pp on pp.player_id = p.id
    left join groups g on g.id = p.group_id
   where p.sex is null
),
guess as (
  -- Девочка, только если и фамилия женская (-ова, -ева, -ина, -ая), и имя женское (на -а/-я) или из списка женских имен.
  -- Мальчик, если имя из списка мужских или имя не на -а/-я при нежеженской фамилии. Все остальное — под вопросом.
  select b.*,
    (ln ~ '(ова|ева|ёва|ина|ая)$' or ln ~ '(ova|eva|yova|ina|aya)$') as ln_f,
    (fn ~ '(а|я|a|ia|ya)$') as fn_a,
    fn in ('саша', 'женя', 'валя', 'ника', 'мика', 'sasha', 'zhenya', 'valya', 'nika', 'mika') as fn_both,
    fn in ('никита', 'илья', 'савва', 'сава', 'лука', 'кузьма', 'фома', 'данила', 'гаврила', 'добрыня', 'миша', 'гоша', 'паша', 'дима', 'вова', 'коля', 'петя', 'ваня', 'толя', 'рома', 'митя', 'костя', 'слава', 'сева', 'юра', 'шуня', 'леша', 'алеша', 'алёша', 'сережа', 'серёжа', 'саба', 'гига', 'гога', 'дата', 'шота', 'зура', 'андриа', 'мустафа',
           'nikita', 'ilya', 'ilia', 'savva', 'sava', 'luka', 'danila', 'dobrynya', 'misha', 'gosha', 'pasha', 'dima', 'vova', 'kolya', 'petya', 'vanya', 'roma', 'mitya', 'kostya', 'slava', 'seva', 'yura', 'shunya', 'lesha', 'alesha', 'seryozha', 'saba', 'giga', 'goga', 'data', 'shota', 'zura', 'andria', 'mustafa') as fn_m,
    fn in ('мариам', 'нино', 'ани', 'кетеван', 'элене', 'тамар', 'мари', 'софи', 'любовь', 'mariam', 'nino', 'ani', 'ketevan', 'elene', 'tamar', 'mari', 'sofi') as fn_f
  from base b
)
select g.*,
  case
    when fn_both then null
    when fn_m then case when ln_f then null else 'm' end
    when ln_f and (fn_a or fn_f) then 'f'
    when ln_f then null
    when fn_f then 'f'
    when fn_a then null
    when fn ~ '^[а-яёa-z-]+$' then 'm'
    else null
  end as sure_sex
from guess g;

\echo 'Итог по группам (m — мальчики, f — девочки, пусто — под вопросом):'
select coalesce(group_name, 'без группы') as группа,
       count(*) filter (where sure_sex = 'm') as мальчики,
       count(*) filter (where sure_sex = 'f') as девочки,
       count(*) filter (where sure_sex is null) as под_вопросом
  from player_sex_guess group by 1 order by 1;

\echo 'Девочки (проверить глазами):'
select full_name, group_name from player_sex_guess where sure_sex = 'f' order by group_name, full_name;

\echo 'Под вопросом (поставить в форме «Данные ребенка»):'
select full_name, group_name from player_sex_guess where sure_sex is null order by group_name, full_name;

\if :apply
  update players p set sex = s.sure_sex
    from player_sex_guess s
   where s.id = p.id and s.sure_sex is not null and p.sex is null;
  \echo 'Пол записан.'
  commit;
\else
  rollback;
\endif
