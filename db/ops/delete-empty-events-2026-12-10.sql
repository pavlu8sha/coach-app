-- Удаление двух ПУСТЫХ ошибочных событий (создано 10.12 по ошибке): U10 «WINTER CHALLENGE CUP 2026» (чемпионат) и U11 «WINTER CHALLENGE CUP 2026» (фестиваль).
-- Правильные события (U10 cup, 14 в составе; U11 cup, 9 в составе) НЕ затрагиваются. Выполняет только Павел.
-- Запуск: блок 1 отдельно (должно быть 2 строки, везде 0), блок 2 отдельно (один do-блок), блок 3 отдельно (0 строк).
-- Блок 2 останавливается с ошибкой, если событий не два или хоть одно не пустое (игры, состав, платежи), и ничего не удаляет. Отката нет: события пустые.

-- 1) Только чтение
select t.id, t.team, t.kind, t.name, t.status,
       (select count(*) from matches m where m.tournament_id = t.id) as games,
       (select count(*) from tournament_fees f where f.tournament_id = t.id) as roster,
       (select count(*) from tournament_payments p where p.tournament_id = t.id) as payments
  from tournaments t
 where t.id in ('89ff0797-ec8f-4044-a58c-a2c2eec28bb1', '6110cb8b-b678-4f08-9e3f-628e63952fae');

-- 2) Удаление (одним запуском, без begin/commit)
do $$
declare n int; g int; r int; p int;
begin
  select count(*) into n from tournaments where (id = '89ff0797-ec8f-4044-a58c-a2c2eec28bb1' and team = 'U10' and kind = 'championship' and name = 'WINTER CHALLENGE CUP 2026') or (id = '6110cb8b-b678-4f08-9e3f-628e63952fae' and team = 'U11' and kind = 'festival' and name = 'WINTER CHALLENGE CUP 2026');
  if n <> 2 then raise exception 'ожидалось ровно 2 события, найдено %', n; end if;
  select count(*) into g from matches where tournament_id in ('89ff0797-ec8f-4044-a58c-a2c2eec28bb1', '6110cb8b-b678-4f08-9e3f-628e63952fae');
  select count(*) into r from tournament_fees where tournament_id in ('89ff0797-ec8f-4044-a58c-a2c2eec28bb1', '6110cb8b-b678-4f08-9e3f-628e63952fae');
  select count(*) into p from tournament_payments where tournament_id in ('89ff0797-ec8f-4044-a58c-a2c2eec28bb1', '6110cb8b-b678-4f08-9e3f-628e63952fae');
  if g <> 0 or r <> 0 or p <> 0 then raise exception 'события не пустые (игр %, состав %, платежей %): удаление остановлено', g, r, p; end if;
  delete from tournaments where id in ('89ff0797-ec8f-4044-a58c-a2c2eec28bb1', '6110cb8b-b678-4f08-9e3f-628e63952fae');
end $$;

-- 3) Сверка: 0 строк
select id, team, name from tournaments where id in ('89ff0797-ec8f-4044-a58c-a2c2eec28bb1', '6110cb8b-b678-4f08-9e3f-628e63952fae');
