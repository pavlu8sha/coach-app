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
  select u.club_id into c from public.users u
  where u.id = public.current_user_id() and u.is_admin;
  if c is null or not exists (select from public.clubs where id = c) then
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
          join public.users u on u.id = pg.user_id
          where pg.player_id = p.id and (u.club_id = c or u.club_id is null)
            and public.parent_access_ok(pg.user_id, p.id)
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
