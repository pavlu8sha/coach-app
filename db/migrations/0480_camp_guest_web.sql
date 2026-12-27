-- 0480 (#1223): гостевая веб-заявка на сбор. Условия и контракты: docs/acceptance/camp-guest-web-0480.md.
-- Заменяет подготовленную, но не выпущенную 0345. Существующие функции сборов, в том числе camp_public, не пересоздаются.
--  * camp_guest_intake: сборы, где владелец открыл прием (строки нет: закрыто, так у всех сборов после миграции);
--  * camp_guest_requests: черновик формы до подтверждения в боте (30 минут); после подтверждения личные данные стираются,
--    остаются хеш кода, согласие и ссылка на обычную заявку camp_applications (0161), дальше работает прежняя очередь.
-- Таблицы закрыты для всех клиентских ролей, работа только через функции.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно. Затем развернуть tg-bot.
-- Откат: db/ops/rollback-0480-camp-guest-web.sql (отказывает, если прием открыт или заявки уже были).
set local lock_timeout = '5s';

create table if not exists public.camp_guest_intake (
  camp_id uuid primary key references public.camps(id) on delete cascade,
  opened_by uuid references public.users(id) on delete set null,
  opened_at timestamptz not null default now()
);
create table if not exists public.camp_guest_requests (
  code_hash bytea primary key,
  camp_id uuid not null references public.camps(id) on delete cascade,
  child_name text,
  child_birth date,
  parent_name text,
  parent_phone text,
  tariff_id uuid references public.camp_tariffs(id) on delete cascade,
  consent_version text not null,
  consent_at timestamptz not null default now(),
  application_id uuid unique references public.camp_applications(id) on delete cascade,
  confirmed_at timestamptz,
  -- черновик содержит все данные, подтвержденная запись не содержит никаких
  constraint camp_guest_requests_data check (num_nonnulls(child_name, child_birth, parent_name, parent_phone, tariff_id) = case when application_id is null then 5 else 0 end),
  constraint camp_guest_requests_confirmed check ((application_id is null) = (confirmed_at is null))
);
create index if not exists camp_guest_requests_draft on public.camp_guest_requests (camp_id, consent_at) where application_id is null;
alter table public.camp_guest_intake enable row level security;
alter table public.camp_guest_requests enable row level security;
revoke all on table public.camp_guest_intake, public.camp_guest_requests from public, anon, authenticated, service_role;

create or replace function public.camp_guest_consent_version() returns text
language sql immutable security definer set search_path = '' as $$ select 'camp-guest-1'::text $$;

-- Что мешает приему. День считается по поясу клуба этого сбора: у гостя без входа своего клуба нет.
create or replace function public.camp_guest_blockers(cid uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare c public.camps; d date;
begin
  select * into c from public.camps x where x.id = cid;
  if not found then return array['not_active']; end if;
  d := (now() at time zone public.club_tz_of(c.club_id))::date;
  return array_remove(array[
    case when not c.active then 'not_active' end,
    case when c.slug is null then 'no_link' end,
    case when c.starts_on <= d then 'started' end,
    case when c.booking_deadline < d then 'deadline_passed' end,
    case when not exists (select 1 from public.camp_tariffs t where t.camp_id = cid and t.active) then 'no_tariff' end,
    case when not exists (select 1 from public.club_profile p where p.club_id = c.club_id and p.bot_username is not null) then 'no_bot' end], null);
end $$;

-- open: форму можно показать и отправить; closed; full: мест нет. Место при этом не занимается.
create or replace function public.camp_guest_accepting(cid uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.camp_guest_intake i where i.camp_id = cid) or cardinality(public.camp_guest_blockers(cid)) > 0 then return 'closed'; end if;
  if exists (select 1 from public.camps c where c.id = cid
      and c.capacity <= (select count(*) from public.camp_participants p where p.camp_id = cid and p.status = 'registered')) then return 'full'; end if;
  return 'open';
end $$;

-- ===== Переключатель приема (владелец клуба сбора) =====
create or replace function public.camp_guest_intake_state(cid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid; can boolean;
begin
  select x.club_id into c from public.camps x where x.id = cid;
  if c is null then raise exception 'camp not found' using errcode = 'P0002'; end if;
  can := (public.owner_me() -> 'club_ids') ? c::text and c = public.my_club() is true;
  if can is not true then
    perform public.camp_assert_club(cid);
    perform public.camp_assert_admin();
  end if;
  return jsonb_build_object('open', exists (select 1 from public.camp_guest_intake i where i.camp_id = cid), 'can_change', can is true,
    'blockers', to_jsonb(public.camp_guest_blockers(cid)), 'accepting', public.camp_guest_accepting(cid) = 'open',
    'waiting', (select count(*) from public.camp_guest_requests r where r.camp_id = cid and r.application_id is null and r.consent_at > now() - interval '30 minutes'));
end $$;

create or replace function public.camp_guest_intake_get(p_camp uuid) returns jsonb
language sql stable security definer set search_path = '' as $$ select public.camp_guest_intake_state(p_camp) $$;

create or replace function public.camp_guest_intake_set(p_camp uuid, p_open boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb := public.camp_guest_intake_state(p_camp); n int;
begin
  if (s ->> 'can_change')::boolean is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_open is null then raise exception 'bad value' using errcode = '22023'; end if;
  if p_open then
    if cardinality(public.camp_guest_blockers(p_camp)) > 0 then raise exception 'intake blocked' using errcode = '22023'; end if;
    insert into public.camp_guest_intake (camp_id, opened_by) values (p_camp, public.current_user_id()) on conflict do nothing;
    get diagnostics n = row_count;
  else
    -- сначала строка приема: отправка формы держит ее до конца, поэтому следующий запрос видит все черновики
    delete from public.camp_guest_intake i where i.camp_id = p_camp;
    get diagnostics n = row_count;
    delete from public.camp_guest_requests r where r.camp_id = p_camp and r.application_id is null;
  end if;
  if n > 0 then
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
    values (public.current_user_id(), 'change', 'camp_guest_intake', p_camp, jsonb_build_object('open', not p_open), jsonb_build_object('open', p_open));
  end if;
  return public.camp_guest_intake_state(p_camp);
end $$;

-- ===== Публичная форма =====
create or replace function public.camp_guest_form(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.camps;
begin
  select * into c from public.camps x where x.slug = lower(btrim(p_slug));
  if not found or public.camp_guest_accepting(c.id) <> 'open' then return null; end if;
  return jsonb_build_object('bot', (select p.bot_username from public.club_profile p where p.club_id = c.club_id),
    'consent_version', public.camp_guest_consent_version(),
    'tariffs', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price', t.price) order by t.price, t.name) from public.camp_tariffs t where t.camp_id = c.id and t.active));
end $$;

create or replace function public.camp_guest_name_ok(t text) returns boolean
language sql immutable security definer set search_path = '' as $$
  select coalesce(length(t) <= 200 and length(public.camp_clean_text(t)) between 2 and 80 and t ~ '[[:alpha:]]' and t !~ '[0-9/\\:@<>#_]', false)
$$;

create or replace function public.camp_guest_purge() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  -- строку, которую сейчас подтверждают, не ждем: ее уберет следующий вызов
  delete from public.camp_guest_requests r where r.code_hash in
    (select x.code_hash from public.camp_guest_requests x where x.application_id is null and x.consent_at <= now() - interval '30 minutes' for update skip locked);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.camp_guest_submit(p_slug text, p_code uuid, p_child text, p_birth date, p_parent text, p_phone text, p_tariff uuid, p_consent text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.camps; h bytea; r public.camp_guest_requests; cn text; pn text; ph text := btrim(coalesce(p_phone, '')); st text; ip text;
begin
  select * into c from public.camps x where x.slug = lower(btrim(p_slug));
  -- прием нельзя закрыть, пока эта отправка не закончилась
  perform 1 from public.camp_guest_intake i where i.camp_id = c.id for share;
  if not found then raise exception 'camp closed' using errcode = '22023'; end if;
  st := public.camp_guest_accepting(c.id);
  if st = 'closed' then raise exception 'camp closed' using errcode = '22023'; end if;
  if st = 'full' then raise exception 'camp full' using errcode = '22023'; end if;
  if p_consent is distinct from public.camp_guest_consent_version() then raise exception 'consent required' using errcode = '22023'; end if;
  if p_code is null or not public.camp_guest_name_ok(p_child) or not public.camp_guest_name_ok(p_parent)
     or length(ph) not between 5 and 30 or ph !~ '^[0-9+()\- ]+$' or length(regexp_replace(ph, '\D', '', 'g')) < 5
     or p_birth is null or p_birth < date '2000-01-01' or p_birth > (now() at time zone public.club_tz_of(c.club_id))::date then
    raise exception 'bad application' using errcode = '22023';
  end if;
  if not exists (select 1 from public.camp_tariffs t where t.id = p_tariff and t.camp_id = c.id and t.active) then
    raise exception 'tariff not found' using errcode = '22023';
  end if;
  cn := public.camp_clean_text(p_child); pn := public.camp_clean_text(p_parent); h := sha256(uuid_send(p_code));
  -- отправки по одному сбору идут по очереди: лимит черновиков и повтор кода проверяются без гонки
  perform pg_advisory_xact_lock(hashtextextended('camp_guest_submit' || c.id::text, 0));
  perform public.camp_guest_purge();
  select * into r from public.camp_guest_requests x where x.code_hash = h;
  if found then
    if (r.camp_id, r.child_name, r.child_birth, r.parent_name, r.parent_phone, r.tariff_id) is distinct from (c.id, cn, p_birth, pn, ph, p_tariff) then
      raise exception 'code used' using errcode = '22023';
    end if;
  else
    if (select count(*) from public.camp_guest_requests x where x.camp_id = c.id and x.application_id is null) >= 250 then
      raise exception 'too many requests' using errcode = '54000';
    end if;
    -- адрес ставит Cloudflare перед Supabase; в таблице лимитов только его хеш
    ip := nullif(current_setting('request.headers', true), '')::jsonb ->> 'cf-connecting-ip';
    if ip is not null and not public.rate_limit_hit('camp_guest:' || md5(ip), 20, 3600) then
      raise exception 'too many requests' using errcode = '54000';
    end if;
    insert into public.camp_guest_requests (code_hash, camp_id, child_name, child_birth, parent_name, parent_phone, tariff_id, consent_version)
    values (h, c.id, cn, p_birth, pn, ph, p_tariff, p_consent) returning * into r;
  end if;
  return jsonb_build_object('link', 'https://t.me/' || (select p.bot_username from public.club_profile p where p.club_id = c.club_id) || '?start=cg_' || p_code,
    'expires_at', r.consent_at + interval '30 minutes');
end $$;

-- ===== Бот (tg-bot, только service_role) =====
-- Состояние отправленной заявки: cancelled, если принятого участника потом отменили.
create or replace function public.camp_guest_state(aid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when a.status = 'approved' and p.status is distinct from 'registered' then 'cancelled' else a.status end
    from public.camp_applications a left join public.camp_participants p on p.id = a.participant_id where a.id = aid
$$;

-- Открытие ссылки. Неверный код, чужой бот и истекший срок не различаются. Имена выводит бот клуба, поэтому из них убраны знаки ссылок.
create or replace function public.camp_guest_open_by_telegram(p_bot text, p_telegram_id bigint, p_code uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r public.camp_guest_requests; c public.camps; a public.camp_applications; st text;
begin
  select * into r from public.camp_guest_requests x where x.code_hash = sha256(uuid_send(p_code));
  select * into c from public.camps x where x.id = r.camp_id;
  if c.id is null or not exists (select 1 from public.club_profile p where p.club_id = c.club_id and lower(p.bot_username) = lower(ltrim(btrim(p_bot), '@')))
     or (r.application_id is null and r.consent_at <= now() - interval '30 minutes') then
    return jsonb_build_object('ok', false, 'code', 'expired');
  end if;
  if r.application_id is not null then
    select * into a from public.camp_applications x where x.id = r.application_id;
    if not exists (select 1 from public.users u where u.id = a.owner_user_id and u.telegram_id = p_telegram_id) then
      return jsonb_build_object('ok', false, 'code', 'taken');
    end if;
    return jsonb_strip_nulls(jsonb_build_object('ok', true, 'state', public.camp_guest_state(a.id), 'camp', c.name, 'child', public.camp_notify_name(a.child_name), 'note', a.decision_note));
  end if;
  st := public.camp_guest_accepting(c.id);
  if st <> 'open' then return jsonb_build_object('ok', false, 'code', st); end if;
  return jsonb_build_object('ok', true, 'state', 'draft', 'camp', c.name, 'child', public.camp_notify_name(r.child_name), 'starts_on', c.starts_on, 'ends_on', c.ends_on,
    'tariff', (select t.name from public.camp_tariffs t where t.id = r.tariff_id), 'expires_at', r.consent_at + interval '30 minutes');
end $$;

-- «Отправить заявку». Новому человеку tg-bot сначала создает аккаунт входа и повторяет вызов с его ID (users.id обязан совпадать с ID входа).
create or replace function public.camp_guest_confirm_by_telegram(p_bot text, p_telegram_id bigint, p_code uuid, p_auth uuid default null, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o jsonb; h bytea := sha256(uuid_send(p_code)); r public.camp_guest_requests; c uuid; u public.users; aid uuid; was text := current_setting('request.jwt.claim.sub', true); err text;
begin
  -- два одновременных нажатия идут по очереди: второе видит готовую заявку
  select * into r from public.camp_guest_requests x where x.code_hash = h for update;
  o := public.camp_guest_open_by_telegram(p_bot, p_telegram_id, p_code);
  if (o ->> 'ok')::boolean is not true or o ->> 'state' <> 'draft' then return o; end if;
  select x.club_id into c from public.camps x where x.id = r.camp_id;
  select * into u from public.users x where x.telegram_id = p_telegram_id;
  if u.id is null then
    if p_telegram_id is null then return jsonb_build_object('ok', false, 'code', 'error'); end if;
    if p_auth is null then
      -- тот же счетчик и порог, что у входа по приглашению (tg-auth, NEW_USERS_INVITED)
      if not public.rate_limit_hit('new_users:' || c, 120, 3600) then return jsonb_build_object('ok', false, 'code', 'too_many'); end if;
      return jsonb_build_object('ok', false, 'code', 'need_user');
    end if;
    insert into public.users (id, telegram_id, display_name, club_id) values (p_auth, p_telegram_id, left(nullif(btrim(p_name), ''), 200), c) on conflict do nothing;
    select * into u from public.users x where x.telegram_id = p_telegram_id;
    if u.id is null then return jsonb_build_object('ok', false, 'code', 'error'); end if;
  end if;
  if u.club_id is null then
    update public.users x set club_id = c where x.id = u.id and x.club_id is null;
  elsif u.club_id <> c then
    return jsonb_build_object('ok', false, 'code', 'other_club');
  end if;
  perform set_config('request.jwt.claim.sub', u.id::text, true);
  begin
    aid := public.camp_apply(r.camp_id, r.child_name, r.child_birth, r.parent_name, r.parent_phone, r.tariff_id, null);
  exception when others then
    err := sqlerrm;
  end;
  perform set_config('request.jwt.claim.sub', coalesce(was, ''), true);
  if aid is null then
    if err not in ('already applied', 'too many applications', 'camp closed', 'tariff not found') then raise warning 'camp_guest_confirm: %', err; end if;
    return jsonb_build_object('ok', false, 'code', case err when 'already applied' then 'already' when 'too many applications' then 'too_many'
      when 'camp closed' then 'closed' when 'tariff not found' then 'closed' else 'error' end);
  end if;
  update public.camp_guest_requests x set application_id = aid, confirmed_at = now(), child_name = null, child_birth = null, parent_name = null, parent_phone = null, tariff_id = null
   where x.code_hash = h;
  return public.camp_guest_open_by_telegram(p_bot, p_telegram_id, p_code);
end $$;

-- «Не отправлять»: черновик удаляется сразу. Отправленную заявку эта кнопка не трогает.
create or replace function public.camp_guest_discard_by_telegram(p_bot text, p_code uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.camp_guest_requests r using public.camps c, public.club_profile p
   where r.code_hash = sha256(uuid_send(p_code)) and r.application_id is null and c.id = r.camp_id and p.club_id = c.club_id
     and lower(p.bot_username) = lower(ltrim(btrim(p_bot), '@'));
  return found;
end $$;

-- ===== Статус в приложении =====
create or replace function public.camp_my_applications()
returns table (id uuid, camp_id uuid, camp_name text, starts_on date, ends_on date, child_name text, tariff_name text, state text, decision_note text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.id, c.id, c.name, c.starts_on, c.ends_on, a.child_name, t.name, public.camp_guest_state(a.id), a.decision_note, a.created_at
    from public.camp_applications a join public.camps c on c.id = a.camp_id join public.camp_tariffs t on t.id = a.tariff_id
   where a.owner_user_id = public.current_user_id() order by a.created_at desc, a.id
$$;

-- ===== Одобрение веб-заявки: срок брони =====
-- camp_application_decide уже держит строку сбора и проверил права, клуб и места; отказ здесь отменяет и созданного участника.
-- Функция триггера в public: иначе не восстановится резервная копия (урок 2026-12-24).
create or replace function public.camp_guest_decision_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.camp_guest_requests r where r.application_id = new.id)
     and public.camp_guest_blockers(new.camp_id) && array['not_active', 'started', 'deadline_passed'] then
    raise exception 'booking closed' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists camp_guest_decision_guard on public.camp_applications;
create trigger camp_guest_decision_guard before update of status on public.camp_applications
  for each row when (new.status = 'approved' and old.status is distinct from new.status) execute function public.camp_guest_decision_guard();

revoke all on function public.camp_guest_consent_version(), public.camp_guest_blockers(uuid), public.camp_guest_accepting(uuid), public.camp_guest_intake_state(uuid),
  public.camp_guest_intake_get(uuid), public.camp_guest_intake_set(uuid, boolean), public.camp_guest_form(text), public.camp_guest_name_ok(text), public.camp_guest_purge(),
  public.camp_guest_submit(text, uuid, text, date, text, text, uuid, text), public.camp_guest_state(uuid), public.camp_guest_open_by_telegram(text, bigint, uuid),
  public.camp_guest_confirm_by_telegram(text, bigint, uuid, uuid, text), public.camp_guest_discard_by_telegram(text, uuid), public.camp_my_applications(),
  public.camp_guest_decision_guard() from public, anon, authenticated, service_role;
grant execute on function public.camp_guest_form(text), public.camp_guest_submit(text, uuid, text, date, text, text, uuid, text) to anon, authenticated;
grant execute on function public.camp_guest_intake_get(uuid), public.camp_guest_intake_set(uuid, boolean), public.camp_my_applications() to authenticated;
grant execute on function public.camp_guest_open_by_telegram(text, bigint, uuid), public.camp_guest_confirm_by_telegram(text, bigint, uuid, uuid, text),
  public.camp_guest_discard_by_telegram(text, uuid) to service_role;

-- Очистка просроченных черновиков раз в час, если включен pg_cron. Повторное применение обновляет ту же запись.
do $cron$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    execute $q$ select cron.schedule('camp-guest-purge', '17 * * * *', 'select public.camp_guest_purge()') $q$;
  end if;
end $cron$;
