-- Откат 0421 (#1236): группы и доступ из приложения. Назначенные права, группы и владельцы остаются.
drop function if exists public.club_access_set(uuid, boolean, text[]), public.club_access_list(text), public.club_access_locations(uuid),
  public.group_delete(uuid), public.group_save(uuid, text, text, boolean), public.group_admin_list(), public.group_is_empty(uuid), public.group_name_used(uuid);
-- club_admin_grant из 0387
create or replace function public.club_admin_grant(p_invite text, p_telegram_id bigint)
returns table (user_id uuid, display_name text, club_title text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare c uuid; t text; u public.users;
begin
  select p.club_id, p.title into c, t from public.club_profile p where p.invite_code = lower(btrim(coalesce(p_invite, '')));
  if c is null then raise exception 'club not found' using errcode = 'P0002'; end if;
  select x.* into u from public.users x where x.telegram_id = p_telegram_id and x.club_id = c for update;
  if u.id is null then raise exception 'user not found in this club: open the invite link first' using errcode = 'P0002'; end if;
  if not u.is_admin then
    update public.users x set is_admin = true where x.id = u.id;
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (null, 'change', 'users', u.id, jsonb_build_object('is_admin', false), jsonb_build_object('is_admin', true, 'club_id', c));
  end if;
  return query select u.id, u.display_name, t;
end $$;
revoke all on function public.club_admin_grant(text, bigint) from public, anon, authenticated;
grant execute on function public.club_admin_grant(text, bigint) to service_role;
