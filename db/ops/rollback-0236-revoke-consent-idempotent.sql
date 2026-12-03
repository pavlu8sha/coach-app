-- Откат 0236 (#889): возвращает revoke_consent из 0173, включая повторный аудит
-- и удаление link_requests на новой модели при повторном вызове.
-- Данные не затрагиваются.
begin;

create or replace function public.revoke_consent(p uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.current_user_id();
begin
  if me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if public.consent_new_model_for(me, p) then
    if not exists (select 1 from public.player_guardians where player_id = p and user_id = me) then raise exception 'link not found'; end if;
  else
    update public.player_guardians set consent_revoked_at = now()
     where player_id = p and user_id = me and consent_revoked_at is null;
    if not found then raise exception 'link not found'; end if;
  end if;
  perform public.revoke_parent_consent(p, 'data_processing');
  delete from public.link_requests where user_id = me and player_id = p;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
    values (me, 'revoke_consent', 'player_guardians', p, jsonb_build_object('player_id', p));
end $$;

revoke execute on function public.revoke_consent(uuid) from public, anon;
grant execute on function public.revoke_consent(uuid) to authenticated;

commit;
