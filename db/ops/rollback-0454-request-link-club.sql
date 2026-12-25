-- Откат 0454: request_link снова из 0342, без проверки клуба ребёнка. Права не меняются.

create or replace function public.request_link(p uuid, consent text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.rate_limit_hit('link_flow:' || public.current_user_id()::text, 5, 3600) then
    raise exception 'link request limit reached' using errcode = '54000';
  end if;
  -- #762: подсчёт pending и вставка под одной блокировкой родителя (общей с retry_link)
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('link_pending_limit'), pg_catalog.hashtext(public.current_user_id()::text));
  if not exists (select 1 from public.consent_versions where version = consent and active) then raise exception 'consent required'; end if;
  if not exists (select 1 from public.players where id = p and status = 'active') then raise exception 'player not found'; end if;
  if (select count(*) from public.link_requests where user_id = public.current_user_id() and status = 'pending') >= 5 then
    raise exception 'too many pending requests';
  end if;
  insert into public.link_requests (user_id, player_id, consent_version, consent_given_at)
    values (public.current_user_id(), p, consent, now())
    on conflict (user_id, player_id) do nothing;
  select id into rid from public.link_requests where user_id = public.current_user_id() and player_id = p;
  return rid;
end $$;
