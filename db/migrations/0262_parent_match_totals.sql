-- 0262 (#703): серверный агрегат матчей и голов для главной родителя.
-- Отдаёт по одной строке на каждого ребёнка из my_children(); чтение match_players остаётся под RLS,
-- поэтому функция SECURITY INVOKER. Семантика экрана: played=true для матчей, goals — по всем строкам.
-- Лимит PostgREST на клиентскую выборку больше не участвует.
create or replace function parent_match_totals()
returns table (player_id uuid, played int, goals int)
language sql stable security invoker set search_path = public as $$
  select c.player_id,
         count(*) filter (where mp.played)::int as played,
         coalesce(sum(mp.goals), 0)::int as goals
    from my_children() c
    left join match_players mp on mp.player_id = c.player_id
   group by c.player_id
   order by c.player_id
$$;

revoke execute on function parent_match_totals() from public, anon;
grant execute on function parent_match_totals() to authenticated;

create index if not exists match_players_player_id_idx on match_players (player_id);
