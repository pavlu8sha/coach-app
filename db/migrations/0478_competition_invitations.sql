-- 0478 (#987): персональные приглашения детей на соревнования, ответы семей и история. Условия и контракты: docs/acceptance/competition-invitations-0478.md.
-- Заменяет подготовленную, но не выпущенную 0329 (#1188). Первый этап без рассылок: уведомления, состав турнира, взносы, RSVP матчей
-- и календарь родителя не меняются. Существующие функции не пересоздаются.
-- Таблицы закрыты для всех клиентских ролей, работа только через функции: управление у администратора клуба, ответ у родителя ребенка.
-- Каждое существенное изменение условий увеличивает terms_version. Ответ действует только для своей версии: если условия вернули к прежним,
-- семья все равно отвечает заново. Дата и взнос турнира читаются из турнира, их смену отмечает триггер на tournaments.
-- Порядок блокировок: турнир, соревнование, приглашение.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно.
-- Откат: db/ops/rollback-0478-competition-invitations.sql (отказывает, если есть опубликованные приглашения).
set local lock_timeout = '5s';
set check_function_bodies = off;  -- тела проверяют тесты; так миграция не зависит от порядка служебных функций

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'public.tournaments'::regclass and conname = 'tournaments_id_club_unique') then
    alter table public.tournaments add constraint tournaments_id_club_unique unique (id, club_id);
  end if;
end $$;

create table if not exists public.competitions (
  id uuid primary key,
  club_id uuid not null references public.clubs(id),
  tournament_id uuid,
  status text not null default 'draft' check (status in ('draft', 'published', 'cancelled')),
  kind text not null check (kind in ('cup', 'championship', 'festival', 'other')),
  name text not null check (length(btrim(name)) between 1 and 200),
  starts_on date,
  ends_on date,
  starts_time time without time zone,
  place text check (length(btrim(place)) between 1 and 200),
  terms text check (length(btrim(terms)) between 1 and 2000),
  fee numeric(10,2) check (fee >= 0),
  answer_until timestamp without time zone,
  revision int not null default 1,
  terms_version int not null default 1,
  published_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint competitions_days_check check (ends_on >= starts_on),
  constraint competitions_id_club_unique unique (id, club_id),
  constraint competitions_tournament_fkey foreign key (tournament_id, club_id) references public.tournaments (id, club_id) on delete cascade
);
create index if not exists competitions_club_idx on public.competitions (club_id, starts_on);
create unique index if not exists competitions_tournament_live on public.competitions (tournament_id) where status <> 'cancelled';

create table if not exists public.competition_invites (
  competition_id uuid not null,
  club_id uuid not null,
  player_id uuid not null,
  status text not null default 'active' check (status in ('active', 'revoked')),
  answer text check (answer in ('yes', 'no')),
  answered_terms jsonb,
  answered_version int,
  answered_at timestamptz,
  answered_by uuid references public.users(id) on delete set null,
  rev int not null default 1,
  invited_at timestamptz,
  revoked_at timestamptz,
  primary key (competition_id, player_id),
  constraint competition_invites_answered_check check ((answer is null) = (answered_terms is null) and (answer is null) = (answered_at is null)
    and (answer is null) = (answered_version is null)),
  constraint competition_invites_competition_fkey foreign key (competition_id, club_id) references public.competitions (id, club_id) on delete cascade,
  constraint competition_invites_player_fkey foreign key (player_id, club_id) references public.players (id, club_id) on delete cascade
);
create index if not exists competition_invites_player_idx on public.competition_invites (player_id);

create table if not exists public.competition_log (
  id bigint generated always as identity primary key,
  competition_id uuid not null references public.competitions(id) on delete cascade,
  player_id uuid references public.players(id) on delete cascade,
  actor_id uuid references public.users(id) on delete set null,
  action text not null check (action in ('created', 'updated', 'published', 'cancelled', 'invited', 'revoked', 'answered')),
  details jsonb,
  at timestamptz not null default clock_timestamp()
);
create index if not exists competition_log_idx on public.competition_log (competition_id, player_id, id);

alter table public.competitions enable row level security;
alter table public.competition_invites enable row level security;
alter table public.competition_log enable row level security;
revoke all on table public.competitions, public.competition_invites, public.competition_log from public, anon, authenticated, service_role;
revoke all on sequence public.competition_log_id_seq from public, anon, authenticated, service_role;

-- Клуб вошедшего администратора, иначе 42501.
create or replace function public.competition_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_current_club();
begin
  if c is null or public.is_admin() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  return c;
end $$;

create or replace function public.competition_has_family(p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.player_guardians g where g.player_id = p_player and public.parent_access_ok(g.user_id, p_player))
$$;

-- Действующие данные соревнования: вид, дата и взнос турнира берутся из турнира. material: существенные условия.
create or replace function public.competition_facts(p_id uuid) returns table(club_id uuid, tournament_id uuid, status text, state text, kind text, name text,
  starts_on date, ends_on date, starts_time time, place text, terms text, fee numeric, answer_until timestamp, deadline timestamptz, material jsonb, terms_version int, token text,
  cancel_reason text, revision int, published_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.club_id, x.tournament_id, x.status,
    case when x.status <> 'published' then x.status when x.t_status = 'cancelled' then 'cancelled'
      when x.t_status = 'finished' or x.e < (now() at time zone x.tz)::date then 'finished' else 'open' end,
    x.kind, x.name, x.s, x.e, x.starts_time, x.place, x.terms, x.fee, x.answer_until,
    least(x.answer_until, x.s + coalesce(x.starts_time, time '00:00')) at time zone x.tz, m.j, x.terms_version, md5(x.terms_version || ' ' || m.j::text),
    case when x.status = 'cancelled' then x.cancel_reason when x.t_status = 'cancelled' then x.t_reason end, x.revision, x.published_at
  from (select c.club_id, c.tournament_id, c.status, t.status as t_status, t.cancel_reason as t_reason, coalesce(t.kind, c.kind) as kind, c.name,
          coalesce(t.starts_on, c.starts_on) as s, greatest(c.ends_on, coalesce(t.starts_on, c.starts_on)) as e, c.starts_time, c.place, c.terms,
          case when t.id is null then c.fee else t.fee end as fee, c.answer_until, c.cancel_reason, c.revision, c.terms_version, c.published_at, public.club_tz_of(c.club_id) as tz
        from public.competitions c left join public.tournaments t on t.id = c.tournament_id where c.id = p_id) x
  cross join lateral (select jsonb_build_object('starts_on', x.s, 'ends_on', x.e, 'starts_time', x.starts_time, 'place', x.place, 'terms', x.terms, 'fee', x.fee) as j) m
$$;

create or replace function public.competition_answer_state(i public.competition_invites, p_version int) returns text
language sql immutable set search_path = '' as $$
  select case when i.status <> 'active' then null when i.answer is null then 'waiting' when i.answered_version <> p_version then 'reconfirm' else i.answer end
$$;

create or replace function public.competition_log_add(p_id uuid, p_player uuid, p_action text, p_details jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.competition_log (competition_id, player_id, actor_id, action, details) values (p_id, p_player, public.current_user_id(), p_action, p_details)
$$;

-- Блокирует турнир (дата и взнос не изменятся до конца транзакции), затем соревнование своего клуба.
create or replace function public.competition_lock(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.competition_admin(); tid uuid;
begin
  select x.tournament_id into tid from public.competitions x where x.id = p_id and x.club_id = c;
  if tid is not null then perform 1 from public.tournaments t where t.id = tid for share; end if;
  perform 1 from public.competitions x where x.id = p_id and x.club_id = c for update;
  if not found then raise exception 'competition not found' using errcode = 'P0002'; end if;
end $$;

create or replace function public.competition_candidates() returns table(player_id uuid, full_name text, group_id uuid, group_name text, birth_year int, has_family boolean)
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.competition_admin();
begin
  return query select p.id, p.full_name, g.id, g.name, extract(year from p.birth_date)::int, public.competition_has_family(p.id)
    from public.players p left join public.groups g on g.id = p.group_id
    where p.club_id = c and p.status = 'active' order by p.full_name, p.id;
end $$;

create or replace function public.competition_list() returns table(competition_id uuid, tournament_id uuid, state text, kind text, name text, starts_on date, ends_on date,
  starts_time time, place text, fee numeric, deadline timestamptz, revision int, invited int, waiting int, reconfirm int, confirmed int, declined int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare c uuid := public.competition_admin();
begin
  return query select x.id, f.tournament_id, f.state, f.kind, f.name, f.starts_on, f.ends_on, f.starts_time, f.place, f.fee, f.deadline, f.revision,
      n.invited, n.waiting, n.reconfirm, n.confirmed, n.declined
    from public.competitions x cross join lateral public.competition_facts(x.id) f
    cross join lateral (select count(*)::int as invited, count(*) filter (where s.v in ('waiting', 'reconfirm'))::int as waiting, count(*) filter (where s.v = 'reconfirm')::int as reconfirm,
        count(*) filter (where s.v = 'yes')::int as confirmed, count(*) filter (where s.v = 'no')::int as declined
      from (select public.competition_answer_state(i, f.terms_version) as v from public.competition_invites i where i.competition_id = x.id and i.status = 'active') s) n
    where x.club_id = c order by f.starts_on desc nulls first, f.name, x.id;
end $$;

create or replace function public.competition_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.competition_admin(); f record;
begin
  select * into f from public.competition_facts(p_id);
  if f.club_id is distinct from c then raise exception 'competition not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('competition_id', p_id, 'tournament_id', f.tournament_id, 'state', f.state, 'kind', f.kind, 'name', f.name, 'starts_on', f.starts_on, 'ends_on', f.ends_on,
    'starts_time', f.starts_time, 'place', f.place, 'terms', f.terms, 'fee', f.fee, 'answer_until', f.answer_until, 'deadline', f.deadline, 'published_at', f.published_at,
    'cancel_reason', f.cancel_reason, 'revision', f.revision, 'terms_token', f.token,
    'invites', coalesce((select jsonb_agg(jsonb_build_object('player_id', p.id, 'full_name', p.full_name, 'group_name', g.name, 'player_status', p.status,
        'has_family', public.competition_has_family(p.id), 'status', i.status, 'answer_state', public.competition_answer_state(i, f.terms_version), 'last_answer', i.answer,
        'answered_at', i.answered_at, 'answered_by_name', u.display_name, 'invited_at', i.invited_at, 'revoked_at', i.revoked_at) order by i.status, p.full_name, p.id)
      from public.competition_invites i join public.players p on p.id = i.player_id left join public.groups g on g.id = p.group_id left join public.users u on u.id = i.answered_by
      where i.competition_id = p_id), '[]'));
end $$;

create or replace function public.competition_history(p_id uuid, p_player uuid default null) returns table(at timestamptz, action text, player_id uuid, player_name text, actor_name text, details jsonb)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare c uuid := public.competition_admin();
begin
  if not exists (select 1 from public.competitions x where x.id = p_id and x.club_id = c) then raise exception 'competition not found' using errcode = 'P0002'; end if;
  return query select l.at, l.action, l.player_id, p.full_name, u.display_name, l.details
    from public.competition_log l left join public.players p on p.id = l.player_id left join public.users u on u.id = l.actor_id
    where l.competition_id = p_id and (p_player is null or l.player_id = p_player) order by l.id desc;
end $$;

create or replace function public.competition_save(p_id uuid, p_revision int, p_details jsonb, p_confirm boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.competition_admin(); had public.competitions; n public.competitions; t public.tournaments; f record; g record; reset int := 0; made boolean := false;
begin
  -- Разбор: ровно ожидаемые ключи, даты и время без пояса в одном формате.
  if p_id is null or jsonb_typeof(p_details) is distinct from 'object'
     or (select array_agg(k order by k collate "C") from jsonb_object_keys(p_details) k)
        is distinct from array['answer_until', 'ends_on', 'fee', 'kind', 'name', 'place', 'starts_on', 'starts_time', 'terms', 'tournament_id']
     or exists (select 1 from jsonb_each(p_details) e where jsonb_typeof(e.value) not in ('null', case when e.key = 'fee' then 'number' else 'string' end))
     or p_details ->> 'starts_on' !~ '^\d{4}-\d\d-\d\d$' or p_details ->> 'ends_on' !~ '^\d{4}-\d\d-\d\d$'
     or p_details ->> 'starts_time' !~ '^([01]\d|2[0-3]):\d\d(:\d\d)?$' or p_details ->> 'answer_until' !~ '^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):\d\d(:\d\d)?$' then
    raise exception 'bad details' using errcode = '22023';
  end if;
  begin
    n.tournament_id := (p_details ->> 'tournament_id')::uuid;
    n.kind := p_details ->> 'kind';
    n.name := nullif(btrim(p_details ->> 'name'), '');
    n.starts_on := (p_details ->> 'starts_on')::date;
    n.ends_on := (p_details ->> 'ends_on')::date;
    n.starts_time := (p_details ->> 'starts_time')::time;
    n.place := nullif(btrim(p_details ->> 'place'), '');
    n.terms := nullif(btrim(p_details ->> 'terms'), '');
    if (p_details ->> 'fee')::numeric <> round((p_details ->> 'fee')::numeric, 2) then raise exception 'bad details' using errcode = '22023'; end if;
    n.fee := (p_details ->> 'fee')::numeric(10,2);
    n.answer_until := (p_details ->> 'answer_until')::timestamp;
  exception when data_exception then raise exception 'bad details' using errcode = '22023';
  end;

  select * into had from public.competitions x where x.id = p_id;
  if had.id is not null and had.club_id <> c or had.id is null and p_revision is not null then raise exception 'competition not found' using errcode = 'P0002'; end if;
  if had.id is not null and had.tournament_id is distinct from n.tournament_id then raise exception 'tournament mismatch' using errcode = '22023'; end if;
  if n.tournament_id is not null then
    select * into t from public.tournaments x where x.id = n.tournament_id and x.club_id = c for share;
    if t.id is null then raise exception 'tournament not found' using errcode = 'P0002'; end if;
    if n.kind <> t.kind or n.fee <> t.fee or n.starts_on <> t.starts_on then raise exception 'tournament mismatch' using errcode = '22023'; end if;
    n.kind := t.kind; n.fee := t.fee; n.starts_on := coalesce(t.starts_on, n.starts_on);
    n.name := coalesce(n.name, nullif(btrim(t.name), ''), t.team);
  end if;
  if n.name is null or length(n.name) > 200 or length(n.place) > 200 or length(n.terms) > 2000 or n.kind is null or n.kind not in ('cup', 'championship', 'festival', 'other')
     or n.fee < 0 or n.starts_on not between date '2000-01-01' and date '2100-12-31' or n.ends_on is not null and (n.starts_on is null or n.ends_on < n.starts_on or n.ends_on - n.starts_on > 365) then
    raise exception 'bad details' using errcode = '22023';
  end if;
  if n.answer_until > n.starts_on + coalesce(n.starts_time, time '00:00') then raise exception 'bad deadline' using errcode = '22023'; end if;
  n.ends_on := nullif(n.ends_on, n.starts_on);  -- один день хранится пустым: при переносе турнира он переносится вместе с началом

  if had.id is null then
    if t.id is not null and t.status <> 'active' then raise exception 'closed' using errcode = '55000'; end if;
    insert into public.competitions (id, club_id, tournament_id, kind, name, starts_on, ends_on, starts_time, place, terms, fee, answer_until, created_by)
    values (p_id, c, n.tournament_id, n.kind, n.name, n.starts_on, n.ends_on, n.starts_time, n.place, n.terms, n.fee, n.answer_until, public.current_user_id())
    on conflict do nothing;
    made := found;
    if not made and not exists (select 1 from public.competitions x where x.id = p_id) then raise exception 'already exists' using errcode = '23505'; end if;
  end if;
  select * into had from public.competitions x where x.id = p_id and x.club_id = c for update;
  if had.id is null then raise exception 'competition not found' using errcode = 'P0002'; end if;
  if had.tournament_id is distinct from n.tournament_id then raise exception 'tournament mismatch' using errcode = '22023'; end if;
  select * into f from public.competition_facts(p_id);
  if made then
    perform public.competition_log_add(p_id, null, 'created', jsonb_build_object('after', f.material || jsonb_build_object('name', f.name, 'kind', f.kind, 'answer_until', f.answer_until)));
    return jsonb_build_object('changed', true, 'revision', f.revision, 'terms_token', f.token, 'reset', 0);
  end if;
  if (f.kind, f.name, f.starts_on, f.ends_on, f.starts_time, f.place, f.terms, f.fee, f.answer_until)
     is not distinct from (n.kind, n.name, n.starts_on, coalesce(n.ends_on, n.starts_on), n.starts_time, n.place, n.terms, n.fee, n.answer_until) then
    return jsonb_build_object('changed', false, 'revision', f.revision, 'terms_token', f.token, 'reset', 0);  -- повтор
  end if;
  if p_revision is distinct from f.revision then raise exception 'conflict' using errcode = '40001'; end if;
  if f.state not in ('draft', 'open') then raise exception 'closed' using errcode = '55000'; end if;
  update public.competitions x set kind = n.kind, name = n.name, starts_on = n.starts_on, ends_on = n.ends_on, starts_time = n.starts_time, place = n.place, terms = n.terms,
    fee = n.fee, answer_until = n.answer_until, revision = x.revision + 1, updated_at = now() where x.id = p_id;
  select * into g from public.competition_facts(p_id);
  if g.material <> f.material then
    update public.competitions x set terms_version = x.terms_version + 1 where x.id = p_id;
    select * into g from public.competition_facts(p_id);
  end if;
  if f.status = 'published' then
    if g.starts_on is null or g.place is null then raise exception 'incomplete details' using errcode = '22023'; end if;
    if (g.material <> f.material or g.answer_until is distinct from f.answer_until) and g.deadline <= clock_timestamp() then raise exception 'deadline passed' using errcode = '55000'; end if;
    if g.material <> f.material then
      select count(*)::int into reset from public.competition_invites i where i.competition_id = p_id and public.competition_answer_state(i, f.terms_version) in ('yes', 'no');
      if reset > 0 and p_confirm is not true then raise exception 'reconfirm required' using errcode = '55000'; end if;
    end if;
  end if;
  perform public.competition_log_add(p_id, null, 'updated', jsonb_build_object('reset', reset,
    'before', f.material || jsonb_build_object('name', f.name, 'kind', f.kind, 'answer_until', f.answer_until),
    'after', g.material || jsonb_build_object('name', g.name, 'kind', g.kind, 'answer_until', g.answer_until)));
  return jsonb_build_object('changed', true, 'revision', g.revision, 'terms_token', g.token, 'reset', reset);
end $$;

create or replace function public.competition_invites_set(p_id uuid, p_revision int, p_players uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.competition_admin(); f record; was uuid[]; add_ uuid[]; del_ uuid[]; p uuid;
begin
  if p_players is null or cardinality(p_players) > 500 or (select count(distinct x) from unnest(p_players) x) <> cardinality(p_players) then
    raise exception 'bad players' using errcode = '22023';
  end if;
  perform public.competition_lock(p_id);
  select * into f from public.competition_facts(p_id);
  select coalesce(array_agg(i.player_id), '{}') into was from public.competition_invites i where i.competition_id = p_id and i.status = 'active';
  add_ := array(select x from unnest(p_players) x where x <> all (was) order by x);
  del_ := array(select x from unnest(was) x where x <> all (p_players) order by x);
  if cardinality(add_) + cardinality(del_) = 0 then return jsonb_build_object('changed', false, 'revision', f.revision, 'added', 0, 'removed', 0); end if;
  if p_revision is distinct from f.revision then raise exception 'conflict' using errcode = '40001'; end if;
  if f.state not in ('draft', 'open') then raise exception 'closed' using errcode = '55000'; end if;
  if (select count(*) from public.players x where x.id = any (add_) and x.club_id = c and x.status = 'active') <> cardinality(add_) then
    raise exception 'bad players' using errcode = '22023';
  end if;
  if f.status = 'draft' then
    delete from public.competition_invites i where i.competition_id = p_id and i.player_id = any (del_);
    insert into public.competition_invites (competition_id, club_id, player_id) select p_id, c, x from unnest(add_) x;
  else
    if cardinality(add_) > 0 and f.deadline <= clock_timestamp() then raise exception 'deadline passed' using errcode = '55000'; end if;
    update public.competition_invites i set status = 'revoked', revoked_at = now(), rev = i.rev + 1 where i.competition_id = p_id and i.player_id = any (del_);
    insert into public.competition_invites as i (competition_id, club_id, player_id, invited_at) select p_id, c, x, now() from unnest(add_) x
      on conflict (competition_id, player_id) do update set status = 'active', answer = null, answered_terms = null, answered_version = null, answered_at = null, answered_by = null,
        rev = i.rev + 1, invited_at = excluded.invited_at, revoked_at = null;
    foreach p in array del_ loop perform public.competition_log_add(p_id, p, 'revoked', null); end loop;
    foreach p in array add_ loop perform public.competition_log_add(p_id, p, 'invited', null); end loop;
  end if;
  update public.competitions x set revision = x.revision + 1, updated_at = now() where x.id = p_id;
  return jsonb_build_object('changed', true, 'revision', f.revision + 1, 'added', cardinality(add_), 'removed', cardinality(del_));
end $$;

create or replace function public.competition_publish(p_id uuid, p_revision int, p_terms_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f record; p uuid;
begin
  perform public.competition_lock(p_id);
  select * into f from public.competition_facts(p_id);
  if f.state = 'open' then return jsonb_build_object('changed', false, 'revision', f.revision); end if;
  if f.status <> 'draft' or exists (select 1 from public.tournaments t where t.id = f.tournament_id and t.status <> 'active') then raise exception 'closed' using errcode = '55000'; end if;
  if p_revision is distinct from f.revision or p_terms_token is distinct from f.token then raise exception 'conflict' using errcode = '40001'; end if;
  if f.starts_on is null or f.place is null or not exists (select 1 from public.competition_invites i where i.competition_id = p_id) then
    raise exception 'incomplete details' using errcode = '22023';
  end if;
  if exists (select 1 from public.competition_invites i join public.players x on x.id = i.player_id where i.competition_id = p_id and x.status <> 'active') then
    raise exception 'bad players' using errcode = '22023';  -- ребенок ушел после выбора
  end if;
  if f.deadline <= clock_timestamp() then raise exception 'deadline passed' using errcode = '55000'; end if;
  update public.competitions x set status = 'published', published_at = now(), revision = x.revision + 1, updated_at = now() where x.id = p_id;
  update public.competition_invites i set invited_at = now() where i.competition_id = p_id;
  perform public.competition_log_add(p_id, null, 'published', jsonb_build_object('terms', f.material));
  for p in select i.player_id from public.competition_invites i where i.competition_id = p_id order by 1 loop perform public.competition_log_add(p_id, p, 'invited', null); end loop;
  return jsonb_build_object('changed', true, 'revision', f.revision + 1);
end $$;

create or replace function public.competition_cancel(p_id uuid, p_revision int, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.competition_admin(); f record; why text := nullif(btrim(p_reason), '');
begin
  if why is null or length(why) > 200 then raise exception 'bad reason' using errcode = '22023'; end if;
  perform public.competition_lock(p_id);
  select * into f from public.competition_facts(p_id);
  if f.status = 'cancelled' then return jsonb_build_object('changed', false, 'revision', f.revision); end if;
  if f.state <> 'open' then raise exception 'closed' using errcode = '55000'; end if;
  if p_revision is distinct from f.revision then raise exception 'conflict' using errcode = '40001'; end if;
  update public.competitions x set status = 'cancelled', cancelled_at = now(), cancel_reason = why, revision = x.revision + 1, updated_at = now() where x.id = p_id;
  perform public.competition_log_add(p_id, null, 'cancelled', jsonb_build_object('reason', why));
  return jsonb_build_object('changed', true, 'revision', f.revision + 1);
end $$;

create or replace function public.competition_delete_draft(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.competition_admin(); s text;
begin
  select x.status into s from public.competitions x where x.id = p_id and x.club_id = c for update;
  if s is null then return false; end if;
  if s <> 'draft' then raise exception 'closed' using errcode = '55000'; end if;
  delete from public.competitions x where x.id = p_id;
  return true;
end $$;

create or replace function public.my_competition_invitations() returns table(competition_id uuid, player_id uuid, player_name text, state text, kind text, name text, starts_on date, ends_on date,
  starts_time time, place text, terms text, fee numeric, deadline timestamptz, cancel_reason text, answer_state text, last_answer text, answered_at timestamptz, answered_by_me boolean,
  changed_fields text[], can_answer boolean, invited_at timestamptz, terms_token text, rev int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare me uuid := public.current_user_id(); c uuid := public.club_event_current_club();
begin
  if me is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select x.id, p.id, p.full_name, f.state, f.kind, f.name, f.starts_on, f.ends_on, f.starts_time, f.place, f.terms, f.fee, f.deadline, f.cancel_reason,
      a.v, i.answer, i.answered_at, coalesce(i.answered_by = me, false),
      case when a.v = 'reconfirm' then array(select e.key from jsonb_each(f.material) e where e.value is distinct from i.answered_terms -> e.key order by e.key) else '{}'::text[] end,
      f.state = 'open' and f.deadline > clock_timestamp() and p.status <> 'inactive', i.invited_at, f.token, i.rev
    from public.player_guardians g join public.players p on p.id = g.player_id
    join public.competition_invites i on i.player_id = p.id and i.status = 'active'
    join public.competitions x on x.id = i.competition_id and x.status <> 'draft'
    cross join lateral public.competition_facts(x.id) f
    cross join lateral (select public.competition_answer_state(i, f.terms_version) as v) a
    where g.user_id = me and p.club_id = c and public.parent_access_ok(me, p.id)
    order by f.starts_on, f.name, x.id, p.full_name, p.id;
end $$;

create or replace function public.competition_answer(p_id uuid, p_player uuid, p_answer text, p_terms_token text, p_rev int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.current_user_id(); c uuid := public.club_event_current_club(); f record; i public.competition_invites; ts timestamptz;
begin
  if me is null or not exists (select 1 from public.player_guardians g where g.user_id = me and g.player_id = p_player) or public.parent_access_ok(me, p_player) is not true then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_answer is null or p_answer not in ('yes', 'no') then raise exception 'bad answer' using errcode = '22023'; end if;
  -- Правка, отзыв и отмена ждут ответ, ответ ждет их; ответы за разных детей друг друга не ждут
  perform 1 from public.competitions x where x.id = p_id and x.club_id = c and x.status <> 'draft' for share;
  if found then select * into i from public.competition_invites y where y.competition_id = p_id and y.player_id = p_player and y.status = 'active' for update; end if;
  if i.player_id is null then raise exception 'invitation not found' using errcode = 'P0002'; end if;
  select * into f from public.competition_facts(p_id);
  if public.competition_answer_state(i, f.terms_version) = p_answer then  -- повтор
    return jsonb_build_object('changed', false, 'answer', i.answer, 'answered_at', i.answered_at, 'rev', i.rev);
  end if;
  if f.state <> 'open' or exists (select 1 from public.players p where p.id = p_player and p.status = 'inactive') then raise exception 'closed' using errcode = '55000'; end if;
  ts := clock_timestamp();
  if f.deadline <= ts then raise exception 'deadline passed' using errcode = '55000'; end if;
  if p_terms_token is distinct from f.token then raise exception 'conditions changed' using errcode = '40001'; end if;
  if p_rev is distinct from i.rev then raise exception 'conflict' using errcode = '40001'; end if;
  update public.competition_invites y set answer = p_answer, answered_terms = f.material, answered_version = f.terms_version, answered_at = ts, answered_by = me, rev = y.rev + 1
    where y.competition_id = p_id and y.player_id = p_player;
  perform public.competition_log_add(p_id, p_player, 'answered', jsonb_build_object('answer', p_answer, 'previous', i.answer, 'terms', f.material));
  return jsonb_build_object('changed', true, 'answer', p_answer, 'answered_at', ts, 'rev', i.rev + 1);
end $$;

-- Турнир с опубликованным или отмененным приглашением не удаляется (ответы и история остаются), черновик удаляется вместе с ним.
create or replace function public.competition_tournament_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.competitions c where c.tournament_id = old.id and c.status <> 'draft') then raise exception 'event not empty'; end if;
  return old;
end $$;
drop trigger if exists competition_tournament_guard on public.tournaments;
create trigger competition_tournament_guard before delete on public.tournaments for each row execute function public.competition_tournament_guard();

-- Дату или взнос сменили в самом турнире: новая версия условий, ответы нужно подтвердить заново. Повтор тех же значений ничего не меняет.
create or replace function public.competition_tournament_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.competitions; f record; was jsonb; n int;
begin
  for c in select * from public.competitions x where x.tournament_id = new.id and x.status <> 'cancelled' for update loop
    select * into f from public.competition_facts(c.id);
    was := f.material || jsonb_build_object('fee', old.fee, 'starts_on', coalesce(old.starts_on, c.starts_on), 'ends_on', greatest(c.ends_on, coalesce(old.starts_on, c.starts_on)));
    if was = f.material then continue; end if;
    select count(*)::int into n from public.competition_invites i where i.competition_id = c.id and public.competition_answer_state(i, c.terms_version) in ('yes', 'no');
    update public.competitions x set terms_version = x.terms_version + 1 where x.id = c.id;
    if c.status = 'published' then
      perform public.competition_log_add(c.id, null, 'updated', jsonb_build_object('source', 'tournament', 'reset', n, 'before', was, 'after', f.material));
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists competition_tournament_changed on public.tournaments;
create trigger competition_tournament_changed after update on public.tournaments for each row
  when (old.fee is distinct from new.fee or old.starts_on is distinct from new.starts_on) execute function public.competition_tournament_changed();

revoke execute on function public.competition_admin(), public.competition_has_family(uuid), public.competition_facts(uuid),
  public.competition_answer_state(public.competition_invites, int), public.competition_log_add(uuid, uuid, text, jsonb), public.competition_lock(uuid),
  public.competition_tournament_guard(), public.competition_tournament_changed(), public.competition_candidates(), public.competition_list(), public.competition_get(uuid), public.competition_history(uuid, uuid),
  public.competition_save(uuid, int, jsonb, boolean), public.competition_invites_set(uuid, int, uuid[]), public.competition_publish(uuid, int, text),
  public.competition_cancel(uuid, int, text), public.competition_delete_draft(uuid), public.my_competition_invitations(),
  public.competition_answer(uuid, uuid, text, text, int) from public, anon, authenticated, service_role;
grant execute on function public.competition_candidates(), public.competition_list(), public.competition_get(uuid), public.competition_history(uuid, uuid),
  public.competition_save(uuid, int, jsonb, boolean), public.competition_invites_set(uuid, int, uuid[]), public.competition_publish(uuid, int, text),
  public.competition_cancel(uuid, int, text), public.competition_delete_draft(uuid), public.my_competition_invitations(),
  public.competition_answer(uuid, uuid, text, text, int) to authenticated;
reset check_function_bodies;
