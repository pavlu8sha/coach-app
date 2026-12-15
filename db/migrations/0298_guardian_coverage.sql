-- #901. One read-only snapshot, independent of the paginated player list.
begin;
create function public.guardian_coverage() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c uuid := public.club_event_current_club();
begin
  if public.is_admin() is not true or c is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name))
      from public.groups g where g.club_id = c
    ), '[]'::jsonb),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'group_id', p.group_id,
        'linked', exists (
          select from public.player_guardians pg
          where pg.player_id = p.id and public.parent_access_ok(pg.user_id, p.id)
        )
      ) order by p.full_name, p.id)
      from public.players p where p.club_id = c and p.status = 'active'
    ), '[]'::jsonb)
  );
end $$;
revoke all on function public.guardian_coverage() from public, anon, service_role;
grant execute on function public.guardian_coverage() to authenticated;
commit;
