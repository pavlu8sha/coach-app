-- #901: read-only snapshot of active players and confirmed parent links, independent of list pagination.
begin;

create function public.guardian_coverage() returns jsonb
language plpgsql stable security definer set search_path = '' as $coverage$
declare
  c uuid;
begin
  if public.is_admin() is not true then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  c := public.club_event_current_club();
  if c is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name) order by g.name, g.id)
      from public.groups g
      where g.club_id = c
    ), '[]'::jsonb),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'group_id', g.id,
        'linked', exists (
          select from public.player_guardians pg
          where pg.player_id = p.id and public.parent_access_ok(pg.user_id, p.id)
        )
      ) order by p.full_name, p.id)
      from public.players p
      left join public.groups g on g.id = p.group_id and g.club_id = c
      where p.club_id = c and p.status = 'active'
    ), '[]'::jsonb)
  );
end;
$coverage$;

revoke all on function public.guardian_coverage() from public, anon, authenticated, service_role;
grant execute on function public.guardian_coverage() to authenticated;

commit;
