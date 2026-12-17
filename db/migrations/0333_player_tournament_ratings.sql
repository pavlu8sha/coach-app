-- Рейтинг игрока за турнир (этап 2, docs/MATCH_GRADES_PROGRESS_ACCEPTANCE.md, Т1–Т6).
--  * player_tournament_ratings(игрок): по каждому турниру игрока число оценённых матчей, среднее оценок тренера (1-5) и дата последнего
--    оценённого матча. Только чтение, новая функция; существующие функции и таблицы не меняются.
--  * В среднее входят матчи турнира, где игрок играл (played) и оценка есть; матчи без оценки, без игры и отменённые турниры не входят.
--    Турнир без оценок не выводится. Букву D…A+ и правило «от двух оценённых матчей» применяет экран (Т2, Т3).
--  * Доступ: администратор, тренер игрока, сам ребёнок и родитель с действующим доступом (parent_access_ok); другие родители, другой клуб и anon
--    получают отказ. Наружу не уходят id матчей, имена других игроков и суммы.
-- Откат: db/ops/rollback-0333-player-tournament-ratings.sql.

create or replace function player_tournament_ratings(p uuid)
returns table (tournament_id uuid, name text, team text, kind text, starts_on date, rated_matches integer, played_matches integer, avg_rating numeric, last_rated_on date)
language plpgsql stable security definer set search_path = public as $$
declare
  pl players;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into pl from players where id = p;
  if pl.id is null or not (is_admin() or is_coach_of_player(p) or is_self_player(p) or parent_access_ok(current_user_id(), p)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select t.id, t.name::text, t.team::text, t.kind::text, t.starts_on,
         count(*) filter (where mp.performance_rating is not null)::integer,
         count(*)::integer,
         round(avg(mp.performance_rating)::numeric, 2),
         max(m.played_on) filter (where mp.performance_rating is not null)
  from match_players mp
  join matches m on m.id = mp.match_id
  join tournaments t on t.id = m.tournament_id
  where mp.player_id = p and mp.played
    and t.club_id = pl.club_id and t.status <> 'cancelled'
  group by t.id, t.name, t.team, t.kind, t.starts_on
  having count(*) filter (where mp.performance_rating is not null) > 0
  order by coalesce(max(m.played_on) filter (where mp.performance_rating is not null), t.starts_on) desc nulls last, t.id;
end $$;
revoke execute on function player_tournament_ratings(uuid) from public, anon;
grant execute on function player_tournament_ratings(uuid) to authenticated;
