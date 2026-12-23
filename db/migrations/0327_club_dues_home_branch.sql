-- All Debts: enrich the existing report without changing its scope or accounting.
-- A JSON scalar is not truncated by PostgREST's set-returning row limit.
begin;
create function public.club_dues_home_branch()
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('count', count(*),
    'rows', coalesce(jsonb_agg(to_jsonb(d) || jsonb_build_object('home_location', g.location)
      order by d.full_name, d.kind, d.on_date nulls last, d.ref_id, d.player_id), '[]'::jsonb))
    from public.club_dues() d
    left join public.players p on p.id = d.player_id
    left join public.groups g on g.id = p.group_id and g.club_id = p.club_id
$$;
revoke all on function public.club_dues_home_branch() from public, anon, authenticated, service_role;
grant execute on function public.club_dues_home_branch() to authenticated;
commit;
