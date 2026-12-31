-- 0461 (#712, вместо 0330 из #1189): журнал уведомлений администратора своего клуба. Условия: docs/acceptance/notification-journal-0461.md, Ж1–Ж10.
-- Только чтение очереди; ничего не отправляет. Требует 0336 (счетчик), 0247 (club_event_current_club), 0429 (пояс клуба).
-- Можно применить повторно. Откат: db/ops/rollback-0461-notification-journal.sql.

do $m$
begin
  if to_regprocedure('public.notifications_failed_recent()') is null then raise exception '0461: сначала примените 0336'; end if;
  if to_regprocedure('public.club_tz_of(uuid)') is null then raise exception '0461: сначала примените 0429'; end if;
end $m$;

-- Ж5. Клуб, из которого пришло уведомление. Неоднозначно — null: по нынешнему клубу получателя его потом не восстановить.
create or replace function public.notification_club_of(u uuid, pls uuid[]) returns uuid
language sql stable security definer set search_path = '' as $$
  select case
    when coalesce(cardinality(pls), 0) > 0 then
      (select case when count(*) = (select count(distinct x) from unnest(pls) x) and count(distinct p.club_id) = 1 then min(p.club_id::text)::uuid end
         from public.players p where p.id = any (pls))
    else (
      with own as (
        select a.club_id from public.users a where a.id = u and a.club_id is not null
        union select p.club_id from public.player_guardians g join public.players p on p.id = g.player_id where g.user_id = u
      )
      select case (select count(*) from own)
        when 1 then (select o.club_id from own o)
        when 0 then (select min(c.id::text)::uuid from public.clubs c having count(*) = 1)
      end)
  end
$$;

do $m$
begin
  if exists (select 1 from pg_catalog.pg_attribute where attrelid = 'public.notifications'::regclass and attname = 'club_id' and not attisdropped) then return; end if;
  alter table public.notifications add column club_id uuid references public.clubs(id) on delete set null;
  -- Один раз, пока люди не переходили между клубами. При повторном применении неподтвержденные строки остаются неподтвержденными.
  update public.notifications n set club_id = public.notification_club_of(n.user_id, n.player_ids);
end $m$;

create or replace function public.notifications_set_club() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.club_id is null then new.club_id := public.notification_club_of(new.user_id, new.player_ids); end if;
  return new;
end $$;
drop trigger if exists notifications_set_club on public.notifications;
create trigger notifications_set_club before insert on public.notifications for each row execute function public.notifications_set_club();

-- Ж1, Ж6. Единственное правило «уведомления клуба» для счетчика и журнала. Границы времени включительно.
create or replace function public.notification_club_rows(c uuid, since timestamptz, until timestamptz) returns setof public.notifications
language sql stable security definer set search_path = '' as $$
  select n.* from public.notifications n
   where n.created_at >= since and n.created_at <= until
     and (n.club_id = c
       or (n.club_id is null and n.user_id in (
             select u.id from public.users u where u.club_id = c or (u.club_id is null and (select count(*) from public.clubs) = 1)
             union select g.user_id from public.player_guardians g join public.players p on p.id = g.player_id where p.club_id = c)))
$$;

-- Счетчик «Требует внимания» (0336): период, статус и доступ прежние, строки из общего правила.
create or replace function public.notifications_failed_recent() returns integer
language plpgsql stable security definer set search_path = '' as $$
declare c uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select count(*)::int from public.notification_club_rows(c, now() - interval '7 days', 'infinity') n where n.state = 'failed');
end $$;

-- Ж7. Очистка до обрезки; строка с секретом скрывается целиком.
create or replace function public.notification_journal_clean(value text) returns text
language sql immutable strict set search_path = '' as $$
  select case when value ~* '(код|code|token|secret|пароль|bearer|authorization)[ :_-]*[\r\n]' then '•••'
    else string_agg(case
      when line ~* '(authorization|bearer|token|password|secret|пароль|код(а|ом)?[[:space:]:-]|\m(code|otp|pin|apikey|api_key|key|sig)\M|[0-9]{5,}:[a-zA-Z0-9_-]+|[A-Za-z0-9_-]{28,})' then '•••'
      else regexp_replace(line, '(https?://|tg://|t[.]me/|www[.])[^[:space:]]+|[^[:space:]]*@[[:alnum:]_.+-]+|[+]?[0-9]([ ().-]*[0-9]){5,}', '•••', 'gi') end,
      E'\n' order by idx) end
  from regexp_split_to_table(value, E'[\r\n]') with ordinality as parts(line, idx)
$$;

create or replace function public.notification_journal_reason(err text) returns text
language sql immutable strict set search_path = '' as $$
  select case
    when err = 'consent' then 'consent'
    when err = 'consent_check_error' then 'check'
    when err = 'stalled' or err like 'stalled:%' then 'stalled'
    when err ilike '%bot was blocked by the user%' then 'blocked'
    when err ilike '%chat not found%' then 'chat'
    when err ilike '%too many requests%' then 'rate'
    when err ~* 'timeout|timed out' then 'timeout'
    else 'unknown' end
$$;

create or replace function public.notification_journal_page(
  from_day date, to_day date, p_state text default null, p_kind text default null,
  recipient_id uuid default null, old_only boolean default false, name_query text default null,
  p_cursor jsonb default null, page_size integer default 25
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c uuid; tz text; lo timestamptz; hi timestamptz; snapshot_at timestamptz := statement_timestamp();
  boundary timestamptz; boundary_id uuid; q text := nullif(btrim(name_query), '');
begin
  if public.current_user_id() is null or public.is_admin() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if (from_day is null) <> (to_day is null) or not isfinite(from_day) or not isfinite(to_day) or to_day < from_day or to_day - from_day > 30
     or page_size is null or page_size not between 1 and 50 or p_state not in ('pending', 'failed', 'sent', 'skipped') or old_only is null
     or length(q) > 80 or length(q) < 2 then
    raise exception 'invalid filters' using errcode = '22023';
  end if;
  if p_cursor is not null then
    begin
      boundary := (p_cursor->>'created')::timestamptz; boundary_id := (p_cursor->>'id')::uuid; snapshot_at := (p_cursor->>'as_of')::timestamptz;
      if boundary is null or boundary_id is null or snapshot_at is null or boundary > snapshot_at or snapshot_at > statement_timestamp() then raise invalid_parameter_value; end if;
    exception when data_exception then raise exception 'invalid cursor' using errcode = '22023';
    end;
  end if;
  if from_day is null then -- Ж2: период счетчика notifications_failed_recent
    lo := snapshot_at - interval '7 days'; hi := snapshot_at;
  else
    tz := public.club_tz_of(c);
    lo := from_day::timestamp at time zone tz;
    hi := least(snapshot_at, ((to_day + 1)::timestamp at time zone tz) - interval '1 microsecond');
  end if;
  if boundary < lo or boundary > hi then raise exception 'invalid cursor' using errcode = '22023'; end if;
  return (
    with period as materialized (
      select n.id, n.created_at, n.user_id, n.kind, n.state, n.attempts, n.claimed_at, n.sent_at, n.last_error, n.text, n.club_id is null as hidden
        from public.notification_club_rows(c, lo, hi) n
    ), filtered as materialized (
      select p.*, p.state = 'pending' and p.created_at < statement_timestamp() - interval '15 minutes' as overdue,
             p.state = 'pending' and p.attempts >= 3 and (p.claimed_at is null or p.claimed_at < statement_timestamp() - interval '2 minutes') as stalled
        from period p where (recipient_id is null or p.user_id = recipient_id) and (p_kind is null or p.kind = p_kind)
    ), batch as materialized (
      select f.* from filtered f where (p_state is null or f.state = p_state) and (not old_only or f.overdue)
         and (boundary is null or (f.created_at, f.id) < (boundary, boundary_id))
       order by f.created_at desc, f.id desc limit page_size + 1
    ), visible as (
      select b.* from batch b order by b.created_at desc, b.id desc limit page_size
    )
    select jsonb_build_object('club_id', c, 'as_of', snapshot_at, 'updated', statement_timestamp(),
      'summary', (select jsonb_build_object('total', count(*), 'pending', count(*) filter (where state = 'pending'),
          'sent', count(*) filter (where state = 'sent'), 'skipped', count(*) filter (where state = 'skipped'),
          'failed', count(*) filter (where state = 'failed'), 'old', count(*) filter (where overdue),
          'stalled', count(*) filter (where stalled), 'oldest', min(created_at) filter (where state = 'pending')) from filtered),
      'kinds', coalesce((select jsonb_agg(distinct p.kind order by p.kind) from period p), '[]'),
      'people', case when q is null then '[]'::jsonb else coalesce((select jsonb_agg(x) from (
          select a.id, public.notification_journal_clean(a.display_name) as name from public.users a
           where a.id in (select p.user_id from period p) and strpos(lower(public.notification_journal_clean(a.display_name)), lower(q)) > 0
           order by name, a.id limit 20) x), '[]') end,
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', v.id, 'recipient', v.user_id, 'name', public.notification_journal_clean(a.display_name),
          'kind', v.kind, 'state', v.state, 'created', v.created_at, 'sent', v.sent_at, 'attempts', v.attempts,
          'old', v.overdue, 'stalled', v.stalled, 'reason', public.notification_journal_reason(v.last_error), 'hidden', v.hidden,
          'preview', case when v.hidden then '' else left(regexp_replace(public.notification_journal_clean(v.text), '[[:space:]]+', ' ', 'g'), 80) end)
          order by v.created_at desc, v.id desc)
        from visible v join public.users a on a.id = v.user_id), '[]'),
      'next_cursor', case when (select count(*) from batch) > page_size then
        (select jsonb_build_object('created', v.created_at, 'id', v.id, 'as_of', snapshot_at) from visible v order by v.created_at, v.id limit 1) end)
  );
end $$;

create or replace function public.notification_journal_detail(notification_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid; at timestamptz;
begin
  if public.current_user_id() is null or public.is_admin() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select n.created_at into at from public.notifications n where n.id = notification_id;
  return (select jsonb_build_object('id', n.id, 'recipient', n.user_id, 'name', public.notification_journal_clean(a.display_name),
      'kind', n.kind, 'state', n.state, 'created', n.created_at, 'sent', n.sent_at, 'attempts', n.attempts,
      'claimed', n.claimed_at, 'checks', n.consent_check_attempts, 'reason', public.notification_journal_reason(n.last_error),
      'hidden', n.club_id is null, 'body', case when n.club_id is null then '' else public.notification_journal_clean(n.text) end)
    from public.notification_club_rows(c, at, at) n join public.users a on a.id = n.user_id where n.id = notification_id);
end $$;

revoke all on function public.notification_club_of(uuid, uuid[]), public.notifications_set_club(), public.notification_club_rows(uuid, timestamptz, timestamptz),
  public.notification_journal_clean(text), public.notification_journal_reason(text), public.notifications_failed_recent(),
  public.notification_journal_page(date, date, text, text, uuid, boolean, text, jsonb, integer), public.notification_journal_detail(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.notifications_failed_recent(),
  public.notification_journal_page(date, date, text, text, uuid, boolean, text, jsonb, integer), public.notification_journal_detail(uuid) to authenticated;
