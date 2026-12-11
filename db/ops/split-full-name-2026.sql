-- Разделяет players.full_name на player_profiles.last_name и first_name для игроков, у которых обе колонки пусты (публичная карточка берёт имя из first_name).
-- Условия: docs/acceptance/split-full-name-2026-12-11.md. Порядок полного имени «Фамилия Имя»; два слова: фамилия + имя; одно слово: только имя;
-- три слова только по списку ov (решение Павла 11.12): Daniel van Rhoon, Imanuel Charles McLure, Makhmad Ogly Reval. У этих трёх сервер (0209) пересоберёт full_name как «Фамилия Имя».
-- Порядок: 1) readonly-split-full-name-2026.sql; 2) do-блок ниже отдельным запуском (без begin/commit); 3) сверка в конце файла. Откат: rollback-split-full-name-2026.sql.
-- Скрипт ничего не пишет и останавливается, если клуб не один, нет профиля, нет правила для имени (три слова не из списка), новое полное имя совпало бы с другим игроком
-- или full_name изменился не у игроков из списка. Заполненные вручную колонки не перезаписываются. Повторный запуск ничего не меняет.
do $$
declare
  club uuid; n_club int; probs text := ''; n_upd int := 0; r record;
  ov jsonb := '{"Daniel van Rhoon":["Van Rhoon","Daniel"],"Imanuel Charles McLure":["Charles McLure","Imanuel"],"Makhmad Ogly Reval":["Ogly Reval","Makhmad"]}';
begin
  select count(*) into n_club from clubs;
  if n_club <> 1 then raise exception 'ожидался ровно один клуб, найдено %', n_club; end if;
  select id into club from clubs;
  drop table if exists pg_temp._split;
  create temp table _split on commit drop as
  select p.id, p.full_name, case when ov ? p.full_name then ov -> p.full_name ->> 0 when array_length(x.w, 1) = 2 then x.w[1] end as new_last,
         case when ov ? p.full_name then ov -> p.full_name ->> 1 when array_length(x.w, 1) = 2 then x.w[2] when array_length(x.w, 1) = 1 then x.w[1] end as new_first
  from players p join player_profiles pr on pr.player_id = p.id
  cross join lateral (select regexp_split_to_array(btrim(p.full_name), '\s+') as w) x
  where p.club_id = club and pr.first_name is null and pr.last_name is null;
  for r in select full_name from _split where new_first is null loop probs := probs || format(E'\n нет правила для имени «%s»', r.full_name); end loop;
  for r in select p.full_name from players p where p.club_id = club and not exists (select 1 from player_profiles pr where pr.player_id = p.id) loop probs := probs || format(E'\n у игрока «%s» нет профиля', r.full_name); end loop;
  for r in select s.full_name, s.new_last || ' ' || s.new_first as nf from _split s where s.new_last is not null and s.new_last || ' ' || s.new_first <> s.full_name
             and exists (select 1 from players o where o.club_id = club and o.id <> s.id and lower(btrim(o.full_name)) = lower(s.new_last || ' ' || s.new_first)) loop
    probs := probs || format(E'\n новое полное имя «%s» (было «%s») совпадает с другим игроком', r.nf, r.full_name);
  end loop;
  if probs <> '' then raise exception E'разделение имён остановлено, ничего не записано:%', probs; end if;
  update player_profiles pr set first_name = s.new_first, last_name = s.new_last from _split s where pr.player_id = s.id;
  get diagnostics n_upd = row_count;
  for r in select p.full_name, s.full_name as was from _split s join players p on p.id = s.id
           where p.full_name <> s.full_name and not (ov ? s.full_name) loop
    probs := probs || format(E'\n полное имя изменилось: «%s» → «%s»', r.was, r.full_name);
  end loop;
  if probs <> '' then raise exception E'разделение имён остановлено, ничего не записано:%', probs; end if;
  if n_upd <> (select count(*) from _split) then raise exception 'обновлено % строк, ожидалось %', n_upd, (select count(*) from _split); end if;
end $$;

-- Сверка после записи (отдельным запуском): пусто в колонках остаётся только у тех, кому правило не подошло (их быть не должно).
select count(*) filter (where pr.first_name is null and pr.last_name is null) as both_empty,
       count(*) filter (where pr.first_name is not null and pr.last_name is null) as only_first,
       count(*) filter (where pr.first_name is not null and pr.last_name is not null) as both_filled,
       count(*) filter (where pr.first_name is not null and pr.last_name is not null and p.full_name <> pr.last_name || ' ' || pr.first_name) as full_name_mismatch
from players p join player_profiles pr on pr.player_id = p.id;
