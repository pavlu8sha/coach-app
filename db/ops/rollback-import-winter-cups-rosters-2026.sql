-- Откат записи составов зимних кубков 2026: удаляет строки состава турниров с external_id 'T26W-%' и возвращает взнос турниров в 0.
-- Останавливается с ошибкой, если по этим турнирам есть платежи или у какой-либо строки состава сумма не 100 или нет признака оплаты
-- (значит, её меняли руками после импорта): тогда разберите вручную. Игры и голы не затрагиваются (откат матчей: rollback-import-winter-cups-2026.sql).
-- Выполнять одним запуском (do-блок без begin/commit). Проверка после: ожидается 0 строк состава и взнос 0.
do $$
declare n_pay int; n_odd int; d_f int; d_t int;
begin
  select count(*) into n_pay from tournament_payments p join tournaments t on t.id = p.tournament_id where t.external_id like 'T26W-%';
  select count(*) into n_odd from tournament_fees f join tournaments t on t.id = f.tournament_id where t.external_id like 'T26W-%' and (f.amount <> 100 or not f.paid);
  if n_pay + n_odd <> 0 then
    raise exception 'откат остановлен: платежей по турнирам %, строк состава с суммой не 100 или без признака оплаты %', n_pay, n_odd;
  end if;
  delete from tournament_fees f using tournaments t where t.id = f.tournament_id and t.external_id like 'T26W-%';
  get diagnostics d_f = row_count;
  update tournaments set fee = 0 where external_id like 'T26W-%' and fee = 100;
  get diagnostics d_t = row_count;
  raise notice 'удалено строк состава: %, взнос возвращён у турниров: %', d_f, d_t;
end $$;

select t.external_id, t.fee, (select count(*) from tournament_fees f where f.tournament_id = t.id) as roster_left
  from tournaments t where t.external_id like 'T26W-%' order by t.external_id;
