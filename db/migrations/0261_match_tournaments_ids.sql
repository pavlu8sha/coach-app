create or replace function match_tournaments(p_match_ids uuid[])
returns table (match_id uuid, tournament_id uuid, tournament_name text, tournament_kind text, match_kind text)
language sql stable security invoker set search_path = public as $$
  with selected as (
    select m.id, m.tournament_id, m.kind
    from matches m
    where p_match_ids is null or m.id = any(p_match_ids)
  ), labels as (
    select d.tournament_id, l.name, l.kind
    from (select distinct tournament_id from selected where tournament_id is not null) d
    cross join lateral tournament_label(d.tournament_id) l
  )
  select s.id, s.tournament_id, l.name, l.kind, s.kind
  from selected s
  left join labels l on l.tournament_id = s.tournament_id
$$;

create or replace function match_tournaments()
returns table (match_id uuid, tournament_id uuid, tournament_name text, tournament_kind text, match_kind text)
language sql stable security invoker set search_path = public as $$
  select * from match_tournaments(null::uuid[])
$$;

revoke execute on function match_tournaments(), match_tournaments(uuid[]) from public, anon;
grant execute on function match_tournaments(), match_tournaments(uuid[]) to authenticated;
