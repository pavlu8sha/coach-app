-- Откат записи составов зимних кубков 2026: удаляет только строки состава игроков из списков импорта (те же имена и замены ov, что в
-- import-winter-cups-rosters-2026.sql) в четырёх турнирах с external_id T26W-LABUCHA-U10-A, T26W-LABUCHA-U13-A, T26W-VAKHO-U9, T26W-VAKHO-U13-B.
-- Другие строки состава этих турниров (добавленные руками) и другие турниры не затрагиваются. Взнос турнира возвращается в 0 только если в нём не осталось строк.
-- Импорт не пишет поверх существующих строк, поэтому все строки из списков созданы им. Останавливается с ошибкой, ничего не удаляя, если по четырём турнирам есть платежи,
-- игрок из списка не найден однозначно или у его строки сумма не 100 или нет признака оплаты (значит, её меняли руками): тогда разберите вручную.
-- Игры и голы не затрагиваются (откат матчей: rollback-import-winter-cups-2026.sql). Выполнять одним запуском (do-блок без begin/commit).
do $$
declare
  club uuid; n_club int; n_pay int; probs text := ''; d_f int := 0; d_t int := 0; n int;
  tkeys text[] := array['T26W-LABUCHA-U10-A','T26W-LABUCHA-U13-A','T26W-VAKHO-U9','T26W-VAKHO-U13-B'];
  ov jsonb := '{"Parfenov-Broytman Mika":"Broytman-Parfenov Mika","Goltcev Max":"Goltsev Max","Sechko Ilia":"Siachko Ilia","Starostenko Tima":"Starostenko Timofey","Imnaishvili George":"Imnaishvili Giorgi","Krivopalov Timofey":"Krivolapov Timofey","Kiriyak Vova":"Kiriiak Vova","Sokovetc Sema":"Sokovets Semen","Lutikov Mart":"Luitikov Mart","Poilchuk George":"Podilchuk George"}';
  rosters jsonb := '{"T26W-LABUCHA-U10-A":["Kotov Rodion","Dialameh Kian","Parfenov-Broytman Mika","Livenskiy Sasha","Matusevich Matvey","Zinchenko Mark","Rudenko Egor","Bagulin Misha","Beresnev Fedor","Starostenko Tima","Khitarishvili Levan","Pankov Ivan","Poilchuk George","Zaporozhetc Egor"],"T26W-LABUCHA-U13-A":["Sokovetc Sema","Ishanov Sanzhar","Yaremchuk Vova","Malyi Ilia","Kobylskiy Misha","Kabanov Daniil","Holubov Denys","Chernyshov Peter","Omelchenko Egor","Rybchinskiy Daniil","Sumarokov Seva","Rak Dorian","Babilua Vaso","Kulinich Denis","Siachko Vladimir"],"T26W-VAKHO-U9":["Goltcev Max","Krivopalov Timofey","Perebeynos Roman","Semenov Misha","Slepakurov Egor","Pashkin Denis","Kyral Dzhan","Belich Luka","Sechko Ilia","Cherkasov Mikhail","Polosin Kirill","Kiriyak Vova","German Georgiy"],"T26W-VAKHO-U13-B":["Semenov Slava","Degtyarenko Daniil","Lutikov Mart","Voronov Artem","Vasilev Ivan","Stulnikov Yaroslav","Khambatov Fuad","Eliseev Evgeniy","Chebotarev Andrey","Zaripov Ruslan","Sevim Mert","Goldenzweig Filipp","Ugulava Sasha","Fedorov Evgeniy","Dvali Daniil","Bagulin Filipp","Pollack Veniamin","Imnaishvili George"]}';
  tk text; nm jsonb; key text; cands uuid[]; tid uuid; pid uuid; del jsonb := '[]'::jsonb; e jsonb; r record;
begin
  select count(*) into n_club from clubs;
  if n_club <> 1 then raise exception 'ожидался ровно один клуб, найдено %', n_club; end if;
  select id into club from clubs;
  select count(*) into n_pay from tournament_payments p join tournaments t on t.id = p.tournament_id where t.club_id = club and t.external_id = any (tkeys);
  if n_pay <> 0 then probs := probs || format(E'\n по четырём турнирам есть платежи: %s', n_pay); end if;
  for tk in select jsonb_object_keys(rosters) loop
    select t.id into tid from tournaments t where t.club_id = club and t.external_id = tk;
    if tid is null then continue; end if;
    for nm in select * from jsonb_array_elements(rosters -> tk) loop
      key := coalesce(ov ->> (nm #>> '{}'), nm #>> '{}');
      select array_agg(p.id) into cands from players p where p.club_id = club and lower(btrim(p.full_name)) = lower(btrim(key));
      if cardinality(cands) is distinct from 1 then
        probs := probs || format(E'\n %s: «%s» найдено %s, нужен ровно один', tk, nm #>> '{}', coalesce(cardinality(cands), 0));
        continue;
      end if;
      pid := cands[1];
      if exists (select 1 from tournament_fees f where f.tournament_id = tid and f.player_id = pid and (f.amount <> 100 or not f.paid)) then
        probs := probs || format(E'\n %s: строку %s правили руками (сумма не 100 или нет признака оплаты)', tk, nm #>> '{}');
      end if;
      del := del || jsonb_build_array(jsonb_build_object('t', tid, 'p', pid));
    end loop;
  end loop;
  if probs <> '' then raise exception E'откат остановлен, ничего не удалено:%', probs; end if;
  for e in select * from jsonb_array_elements(del) loop
    delete from tournament_fees f where f.tournament_id = (e ->> 't')::uuid and f.player_id = (e ->> 'p')::uuid and f.amount = 100 and f.paid;
    get diagnostics n = row_count;
    d_f := d_f + n;
  end loop;
  update tournaments t set fee = 0 where t.club_id = club and t.external_id = any (tkeys) and t.fee = 100 and not exists (select 1 from tournament_fees f where f.tournament_id = t.id);
  get diagnostics d_t = row_count;
  raise notice 'удалено строк состава: %, взнос возвращён у турниров: %', d_f, d_t;
end $$;

select t.external_id, t.fee, (select count(*) from tournament_fees f where f.tournament_id = t.id) as roster_left
  from tournaments t where t.external_id in ('T26W-LABUCHA-U10-A','T26W-LABUCHA-U13-A','T26W-VAKHO-U9','T26W-VAKHO-U13-B') order by t.external_id;
