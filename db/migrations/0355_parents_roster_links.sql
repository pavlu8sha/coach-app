-- 0355 (#1331): экран администратора «Родители» показывает связь родителя с ребенком как «Привязан»,
-- только если у родителя есть доступ к ребенку по тому же правилу, что и на сервере (parent_access_ok, 0173):
-- новая модель согласий или прежние правила с отзывом. Строка player_guardians сама по себе доступа не означает.
-- Функция только читает и отдает пары (родитель, ребенок) с действующим доступом. Права не расширяются:
-- вызывать может только администратор (is_admin), anon и прочие роли не получают.
begin;

create or replace function public.parents_roster_links()
returns table (user_id uuid, player_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.current_user_id() is null or not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select g.user_id, g.player_id
      from public.player_guardians g
     where public.parent_access_ok(g.user_id, g.player_id)
     order by g.user_id, g.player_id;
end $$;

revoke execute on function public.parents_roster_links() from public, anon, authenticated, service_role;
grant execute on function public.parents_roster_links() to authenticated;

commit;
