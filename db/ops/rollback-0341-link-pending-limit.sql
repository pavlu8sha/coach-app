-- Откат 0341 (#762): убрать блокировку link_pending_limit из request_link и retry_link.
-- Логика возвращается к 0066/0017 (подсчёт без блокировки, retry читает запрос до подсчёта). Закрытый search_path = ''
-- и квалификация public. сохраняются: откат не возвращает прежний search_path = public (ENGINEERING_SELFCHECK, раздел 5).
-- Права не меняются (CREATE OR REPLACE их сохраняет). После отката строка 0341 в db/ops/preflight.sql даёт NOT_APPLIED.

create or replace function public.request_link(p uuid, consent text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not public.rate_limit_hit('link_flow:' || public.current_user_id()::text, 5, 3600) then
    raise exception 'link request limit reached' using errcode = '54000';
  end if;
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

create or replace function public.retry_link(r uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare req public.link_requests;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into req from public.link_requests where id = r and user_id = public.current_user_id() and status = 'rejected';
  if req.id is null then raise exception 'request not found or not rejected'; end if;
  if not exists (select 1 from public.consent_versions where version = req.consent_version and active) then raise exception 'consent required'; end if;
  if coalesce(req.decided_at, '-infinity') > now() - interval '1 day' then raise exception 'retry too soon'; end if;
  if (select count(*) from public.link_requests where user_id = public.current_user_id() and status = 'pending') >= 5 then
    raise exception 'too many pending requests';
  end if;
  update public.link_requests set status = 'pending', decided_at = null, decided_by = null where id = r;
end $$;
