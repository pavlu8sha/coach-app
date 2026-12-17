-- Откат 0341 (#762): вернуть request_link (тело 0066) и retry_link (тело 0017) без блокировки link_pending_limit.
-- Права не меняются (CREATE OR REPLACE их сохраняет). Проверка после отката: строка 0341 в db/ops/preflight.sql даёт NOT_APPLIED.

create or replace function request_link(p uuid, consent text) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not rate_limit_hit('link_flow:' || current_user_id()::text, 5, 3600) then
    raise exception 'link request limit reached' using errcode = '54000';
  end if;
  if not exists (select 1 from consent_versions where version = consent and active) then raise exception 'consent required'; end if;
  if not exists (select 1 from players where id = p and status = 'active') then raise exception 'player not found'; end if;
  if (select count(*) from link_requests where user_id = current_user_id() and status = 'pending') >= 5 then
    raise exception 'too many pending requests';
  end if;
  insert into link_requests (user_id, player_id, consent_version, consent_given_at)
    values (current_user_id(), p, consent, now())
    on conflict (user_id, player_id) do nothing;
  select id into rid from link_requests where user_id = current_user_id() and player_id = p;
  return rid;
end $$;

create or replace function retry_link(r uuid) returns void
language plpgsql security definer set search_path = public as $$
declare req link_requests;
begin
  if current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into req from link_requests where id = r and user_id = current_user_id() and status = 'rejected';
  if req.id is null then raise exception 'request not found or not rejected'; end if;
  if not exists (select 1 from consent_versions where version = req.consent_version and active) then raise exception 'consent required'; end if;
  if coalesce(req.decided_at, '-infinity') > now() - interval '1 day' then raise exception 'retry too soon'; end if;
  if (select count(*) from link_requests where user_id = current_user_id() and status = 'pending') >= 5 then
    raise exception 'too many pending requests';
  end if;
  update link_requests set status = 'pending', decided_at = null, decided_by = null where id = r;
end $$;
