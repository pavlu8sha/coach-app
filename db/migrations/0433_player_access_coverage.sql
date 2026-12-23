-- #1362. Extend the existing admin-only snapshot without changing the 0365 contract.
begin;
create function public.player_access_coverage() returns jsonb
language plpgsql stable security definer set search_path = '' as $coverage$
declare
  snapshot jsonb;
  club uuid;
begin
  -- guardian_coverage enforces the admin's confirmed club and active roster.
  snapshot := public.guardian_coverage();
  select u.club_id into strict club from public.users u
    where u.id = public.current_user_id() and u.is_admin and u.club_id is not null;
  -- redeem_child_code creates child_links. As in is_self_player, a live
  -- guardian grant must remain. A code or role by itself grants nothing.
  return jsonb_set(snapshot, '{players}', coalesce((
    select jsonb_agg(row_data || jsonb_build_object('child_active',
      (row_data->>'linked')::boolean and exists (
        select from public.child_links l
        join public.users u on u.id = l.user_id
        where l.player_id = (row_data->>'id')::uuid
          and u.chosen_role = 'child' and (u.club_id = club or u.club_id is null)
      )
    ) order by ord)
    from jsonb_array_elements(snapshot->'players') with ordinality as roster(row_data, ord)
  ), '[]'::jsonb));
end;
$coverage$;
revoke all on function public.player_access_coverage() from public, anon, authenticated, service_role;
grant execute on function public.player_access_coverage() to authenticated;
commit;
