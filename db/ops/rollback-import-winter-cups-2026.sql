-- Откат импорта зимних кубков 2026: удаляет матчи, составы (каскадом) и турниры с external_id 'T26W-%'.
-- Останавливается с ошибкой, если к этим турнирам привязаны взносы или платежи (тогда сначала разберите их вручную).
-- Выполнять одним запуском (do-блок без begin/commit). Проверка после: ожидается 0 строк.
do $$
declare n_fee int; n_pay int; n_sp int; d_m int; d_t int;
begin
  select count(*) into n_fee from tournament_fees f join tournaments t on t.id = f.tournament_id where t.external_id like 'T26W-%';
  select count(*) into n_pay from tournament_payments p join tournaments t on t.id = p.tournament_id where t.external_id like 'T26W-%';
  select count(*) into n_sp from match_fees f join matches m on m.id = f.match_id where m.external_id like 'T26W-%';
  if n_fee + n_pay + n_sp <> 0 then
    raise exception 'откат остановлен: у импортированных турниров есть взносы или платежи (tournament_fees %, tournament_payments %, match_fees %)', n_fee, n_pay, n_sp;
  end if;
  delete from matches where external_id like 'T26W-%';
  get diagnostics d_m = row_count;
  delete from tournaments where external_id like 'T26W-%';
  get diagnostics d_t = row_count;
  raise notice 'удалено: матчей %, турниров %', d_m, d_t;
end $$;

select (select count(*) from matches where external_id like 'T26W-%') as matches_left,
       (select count(*) from tournaments where external_id like 'T26W-%') as tournaments_left;
