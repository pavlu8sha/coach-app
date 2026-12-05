begin;
create or replace function match_tournaments()
returns table (match_id uuid, tournament_id uuid, tournament_name text, tournament_kind text, match_kind text)
language sql stable security invoker set search_path = public as $$
  select m.id, m.tournament_id, l.name, l.kind, m.kind
  from matches m
  left join lateral tournament_label(m.tournament_id) l on m.tournament_id is not null
$$;
drop function if exists match_tournaments(uuid[]);
revoke execute on function match_tournaments() from public, anon;
grant execute on function match_tournaments() to authenticated;
commit;
