-- 0342 (#762): атомарный лимит 5 ожидающих запросов на привязку. Условия: docs/acceptance/link-pending-limit-762.md.
-- request_link и retry_link считают pending и затем пишут; без общей блокировки две одновременные операции
-- при 4 ожидающих обе видели «4» и проходили (итог 6). Теперь обе функции до чтения link_requests берут
-- транзакционную advisory-блокировку по родителю: pg_advisory_xact_lock(hashtext('link_pending_limit'), hashtext(user_id)).
-- Порядок блокировок: request_link — rate_limits('link_flow:U') → advisory(U) → link_requests; retry_link — advisory(U) → link_requests.
-- cancel_link, decide_link, revoke_consent блокировку не берут (только уменьшают число ожидающих); цикла нет (разбор в условиях).
-- Тела — последние определения: request_link из 0066, retry_link из 0017 (grep -lEi "function +(public\.)?имя *\(").
-- Кроме блокировки (в retry_link чтение запроса уже под ней) логика не меняется: лимиты, проверки, тексты и коды ошибок.
-- Раз функции пересоздаются, они переводятся на search_path = '' с квалификацией public. (как 0247, ENGINEERING_SELFCHECK 2.1).
-- SECURITY DEFINER и сигнатуры прежние; CREATE OR REPLACE сохраняет права (authenticated, без anon/public).
-- Откат: db/ops/rollback-0342-link-pending-limit.sql.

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

create or replace function public.retry_link(r uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare req public.link_requests;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  -- #762: чтение запроса, подсчёт pending и обновление под одной блокировкой родителя (общей с request_link)
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('link_pending_limit'), pg_catalog.hashtext(public.current_user_id()::text));
  select * into req from public.link_requests where id = r and user_id = public.current_user_id() and status = 'rejected';
  if req.id is null then raise exception 'request not found or not rejected'; end if;
  if not exists (select 1 from public.consent_versions where version = req.consent_version and active) then raise exception 'consent required'; end if;
  if coalesce(req.decided_at, '-infinity') > now() - interval '1 day' then raise exception 'retry too soon'; end if;
  if (select count(*) from public.link_requests where user_id = public.current_user_id() and status = 'pending') >= 5 then
    raise exception 'too many pending requests';
  end if;
  update public.link_requests set status = 'pending', decided_at = null, decided_by = null where id = r;
end $$;
