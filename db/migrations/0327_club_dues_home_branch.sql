-- All Debts: enrich the existing report, without changing its scope or accounting.
create function public.club_dues_home_branch()
returns table (player_id uuid, full_name text, player_status text, group_name text, kind text, ref_id text,
  detail text, extra text, on_date date, location text, due numeric, paid numeric, debt numeric, home_location text)
language sql stable security invoker set search_path = '' as $$
  select d.*, g.location
    from public.club_dues() d
    left join public.players p on p.id = d.player_id
    left join public.groups g on g.id = p.group_id and g.club_id = p.club_id
   order by d.full_name, d.kind, d.on_date nulls last, d.ref_id
$$;
revoke all on function public.club_dues_home_branch() from public, anon, authenticated, service_role;
grant execute on function public.club_dues_home_branch() to authenticated;
