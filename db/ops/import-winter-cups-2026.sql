-- Импорт зимних кубков 2026 (Labucha cup, Vakho cup) только для статистики: 4 турнира, 15 матчей, голы бомбардиров.
-- Условия приёмки: docs/acceptance/import-winter-cups-2026-2026-12-10.md. Баллы, взносы, платежи не создаются.
-- Порядок: 1) readonly-import-winter-cups-2026-preview.sql; 2) do-блок ниже отдельным запуском (без begin/commit);
-- 3) сверка из конца файла отдельным запуском. Откат: rollback-import-winter-cups-2026.sql.
-- Игрок ищется только в группах команды (U9 = U9-A и U9-B). Поиск по всему клубу разрешён лишь для явного списка fb («команда|фамилия»),
-- иначе однофамилец из другой возрастной группы получил бы голы; для остальных случаев используйте ov.
-- Неоднозначных игроков скрипт не угадывает: он останавливается и ничего не пишет. Тогда впишите замену в ov
-- (формат: {"U10-A|Kotov": "Полное имя игрока"}; значение "-" означает: бомбардира в базе нет, его голы не записывать) и запустите снова. Повторный запуск ничего не дублирует.
do $$
declare
  club uuid; n_club int;
  ov jsonb := '{}'::jsonb;
  fb jsonb := '["U10-A|Khitarishvili"]';
  rx jsonb := '{"Yaremchuk":"yarem","Kabanov":"kaban","Omelchenko":"omel","Sechko":"se?chko|siachko|sia?chk","Kotov":"kotov","Matusevich":"matus","Parfenov":"parfen","Khitarishvili":"k?hitar","Zaporozhets":"zaporozhet","Dialameh":"dial|dilam","Kyral":"kyral|kiral","Goltsev":"gol[tc]"}';
  tours jsonb := '[{"x":"T26W-LABUCHA-U13-A","name":"Labucha cup","team":"U13-A","from":"2026-01-17"},{"x":"T26W-LABUCHA-U10-A","name":"Labucha cup","team":"U10-A","from":"2026-01-31"},{"x":"T26W-VAKHO-U9","name":"Vakho cup","team":"U9","from":"2026-02-01"},{"x":"T26W-VAKHO-U13-B","name":"Vakho cup","team":"U13-B","from":"2026-01-31"}]';
  ms jsonb := '[{"t":"T26W-LABUCHA-U13-A","team":"U13-A","d":"2026-01-17","opp":"Vere","gf":3,"ga":2,"sc":[["Yaremchuk",2],["Kabanov",1]]},{"t":"T26W-LABUCHA-U13-A","team":"U13-A","d":"2026-01-31","opp":"Golden","gf":1,"ga":2,"sc":[["Omelchenko",1]]},{"t":"T26W-LABUCHA-U13-A","team":"U13-A","d":"2026-02-01","opp":"Iberia","gf":1,"ga":9,"sc":[["Sechko",1]]},{"t":"T26W-LABUCHA-U10-A","team":"U10-A","d":"2026-01-31","opp":"Vere","gf":8,"ga":4,"sc":[["Kotov",3],["Matusevich",2],["Parfenov",1],["Khitarishvili",1],["Zaporozhets",1]]},{"t":"T26W-LABUCHA-U10-A","team":"U10-A","d":"2026-02-01","opp":"Mtawminda","gf":5,"ga":2,"sc":[["Kotov",2],["Parfenov",1],["Khitarishvili",1],["Matusevich",1]]},{"t":"T26W-LABUCHA-U10-A","team":"U10-A","d":"2026-02-07","opp":"Golden","gf":4,"ga":6,"sc":[["Parfenov",2],["Matusevich",1],["Dialameh",1]]},{"t":"T26W-LABUCHA-U10-A","team":"U10-A","d":"2026-02-08","opp":"Vikings","gf":5,"ga":0,"sc":[["Matusevich",2],["Parfenov",2],["Kotov",1]]},{"t":"T26W-LABUCHA-U10-A","team":"U10-A","d":"2026-02-12","opp":"Didube","gf":2,"ga":1,"sc":[["Dialameh",1]]},{"t":"T26W-LABUCHA-U10-A","team":"U10-A","d":"2026-02-14","opp":"Junker","gf":0,"ga":7,"sc":[]},{"t":"T26W-VAKHO-U9","team":"U9","d":"2026-02-01","opp":"Sansona","gf":0,"ga":5,"sc":[]},{"t":"T26W-VAKHO-U9","team":"U9","d":"2026-02-08","opp":"Gldani","gf":1,"ga":6,"sc":[["Kyral",1]]},{"t":"T26W-VAKHO-U9","team":"U9","d":"2026-02-15","opp":"Vazisubani","gf":1,"ga":2,"sc":[["Goltsev",1]]},{"t":"T26W-VAKHO-U13-B","team":"U13-B","d":"2026-01-31","opp":"Mimino-2","gf":1,"ga":4,"sc":[]},{"t":"T26W-VAKHO-U13-B","team":"U13-B","d":"2026-02-07","opp":"Lomebi","gf":1,"ga":5,"sc":[]},{"t":"T26W-VAKHO-U13-B","team":"U13-B","d":"2026-02-15","opp":"Sansona","gf":0,"ga":17,"sc":[]}]';
  m jsonb; s jsonb; tid uuid; mid uuid; cands uuid[]; names text; probs text := ''; res jsonb := '{}'::jsonb; key text; x text; n_tour int := 0; n_match int := 0; n_pl int := 0;
begin
  select count(*) into n_club from clubs;
  if n_club <> 1 then raise exception 'ожидался ровно один клуб, найдено %', n_club; end if;
  select id into club from clubs;
  for m in select * from jsonb_array_elements(tours) loop
    if not exists (select 1 from groups g where g.club_id = club and (g.name = m->>'team' or g.name like (m->>'team') || '-%')) then probs := probs || format(E'\nгруппа не найдена: %s', m->>'team'); end if;
    if exists (select 1 from tournaments t where t.club_id = club and t.external_id = m->>'x') and not exists (select 1 from tournaments t where t.club_id = club and t.external_id = m->>'x' and t.team = m->>'team' and t.kind = 'festival' and t.name is not distinct from m->>'name' and t.starts_on = (m->>'from')::date and t.status = 'finished' and t.fee in (0, 100)) then
      probs := probs || format(E'\nтурнир %s уже есть, но поля отличаются от импортируемых (команда, тип, название, дата начала, статус или взнос): разберите вручную', m->>'x');
    end if;
  end loop;
  for m in select * from jsonb_array_elements(ms) loop
    x := 'T26W-' || (m->>'team') || '-' || replace(m->>'d', '-', '');
    if exists (select 1 from matches z where z.club_id = club and z.external_id = x) and not exists (select 1 from matches z join tournaments tt on tt.id = z.tournament_id where z.club_id = club and z.external_id = x and z.team = m->>'team' and z.played_on = (m->>'d')::date and z.opponent is not distinct from m->>'opp' and z.goals_for = (m->>'gf')::int and z.goals_against = (m->>'ga')::int and z.kind = 'game' and tt.club_id = club and tt.external_id = m->>'t') then
      probs := probs || format(E'\nматч %s уже есть, но поля отличаются от импортируемых (команда, дата, соперник, счёт, тип или турнир): разберите вручную', x);
    end if;
    if exists (select 1 from matches z where z.club_id = club and z.team = m->>'team' and z.played_on = (m->>'d')::date and lower(coalesce(z.opponent, '')) = lower(m->>'opp') and z.external_id is distinct from ('T26W-' || (m->>'team') || '-' || replace(m->>'d', '-', ''))) then
      probs := probs || format(E'\nматч уже есть под другим external_id: %s %s %s', m->>'team', m->>'d', m->>'opp');
    end if;
    for s in select * from jsonb_array_elements(m->'sc') loop
      key := (m->>'team') || '|' || (s->>0);
      if res ? key then continue; end if;
      if ov ? key and ov->>key = '-' then
        res := res || jsonb_build_object(key, null);
        continue;
      end if;
      if ov ? key then
        select array_agg(p.id) into cands from players p where p.club_id = club and p.full_name = ov->>key;
      else
        select array_agg(p.id) into cands from players p join groups g on g.id = p.group_id where p.club_id = club and (g.name = m->>'team' or g.name like (m->>'team') || '-%') and p.full_name ~* ('(^|[\s-])(' || (rx->>(s->>0)) || ')');
        if cands is null and fb @> to_jsonb(key) then
          select array_agg(p.id) into cands from players p where p.club_id = club and p.full_name ~* ('(^|[\s-])(' || (rx->>(s->>0)) || ')');
        end if;
      end if;
      if cardinality(cands) = 1 then
        res := res || jsonb_build_object(key, cands[1]);
      else
        select string_agg(p.full_name || ' (' || coalesce(g.name, 'без группы') || ', ' || p.status || ', ' || coalesce(p.birth_date::text, 'дата рождения не указана') || ')', '; ') into names from players p left join groups g on g.id = p.group_id where p.club_id = club and p.full_name ~* ('(^|[\s-])(' || (rx->>(s->>0)) || ')');
        probs := probs || format(E'\n%s: в группах команды найдено %s, нужен ровно один (игрок из другой группы допускается только через ov или fb). Кандидаты по фамилии: %s', key, coalesce(cardinality(cands), 0), coalesce(names, 'нет'));
      end if;
    end loop;
  end loop;
  if probs <> '' then raise exception E'импорт остановлен, ничего не записано:%', probs; end if;
  for m in select * from jsonb_array_elements(tours) loop
    insert into tournaments (club_id, external_id, team, kind, name, fee, starts_on, status)
      values (club, m->>'x', m->>'team', 'festival', m->>'name', 0, (m->>'from')::date, 'finished')
      on conflict (club_id, external_id) do nothing;
    if found then n_tour := n_tour + 1; end if;
  end loop;
  for m in select * from jsonb_array_elements(ms) loop
    x := 'T26W-' || (m->>'team') || '-' || replace(m->>'d', '-', '');
    if exists (select 1 from matches z where z.club_id = club and z.external_id = x) then continue; end if;
    select t.id into tid from tournaments t where t.club_id = club and t.external_id = m->>'t';
    insert into matches (club_id, played_on, team, opponent, goals_for, goals_against, tournament_id, kind, external_id)
      values (club, (m->>'d')::date, m->>'team', m->>'opp', (m->>'gf')::int, (m->>'ga')::int, tid, 'game', x)
      returning id into mid;
    n_match := n_match + 1;
    for s in select * from jsonb_array_elements(m->'sc') loop
      if res->>((m->>'team') || '|' || (s->>0)) is null then continue; end if;
      insert into match_players (match_id, player_id, played, goals)
        values (mid, (res->>((m->>'team') || '|' || (s->>0)))::uuid, true, (s->>1)::int);
      n_pl := n_pl + 1;
    end loop;
  end loop;
  raise notice 'записано: турниров %, матчей %, бомбардиров %', n_tour, n_match, n_pl;
end $$;

-- Сверка (отдельным запуском). Ожидается: турниров 4, матчей 15, строк составов 22, голов 30, начислений 0.
select (select count(*) from tournaments where external_id like 'T26W-%') as tournaments,
       (select count(*) from matches where external_id like 'T26W-%') as matches,
       (select count(*) from match_players mp join matches m on m.id = mp.match_id where m.external_id like 'T26W-%') as scorers,
       (select coalesce(sum(mp.goals), 0) from match_players mp join matches m on m.id = mp.match_id where m.external_id like 'T26W-%') as goals,
       (select count(*) from points_ledger l join matches m on m.id = l.source_id where l.source_type = 'match' and m.external_id like 'T26W-%') as points_rows,
       (select count(*) from match_fees f join matches m on m.id = f.match_id where m.external_id like 'T26W-%') as fee_rows,
       (select count(*) from tournament_fees f join tournaments t on t.id = f.tournament_id where t.external_id like 'T26W-%') as tournament_fee_rows;
