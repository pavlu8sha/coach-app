-- 0334 (#951, первая пачка): RLS-помощники has_location_admin, my_locations, my_children, my_tournaments
-- переводятся на новый стандарт SECURITY DEFINER: search_path пустой, все объекты квалифицированы схемой.
-- Логика, сигнатуры, результаты и права не меняются (create or replace сохраняет GRANT).
begin;

create or replace function public.has_location_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.location_admins la where la.user_id = public.current_user_id())
$$;

create or replace function public.my_locations() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(la.location order by la.location), '{}'::text[]) from public.location_admins la where la.user_id = public.current_user_id()
$$;

create or replace function public.my_children()
returns table(player_id uuid, full_name text, group_id uuid, group_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select p.id, p.full_name, p.group_id, gr.name
    from public.player_guardians g
    join public.players p on p.id = g.player_id
    left join public.groups gr on gr.id = p.group_id
   where g.user_id = public.current_user_id() and public.parent_access_ok(g.user_id, g.player_id)
   order by p.full_name, p.id;
end $$;

create or replace function public.my_tournaments()
returns table(id uuid, team text, kind text, name text, starts_on date, games integer, status text, cancel_reason text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.team, t.kind, t.name, t.starts_on,
    (select count(*)::int from public.matches m where m.tournament_id = t.id),
    t.status, t.cancel_reason
  from public.tournaments t
  where exists (
    select 1
    from public.tournament_fees f
    join public.player_guardians pg on pg.player_id = f.player_id
    where f.tournament_id = t.id
      and pg.user_id = auth.uid()
      and public.parent_access_ok(pg.user_id, pg.player_id)
  )
  order by t.starts_on desc nulls last, t.name;
$$;

commit;
