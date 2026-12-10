-- Составы зимних кубков 2026 (заявка: кто был приглашён на турнир), 60 игроков, взнос 100 ₾ как уже оплаченный (исторический). Пропущены (в базе нет, решение Павла 10.12): Mikhaylenko Bogdan, Bykov Peter, Kazintsev Lev.
-- Условия приёмки: docs/acceptance/import-winter-cups-rosters-2026-2026-12-10.md. Решение Павла 10.12: состав без долга, взнос оплачен.
-- Платежей, долгов, баллов и уведомлений не создаётся: у строки состава paid = true без строк оплат (как у прежнего импорта, 0071).
-- Порядок: 1) readonly-import-winter-cups-rosters-2026-preview.sql; 2) do-блок ниже отдельным запуском (без begin/commit); 3) сверка в конце файла.
-- Откат: rollback-import-winter-cups-rosters-2026.sql. Скрипт останавливается и ничего не пишет, если игрок не найден или найден неоднозначно
-- (замены имён из списка Павла на написание в базе вписаны в ov, при необходимости добавьте свои), у турнира нет записи (сначала import-winter-cups-2026.sql),
-- у турнира взнос не 0 и не 100, или у игрока в этом турнире уже есть строка состава (любая). Повторный запуск поэтому останавливается и ничего не дублирует; откат удаляет только строки из этих списков.
do $$
declare
  club uuid; n_club int; v_fee numeric := 100;
  ov jsonb := '{"Parfenov-Broytman Mika":"Broytman-Parfenov Mika","Goltcev Max":"Goltsev Max","Sechko Ilia":"Siachko Ilia","Starostenko Tima":"Starostenko Timofey","Imnaishvili George":"Imnaishvili Giorgi","Krivopalov Timofey":"Krivolapov Timofey","Kiriyak Vova":"Kiriiak Vova","Sokovetc Sema":"Sokovets Semen","Lutikov Mart":"Luitikov Mart","Poilchuk George":"Podilchuk George"}';
  rosters jsonb := '{"T26W-LABUCHA-U10-A":["Kotov Rodion","Dialameh Kian","Parfenov-Broytman Mika","Livenskiy Sasha","Matusevich Matvey","Zinchenko Mark","Rudenko Egor","Bagulin Misha","Beresnev Fedor","Starostenko Tima","Khitarishvili Levan","Pankov Ivan","Poilchuk George","Zaporozhetc Egor"],"T26W-LABUCHA-U13-A":["Sokovetc Sema","Ishanov Sanzhar","Yaremchuk Vova","Malyi Ilia","Kobylskiy Misha","Kabanov Daniil","Holubov Denys","Chernyshov Peter","Omelchenko Egor","Rybchinskiy Daniil","Sumarokov Seva","Rak Dorian","Babilua Vaso","Kulinich Denis","Siachko Vladimir"],"T26W-VAKHO-U9":["Goltcev Max","Krivopalov Timofey","Perebeynos Roman","Semenov Misha","Slepakurov Egor","Pashkin Denis","Kyral Dzhan","Belich Luka","Sechko Ilia","Cherkasov Mikhail","Polosin Kirill","Kiriyak Vova","German Georgiy"],"T26W-VAKHO-U13-B":["Semenov Slava","Degtyarenko Daniil","Lutikov Mart","Voronov Artem","Vasilev Ivan","Stulnikov Yaroslav","Khambatov Fuad","Eliseev Evgeniy","Chebotarev Andrey","Zaripov Ruslan","Sevim Mert","Goldenzweig Filipp","Ugulava Sasha","Fedorov Evgeniy","Dvali Daniil","Bagulin Filipp","Pollack Veniamin","Imnaishvili George"]}';
  tk text; nm jsonb; key text; cands uuid[]; names text; tid uuid; pid uuid; probs text := ''; plan jsonb := '[]'::jsonb; n_new int := 0; n_t int := 0; e jsonb;
begin
  select count(*) into n_club from clubs;
  if n_club <> 1 then raise exception 'ожидался ровно один клуб, найдено %', n_club; end if;
  select id into club from clubs;
  for tk in select jsonb_object_keys(rosters) loop
    select t.id into tid from tournaments t where t.club_id = club and t.external_id = tk;
    if tid is null then probs := probs || format(E'\n турнир %s не найден: сначала выполните import-winter-cups-2026.sql', tk); continue; end if;
    if not exists (select 1 from tournaments t where t.id = tid and t.fee in (0, v_fee)) then probs := probs || format(E'\n у турнира %s взнос не 0 и не %s: разберите вручную', tk, v_fee); end if;
    for nm in select * from jsonb_array_elements(rosters -> tk) loop
      key := coalesce(ov ->> (nm #>> '{}'), nm #>> '{}');
      select array_agg(p.id) into cands from players p where p.club_id = club and lower(btrim(p.full_name)) = lower(btrim(key));
      if cardinality(cands) = 1 then
        pid := cands[1];
        e := jsonb_build_object('t', tid, 'p', pid);
        if plan @> jsonb_build_array(e) then probs := probs || format(E'\n %s: игрок %s указан дважды', tk, nm #>> '{}'); end if;
        plan := plan || e;
        if exists (select 1 from tournament_fees f where f.tournament_id = tid and f.player_id = pid) then
          probs := probs || format(E'\n %s: у игрока %s уже есть строка состава; импорт не пишет поверх существующих, иначе откат удалил бы то, что создал не он', tk, nm #>> '{}');
        end if;
      else
        select string_agg(p.full_name || ' (' || coalesce(g.name, 'без группы') || ', ' || p.status || ')', '; ') into names from players p left join groups g on g.id = p.group_id
          where p.club_id = club and lower(left(p.full_name, 4)) = lower(left(key, 4));
        probs := probs || format(E'\n %s: «%s» найдено %s, нужен ровно один. Похожие по первым буквам: %s', tk, nm #>> '{}', coalesce(cardinality(cands), 0), coalesce(names, 'нет'));
      end if;
    end loop;
  end loop;
  if probs <> '' then raise exception E'импорт составов остановлен, ничего не записано:%', probs; end if;
  for tk in select jsonb_object_keys(rosters) loop
    update tournaments t set fee = v_fee where t.club_id = club and t.external_id = tk and t.fee <> v_fee;
  end loop;
  for e in select * from jsonb_array_elements(plan) loop
    insert into tournament_fees (tournament_id, player_id, amount, paid) values ((e ->> 't')::uuid, (e ->> 'p')::uuid, v_fee, true) on conflict do nothing;
    if found then n_new := n_new + 1; end if;
  end loop;
  raise notice 'добавлено в составы: %, всего в заявках: %', n_new, jsonb_array_length(plan);
end $$;

-- Сверка (отдельным запуском). Ожидается: в составах 60 (14 + 15 + 13 + 18), все по 100 и оплачено, платежей и неоплаченных 0, взнос турниров 100.
select t.external_id, t.fee as tournament_fee, count(f.player_id) as roster, count(f.player_id) filter (where f.amount = 100 and f.paid) as paid_100,
       count(f.player_id) filter (where not f.paid or f.amount <> 100) as not_ok,
       (select count(*) from tournament_payments p where p.tournament_id = t.id) as payments
  from tournaments t left join tournament_fees f on f.tournament_id = t.id
 where t.external_id like 'T26W-%'
 group by t.id, t.external_id, t.fee order by t.external_id;
