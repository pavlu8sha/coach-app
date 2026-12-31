-- 0430 (Issue #265, второй этап): дистанционный тренер по подписке для внешних игроков. Условия: docs/REMOTE_COACH_ACCEPTANCE.md.
--  * Внешний ученик: players.status = 'remote' без группы; родитель хранится в remote_members, а не в player_guardians,
--    поэтому расписание, абонементы, долги, рассылки и остальное приложение клуба его не видят.
--  * Месяц подписки: remote_periods со снимком условий; деньги в общем журнале service_payments (kind = 'remote').
--  * Продажа выключена, пока администратор не задаст цену, лимит видео и срок ответа.
--  * Функции 0398 и кассы правятся точечной заменой текста в действующем определении, а не копией тела: параллельные изменения этих
--    функций не теряются, а если место правки изменилось, миграция останавливается с ошибкой и ничего не меняет.
-- Зависит от 0398, 0413 (группы пробного запуска), 0188, 0379, 0429 (часовой пояс клуба). Откат: db/ops/rollback-0430-remote-coach.sql.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

do $$ begin
  if to_regprocedure('public.homework_on_for(uuid)') is null then raise exception '0430: сначала примените 0413' using errcode = '55000'; end if;
  if to_regprocedure('public.club_tz_of(uuid)') is null then raise exception '0430: сначала примените 0429' using errcode = '55000'; end if;
end $$;

create or replace function pg_temp.swap_text(f regprocedure, a text, b text) returns void language plpgsql as $h$
declare d text := pg_get_functiondef(f);
begin
  if position(b in d) > 0 and (position(a in b) > 0 or position(a in d) = 0) then return; end if; -- уже заменено
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then
    raise exception '0430: в % не найдено ровно одно место для правки: %', f, a using errcode = '55000';
  end if;
  execute replace(d, a, b);
end $h$;

-- Новый статус игрока и новый вид платежа: остальные значения берутся из действующих ограничений
do $$
declare d text;
begin
  select pg_get_constraintdef(oid) into strict d from pg_constraint where conrelid = 'public.players'::regclass and conname = 'players_status_check';
  if d not like '%''remote''%' then
    if d not like '%''active''::text%' then raise exception '0430: неожиданное ограничение players_status_check: %', d using errcode = '55000'; end if;
    alter table public.players drop constraint players_status_check;
    execute 'alter table public.players add constraint players_status_check ' || replace(d, '''active''::text', '''active''::text, ''remote''::text');
  end if;
  select pg_get_constraintdef(oid) into strict d from pg_constraint where conrelid = 'public.service_payments'::regclass and conname = 'service_payments_kind_check';
  if d not like '%''remote''%' then
    if d not like '%''event''::text%' then raise exception '0430: неожиданное ограничение service_payments_kind_check: %', d using errcode = '55000'; end if;
    alter table public.service_payments drop constraint service_payments_kind_check;
    execute 'alter table public.service_payments add constraint service_payments_kind_check ' || replace(d, '''event''::text', '''event''::text, ''remote''::text');
  end if;
end $$;

-- Прямое чтение и запись players из приложения внешних учеников не видят (условие П2)
drop policy if exists players_remote_hidden on public.players;
create policy players_remote_hidden on public.players as restrictive for all to authenticated, anon
  using (status <> 'remote') with check (status <> 'remote');

create table if not exists public.remote_settings (
  club_id uuid primary key references public.clubs(id),
  enabled boolean not null default false,
  price numeric(10,2) check (price between 1 and 10000000),
  video_limit int check (video_limit between 1 and 200),
  reply_hours int check (reply_hours between 1 and 336),
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (not enabled or (price is not null and video_limit is not null and reply_hours is not null))
);

create table if not exists public.remote_members (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  player_id uuid not null unique references public.players(id), -- без каскада: удаление ученика идёт только через функции ниже
  parent_id uuid not null references public.users(id),
  coach_id uuid references public.users(id) on delete set null,
  birth_year int check (birth_year between 1990 and 2100),
  about text not null default '' check (char_length(about) <= 500),
  consent_version text not null,
  consent_at timestamptz not null default now(),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (parent_id, request_id),
  foreign key (player_id, club_id) references public.players (id, club_id)
);
create index if not exists remote_members_club on public.remote_members (club_id) where closed_at is null;
create index if not exists remote_members_coach on public.remote_members (coach_id) where closed_at is null;

create table if not exists public.remote_periods (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.remote_members(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  price numeric(10,2) not null check (price > 0),
  video_limit int not null check (video_limit > 0),
  reply_hours int not null check (reply_hours > 0),
  payment_id uuid not null unique references public.service_payments(id),
  confirmed_by uuid references public.users(id) on delete set null,
  request_id uuid not null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.users(id) on delete set null,
  void_reason text check (char_length(void_reason) <= 300),
  reminded_at timestamptz,
  check (ends_at > starts_at),
  check ((voided_at is null) = (void_reason is null)),
  unique (member_id, request_id)
);
create unique index if not exists remote_periods_start on public.remote_periods (member_id, starts_at) where voided_at is null;

alter table public.remote_settings enable row level security;
alter table public.remote_members enable row level security;
alter table public.remote_periods enable row level security;
revoke all on public.remote_settings, public.remote_members, public.remote_periods from public, anon, authenticated, service_role;

-- ===== Внутренние проверки (приложению недоступны) =====
create or replace function public.remote_parent_of(p uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.parent_id from public.remote_members m where m.player_id = p and m.closed_at is null
$$;

create or replace function public.remote_is_parent(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.remote_parent_of(p) = public.current_user_id(), false)
$$;

-- Назначенный тренер, пока он остаётся тренером клуба
create or replace function public.remote_is_coach(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.remote_members m where m.player_id = p and m.closed_at is null
                   and m.coach_id = public.current_user_id() and public.is_coach_of_club(m.club_id))
$$;

create or replace function public.remote_admin_club() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_current_club();
begin
  if c is null or not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return c;
end $$;

-- Оплаченный период, в который попадает момент t
create or replace function public.remote_period_at(p uuid, t timestamptz) returns public.remote_periods
language sql stable security definer set search_path = '' as $$
  select r.* from public.remote_periods r join public.remote_members m on m.id = r.member_id
   where m.player_id = p and r.voided_at is null and r.starts_at <= t and r.ends_at > t
   order by r.starts_at desc limit 1
$$;

create or replace function public.remote_was_paid(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.remote_periods r join public.remote_members m on m.id = r.member_id where m.player_id = p and r.voided_at is null)
$$;

-- Сколько видео периода израсходовано. Загрузка того же задания не считается: новая её заменит; просроченная тоже: 0398 её уже не примет.
create or replace function public.remote_videos_used(p uuid, r public.remote_periods, p_task uuid default null) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.homework_submissions s
   where s.player_id = p and s.created_at >= r.starts_at and s.created_at < r.ends_at
     and (s.status in ('pending', 'accepted', 'retry') or (s.status = 'uploading' and s.purge_after > now() and s.task_id is distinct from p_task and p_task is not null))
$$;

create or replace function public.remote_assert_can_send(p uuid, p_task uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare r public.remote_periods := public.remote_period_at(p, now());
begin
  if r.id is null then raise exception 'subscription ended' using errcode = '22023'; end if;
  if public.remote_videos_used(p, r, p_task) >= r.video_limit then raise exception 'video limit reached' using errcode = '22023'; end if;
end $$;

create or replace function public.remote_due_at(p uuid, p_created timestamptz, p_submitted timestamptz) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select p_submitted + make_interval(hours => (public.remote_period_at(p, p_created)).reply_hours)
$$;

-- Подписка глазами семьи и тренера; у игрока клуба null
create or replace function public.remote_view(p uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('member_id', m.id, 'player_id', m.player_id, 'name', pl.full_name, 'requested_at', m.created_at,
      'state', case when r.id is not null then 'active' when public.remote_was_paid(p) then 'ended' else 'waiting' end,
      'videos_used', case when r.id is not null then public.remote_videos_used(p, r) end, 'video_limit', r.video_limit, 'reply_hours', r.reply_hours,
      'ends_at', r.ends_at,
      'paid_until', (select max(x.ends_at) from public.remote_periods x where x.member_id = m.id and x.voided_at is null))
    from public.remote_members m join public.players pl on pl.id = m.player_id
    left join lateral public.remote_period_at(p, now()) r on true
   where m.player_id = p and m.closed_at is null
$$;

-- ===== Сообщения. player_ids пустой: согласие внешнего родителя хранится в remote_members, а не в связях клуба. =====
create or replace function public.remote_enqueue_family(p uuid, k text, t text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.remote_parent_of(p);
begin
  if u is not null then perform public.enqueue_notification(u, k, t, null::uuid[]);
  else perform public.enqueue_to_guardians(p, k, t);
  end if;
end $$;

create or replace function public.remote_notify_admins(c uuid, k text, t text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  for u in select x.id from public.users x where x.is_admin and x.club_id = c loop
    perform public.enqueue_notification(u, k, t, null::uuid[]);
  end loop;
end $$;

create or replace function public.remote_notify_video(p uuid, p_child text, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.remote_members; u uuid; txt text;
begin
  select * into m from public.remote_members where player_id = p and closed_at is null;
  if not found then return; end if;
  txt := '📹 Видео на проверку: ' || p_child || ' (дистанционно), «' || p_title || '». Откройте «Домашние задания».';
  for u in select x.id from public.users x
            where (m.coach_id is not null and x.id = m.coach_id) or (m.coach_id is null and x.is_admin and x.club_id = m.club_id) loop
    if not exists (select 1 from public.notifications n where n.user_id = u and n.kind = 'homework_submitted' and n.created_at > now() - interval '6 hours') then
      perform public.enqueue_notification(u, 'homework_submitted', txt, null::uuid[]);
    end if;
  end loop;
end $$;

-- Снять видео с проверки и поставить файлы на удаление (как при отзыве согласия в 0398)
create or replace function public.remote_drop_videos(p uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('homework_player:' || p::text));
  update public.homework_submissions
     set purge_after = least(purge_after, now()),
         status = case when status in ('uploading', 'pending') then 'withdrawn' else status end
   where player_id = p and file_deleted_at is null;
  update public.homework_video_consents set granted = false, changed_at = now() where player_id = p and granted;
end $$;

create or replace function public.remote_erase_parent(u uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.remote_members;
begin
  for m in select * from public.remote_members where parent_id = u order by id for update loop
    perform public.remote_drop_videos(m.player_id);
    update public.players set full_name = 'Удаленный ученик' where id = m.player_id;
    update public.player_profiles set first_name = null, last_name = null where player_id = m.player_id;
    update public.remote_members set about = '', birth_year = null, closed_at = coalesce(closed_at, now()) where id = m.id;
  end loop;
end $$;

-- ===== Семья =====
create or replace function public.remote_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := public.current_user_id(); c uuid := public.club_event_current_club(); child boolean;
begin
  if u is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  child := exists (select 1 from public.child_links l where l.user_id = u);
  return jsonb_build_object(
    'offer', (select jsonb_build_object('price', s.price, 'video_limit', s.video_limit, 'reply_hours', s.reply_hours)
                from public.remote_settings s where s.club_id = c and s.enabled and not child),
    'members', coalesce((select jsonb_agg(public.remote_view(m.player_id) order by m.created_at, m.id)
                           from public.remote_members m where m.parent_id = u and m.closed_at is null), '[]'::jsonb));
end $$;

create or replace function public.remote_apply(p_req uuid, p_name text, p_year int, p_about text, p_consent text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.current_user_id(); c uuid := public.club_event_current_club(); nm text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
        ab text := btrim(coalesce(p_about, '')); y int := extract(year from public.tbilisi_day((select public.club_tz()), now()))::int; pid uuid;
begin
  if u is null or c is null or exists (select 1 from public.child_links l where l.user_id = u) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_req is null then raise exception 'request id required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('remote_apply:' || u::text, 0));
  select m.player_id into pid from public.remote_members m where m.parent_id = u and m.request_id = p_req;
  if found then return pid; end if; -- повтор после потерянного ответа
  if not exists (select 1 from public.remote_settings s where s.club_id = c and s.enabled) then raise exception 'subscription is off' using errcode = '22023'; end if;
  if char_length(nm) not between 3 and 80 or nm !~ '[[:alpha:]]' then raise exception 'bad name' using errcode = '22023'; end if;
  if p_year is null or p_year not between y - 18 and y - 2 then raise exception 'bad year' using errcode = '22023'; end if;
  if char_length(ab) > 500 then raise exception 'about too long' using errcode = '22023'; end if;
  if not exists (select 1 from public.consent_versions v where v.version = p_consent and v.active) then raise exception 'consent required' using errcode = '22023'; end if;
  if (select count(*) from public.remote_members m where m.parent_id = u and m.closed_at is null and not public.remote_was_paid(m.player_id)) >= 3 then
    raise exception 'too many requests' using errcode = '22023';
  end if;
  insert into public.players (club_id, full_name, status) values (c, nm, 'remote') returning id into pid;
  insert into public.remote_members (club_id, player_id, parent_id, birth_year, about, consent_version, request_id) values (c, pid, u, p_year, ab, p_consent, p_req);
  perform public.remote_notify_admins(c, 'remote_request', '🌐 Заявка на дистанционного тренера: ' || nm || ', ' || p_year || E'\nОткройте «Домашние задания», вкладка «Подписка».');
  return pid;
end $$;

-- Убрать ученика: неоплаченная заявка удаляется целиком; после оплат связь закрывается, а платежи и оценки остаются
create or replace function public.remote_leave(p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.current_user_id(); m public.remote_members; adm boolean; nm text;
begin
  select * into m from public.remote_members where id = p_member for update;
  adm := m.id is not null and public.is_admin() and m.club_id = public.club_event_current_club();
  if m.id is null or u is null or not (m.parent_id = u or adm) then raise exception 'forbidden' using errcode = '42501'; end if;
  if m.closed_at is not null then return; end if;
  if exists (select 1 from public.remote_periods r where r.member_id = m.id and r.voided_at is null and r.ends_at > now()) then
    raise exception 'subscription active' using errcode = '22023';
  end if;
  select full_name into nm from public.players where id = m.player_id;
  if m.parent_id <> u then
    perform public.enqueue_notification(m.parent_id, 'remote_closed', 'Дистанционный тренер: заявка или подписка закрыта администратором. Ученик: ' || nm, null::uuid[]);
  end if;
  if exists (select 1 from public.remote_periods r where r.member_id = m.id) then
    perform public.remote_drop_videos(m.player_id);
    update public.remote_members set closed_at = now() where id = m.id;
  else
    delete from public.homework_assignments where player_id = m.player_id;
    delete from public.remote_members where id = m.id;
    delete from public.players where id = m.player_id and status = 'remote';
  end if;
end $$;

-- ===== Администратор =====
create or replace function public.remote_admin() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.remote_admin_club();
begin
  return jsonb_build_object(
    'settings', coalesce((select jsonb_build_object('enabled', s.enabled, 'price', s.price, 'video_limit', s.video_limit, 'reply_hours', s.reply_hours)
                            from public.remote_settings s where s.club_id = c),
                         jsonb_build_object('enabled', false, 'price', null, 'video_limit', null, 'reply_hours', null)),
    'coaches', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', coalesce(x.display_name, 'Без имени')) order by x.display_name, x.id)
                           from public.users x where x.club_id = c and exists (select 1 from public.coach_groups cg join public.groups g on g.id = cg.group_id
                                                                               where cg.user_id = x.id and g.club_id = c)), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(public.remote_view(m.player_id) || jsonb_build_object('birth_year', m.birth_year, 'about', m.about, 'coach_id', m.coach_id,
               'parent_name', x.display_name, 'parent_username', x.telegram_username,
               -- конец оплаченного времени, от которого пойдёт продление; его же ждёт remote_confirm_payment
               'renew_from', (select max(r.ends_at) from public.remote_periods r where r.member_id = m.id and r.voided_at is null and r.ends_at > now()),
               'last_period', (select jsonb_build_object('id', r.id, 'starts_at', r.starts_at, 'ends_at', r.ends_at, 'price', r.price, 'method', sp.method, 'paid_on', sp.paid_on)
                                 from public.remote_periods r join public.service_payments sp on sp.id = r.payment_id
                                where r.member_id = m.id and r.voided_at is null order by r.starts_at desc limit 1),
               'overdue', (select count(*) from public.homework_submissions s where s.player_id = m.player_id and s.status = 'pending' and s.purge_after > now()
                                                                               and public.remote_due_at(s.player_id, s.created_at, s.submitted_at) < now()))
             order by m.created_at desc, m.id)
        from public.remote_members m join public.users x on x.id = m.parent_id where m.club_id = c and m.closed_at is null), '[]'::jsonb));
end $$;

create or replace function public.remote_settings_save(p_enabled boolean, p_price numeric, p_videos int, p_reply_hours int) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.remote_admin_club(); o public.remote_settings; n public.remote_settings;
begin
  perform pg_advisory_xact_lock(hashtextextended('remote_settings:' || c::text, 0));
  if p_enabled is null or (p_enabled and (p_price is null or p_videos is null or p_reply_hours is null)) then raise exception 'terms required' using errcode = '22023'; end if;
  if p_price <> round(p_price, 2) or p_price not between 1 and 10000000 or p_videos not between 1 and 200 or p_reply_hours not between 1 and 336 then
    raise exception 'bad terms' using errcode = '22023';
  end if;
  select * into o from public.remote_settings where club_id = c;
  if found and (o.enabled, o.price, o.video_limit, o.reply_hours) is not distinct from (p_enabled, p_price, p_videos, p_reply_hours) then return; end if;
  insert into public.remote_settings as s (club_id, enabled, price, video_limit, reply_hours, updated_by) values (c, p_enabled, p_price, p_videos, p_reply_hours, public.current_user_id())
  on conflict (club_id) do update set enabled = excluded.enabled, price = excluded.price, video_limit = excluded.video_limit, reply_hours = excluded.reply_hours,
    updated_by = excluded.updated_by, updated_at = now()
  returning s.* into n;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'remote_settings', 'remote_settings', c, case when o.club_id is not null then to_jsonb(o) end, to_jsonb(n));
end $$;

create or replace function public.remote_set_coach(p_member uuid, p_coach uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.remote_admin_club(); m public.remote_members;
begin
  select * into m from public.remote_members where id = p_member and club_id = c and closed_at is null for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_coach is not null and not exists (select 1 from public.users x join public.coach_groups cg on cg.user_id = x.id join public.groups g on g.id = cg.group_id
                                          where x.id = p_coach and x.club_id = c and g.club_id = c) then
    raise exception 'bad coach' using errcode = '22023';
  end if;
  if m.coach_id is not distinct from p_coach then return; end if;
  update public.remote_members set coach_id = p_coach where id = m.id;
  if p_coach is not null then
    perform public.enqueue_notification(p_coach, 'remote_coach', '🌐 Вам назначен дистанционный ученик: ' || (select full_name from public.players where id = m.player_id), null::uuid[]);
  end if;
end $$;

-- Деньги получены: месяц подписки и платёж одной операцией. p_price и p_renew_from — то, что администратор видел на экране.
create or replace function public.remote_confirm_payment(p_member uuid, p_price numeric, p_renew_from timestamptz, p_method text, p_paid_on date, p_req uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.remote_admin_club(); m public.remote_members; s public.remote_settings; ex public.remote_periods; pay uuid; rid uuid := gen_random_uuid();
        d date := public.tbilisi_day((select public.club_tz()), now()); z text := public.club_tz_of(c); last_end timestamptz; a timestamptz; b timestamptz;
begin
  if p_req is null then raise exception 'request id required' using errcode = '22023'; end if;
  select * into m from public.remote_members where id = p_member and club_id = c for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ex from public.remote_periods where member_id = m.id and request_id = p_req;
  if found then return jsonb_build_object('id', ex.id, 'ends_at', ex.ends_at, 'duplicate', true); end if;
  if m.closed_at is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.remote_settings where club_id = c for share;
  if not found or not s.enabled then raise exception 'subscription is off' using errcode = '22023'; end if;
  if p_price is distinct from s.price then raise exception 'price changed' using errcode = '22023'; end if;
  perform public.service_method_ok(p_method);
  if p_paid_on is null or p_paid_on > d or p_paid_on < d - 60 then raise exception 'bad date' using errcode = '22023'; end if;
  select max(r.ends_at) into last_end from public.remote_periods r where r.member_id = m.id and r.voided_at is null and r.ends_at > now();
  if last_end is distinct from p_renew_from then raise exception 'subscription changed' using errcode = '22023'; end if;
  if exists (select 1 from public.remote_periods r where r.member_id = m.id and r.voided_at is null and r.starts_at > now()) then
    raise exception 'already paid ahead' using errcode = '22023';
  end if;
  a := coalesce(last_end, now());
  b := ((a at time zone z) + interval '1 month') at time zone z;
  insert into public.service_payments (kind, ref_id, player_id, amount, paid_on, method, op, request_id)
  values ('remote', rid, m.player_id, s.price, p_paid_on, btrim(p_method), 'payment', p_req) returning id into pay;
  insert into public.remote_periods (id, member_id, starts_at, ends_at, price, video_limit, reply_hours, payment_id, confirmed_by, request_id)
  values (rid, m.id, a, b, s.price, s.video_limit, s.reply_hours, pay, public.current_user_id(), p_req);
  perform public.enqueue_notification(m.parent_id, 'remote_paid', '✅ Дистанционный тренер: оплата получена, подписка действует до ' || to_char(b at time zone z, 'DD.MM.YYYY')
    || E'\nУченик: ' || (select full_name from public.players where id = m.player_id) || E'\nВидео за месяц: ' || s.video_limit, null::uuid[]);
  return jsonb_build_object('id', rid, 'ends_at', b, 'duplicate', false);
end $$;

-- Отмена ошибочной оплаты или полный возврат: сторно в журнале, период закрыт
create or replace function public.remote_void_payment(p_period uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.remote_admin_club(); m public.remote_members; r public.remote_periods; sp public.service_payments; why text := btrim(coalesce(p_reason, ''));
begin
  select x.* into m from public.remote_members x join public.remote_periods y on y.member_id = x.id where y.id = p_period and x.club_id = c for update of x;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from public.remote_periods where id = p_period for update;
  if r.voided_at is not null then return; end if;
  if char_length(why) not between 3 and 300 then raise exception 'reason required' using errcode = '22023'; end if;
  if exists (select 1 from public.remote_periods n where n.member_id = m.id and n.voided_at is null and n.starts_at > r.starts_at) then
    raise exception 'void later period first' using errcode = '22023';
  end if;
  -- тот же ключ, что в payment_method_change (0442): способ оплаты не исправят, пока записывается отмена, и наоборот
  perform pg_advisory_xact_lock(hashtextextended('service_payments:' || r.payment_id::text, 719));
  select * into strict sp from public.service_payments where id = r.payment_id;
  insert into public.service_payments (kind, ref_id, player_id, amount, paid_on, method, op, cancels, note)
  values ('remote', r.id, sp.player_id, -sp.amount, public.tbilisi_day((select public.club_tz()), now()), sp.method, 'reversal', sp.id, why);
  update public.remote_periods set voided_at = now(), voided_by = public.current_user_id(), void_reason = why where id = r.id;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
  values (public.current_user_id(), 'remote_void', 'remote_periods', r.id, jsonb_build_object('payment_id', sp.id, 'amount', sp.amount, 'reason', why));
end $$;

-- Дистанционные ученики, которым сотрудник может назначить задание лично
create or replace function public.remote_students() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.homework_staff_club();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('player_id', m.player_id, 'name', pl.full_name) order by pl.full_name, m.id)
                     from public.remote_members m join public.players pl on pl.id = m.player_id
                    where m.club_id = c and m.closed_at is null and (public.remote_period_at(m.player_id, now())).id is not null
                      and public.homework_can_review(m.player_id)), '[]'::jsonb);
end $$;

-- Напоминание за 3 дня до конца последнего оплаченного периода: только расписание (db/ops/remote_remind_cron.sql)
create or replace function public.remote_remind_ending() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select p.id, p.ends_at, m.parent_id, pl.full_name, public.club_tz_of(m.club_id) as tz from public.remote_periods p join public.remote_members m on m.id = p.member_id join public.players pl on pl.id = m.player_id
            where p.voided_at is null and p.reminded_at is null and m.closed_at is null and p.ends_at > now() and p.ends_at <= now() + interval '3 days'
              and not exists (select 1 from public.remote_periods x where x.member_id = m.id and x.voided_at is null and x.starts_at > p.starts_at)
            order by p.id for update of p skip locked
  loop
    perform public.enqueue_notification(r.parent_id, 'remote_ending', '⏳ Дистанционный тренер: подписка заканчивается ' || to_char(r.ends_at at time zone r.tz, 'DD.MM')
      || E'\nУченик: ' || r.full_name || E'\nЧтобы продолжить, оплатите следующий месяц: «О клубе», «Тренер онлайн».', null::uuid[]);
    update public.remote_periods set reminded_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ===== Точечные правки действующих функций =====
select pg_temp.swap_text('public.homework_is_family(uuid)', $a$select public.is_guardian_of(p) or$a$, $b$select public.remote_is_parent(p) or public.is_guardian_of(p) or$b$);
select pg_temp.swap_text('public.homework_can_review(uuid)', $a$or public.is_coach_of_player(p))$a$, $b$or public.is_coach_of_player(p) or public.remote_is_coach(p))$b$);
select pg_temp.swap_text('public.homework_consent_ok(uuid)', $a$and c.granted and public.parent_access_ok(c.parent_id, p))$a$, $b$and c.granted and (public.parent_access_ok(c.parent_id, p) or public.remote_parent_of(p) = c.parent_id))$b$);
select pg_temp.swap_text('public.homework_consent_set(uuid,boolean,text)', $a$or not public.is_guardian_of(p) then$a$, $b$or not (public.is_guardian_of(p) or public.remote_is_parent(p)) then$b$);
select pg_temp.swap_text('public.homework_consent_set(uuid,boolean,text)', $a$  if not public.is_guardian_of(p) then raise$a$, $b$  if not (public.is_guardian_of(p) or public.remote_is_parent(p)) then raise$b$);
select pg_temp.swap_text('public.homework_consent_set(uuid,boolean,text)', $a$p_version is distinct from 'v1' then$a$, $b$p_version is distinct from (case when public.remote_is_parent(p) then 'remote-v1' else 'v1' end) then$b$);
select pg_temp.swap_text('public.homework_consent_set(uuid,boolean,text)', $a$values (p, u, p_on, 'v1')$a$, $b$values (p, u, p_on, case when public.remote_is_parent(p) then 'remote-v1' else 'v1' end)$b$);
select pg_temp.swap_text('public.homework_drop_lost_consents(uuid)', $a$and public.homework_access_withdrawn(c.parent_id, c.player_id);$a$, $b$and public.homework_access_withdrawn(c.parent_id, c.player_id) and public.remote_parent_of(c.player_id) is distinct from c.parent_id;$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$parent boolean := public.is_guardian_of(p);$a$, $b$parent boolean := public.is_guardian_of(p) or public.remote_is_parent(p);$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$jsonb_build_object('enabled', public.homework_on_for(p), 'name', pl.full_name, 'active', pl.status = 'active',$a$, $b$jsonb_build_object('enabled', pl.status = 'remote' or public.homework_on_for(p), 'name', pl.full_name, 'active', pl.status in ('active', 'remote'), 'remote', public.remote_view(p),$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$if fam and not public.homework_can_review(p) and not public.homework_on_for(p) then$a$, $b$if fam and not public.homework_can_review(p) and not (case when pl.status = 'remote' then public.remote_was_paid(p) else public.homework_on_for(p) end) then$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$'difficulty', k.difficulty, 'points', k.points,$a$, $b$'difficulty', k.difficulty, 'points', case when pl.status = 'remote' then 0 else k.points end,$b$);
select pg_temp.swap_text('public.homework_player(uuid)', $a$(select h.sent or public.homework_is_open(k.id, p) as visible)$a$, $b$(select h.sent or (public.homework_is_open(k.id, p) and (pl.status <> 'remote' or (public.remote_period_at(p, now())).id is not null)) as visible)$b$);
select pg_temp.swap_text('public.homework_submit_begin(uuid,uuid,bigint,text)', $a$  if not public.homework_on_for(p_player) or pl.status <> 'active' then$a$, $b$  if pl.status = 'remote' then perform public.remote_assert_can_send(p_player, p_task);
  elsif not public.homework_on_for(p_player) or pl.status <> 'active' then$b$);
select pg_temp.swap_text('public.homework_submit_finish(uuid,boolean,bigint)', $a$or not public.homework_on_for(pid)
     or not exists (select 1 from public.players pl where pl.id = pid and pl.status = 'active')
     or not (exists ($a$, $b$or (public.remote_parent_of(pid) is null and (not public.homework_on_for(pid)
     or not exists (select 1 from public.players pl where pl.id = pid and pl.status = 'active')))
     or not (coalesce(public.remote_parent_of(pid) = s.submitted_by, false) or exists ($b$);
select pg_temp.swap_text('public.homework_submit_finish(uuid,boolean,bigint)', $a$  for coach in select cg.user_id from public.coach_groups$a$, $b$  perform public.remote_notify_video(s.player_id, child, k.title);
  for coach in select cg.user_id from public.coach_groups$b$);
select pg_temp.swap_text('public.homework_queue(integer)', $a$k.criteria, k.points, s.submitted_at,$a$, $b$k.criteria, case when pl.status = 'remote' then 0 else k.points end as points, pl.status = 'remote' as remote, public.remote_due_at(s.player_id, s.created_at, s.submitted_at) as due_at, s.submitted_at,$b$);
select pg_temp.swap_text('public.homework_review(uuid,boolean,integer,text)', $a$if p_accept and k.points > 0 then$a$, $b$if p_accept and k.points > 0 and public.remote_parent_of(s.player_id) is null then$b$);
select pg_temp.swap_text('public.homework_review(uuid,boolean,integer,text)', $a$if public.homework_on_for(s.player_id) then$a$, $b$if public.homework_on_for(s.player_id) or public.remote_parent_of(s.player_id) is not null then$b$);
select pg_temp.swap_text('public.homework_review(uuid,boolean,integer,text)', $a$perform public.enqueue_to_guardians(s.player_id,$a$, $b$perform public.remote_enqueue_family(s.player_id,$b$);
select pg_temp.swap_text('public.homework_assign(uuid,uuid[],uuid,date)', $a$  return n;
end$a$, $b$  if public.remote_parent_of(fresh_player) is not null then
    perform public.remote_enqueue_family(fresh_player, 'homework_assigned', '📹 Домашнее задание: «' || k.title || '»' || coalesce(E'\nСрок: ' || to_char(p_due, 'DD.MM'), ''));
  end if;
  return n;
end$b$);
select pg_temp.swap_text('public.homework_library()', $a$or public.is_coach_of_player(a.player_id))$a$, $b$or public.homework_can_review(a.player_id))$b$);
select pg_temp.swap_text('public.homework_unassign(uuid)', $a$or public.is_coach_of_player(a.player_id))$a$, $b$or public.homework_can_review(a.player_id))$b$);
select pg_temp.swap_text('public.cash_find_players(text)', $a$position(needle in lower(p.full_name)) > 0$a$, $b$p.status <> 'remote' and position(needle in lower(p.full_name)) > 0$b$);
select pg_temp.swap_text('public.cash_report(date,date,text,uuid,text)', $a$when 'event' then 'Мероприятие' else$a$, $b$when 'event' then 'Мероприятие' when 'remote' then 'Дистанционный тренер' else$b$);
select pg_temp.swap_text('public.cash_day_service(date)', $a$when 'event' then 'Мероприятие' else$a$, $b$when 'event' then 'Мероприятие' when 'remote' then 'Дистанционный тренер' else$b$);
select pg_temp.swap_text('public.erase_parent(uuid)', $a$from data_requests where id = r and status = 'open';$a$, $b$from data_requests where id = r and status = 'open' for update;$b$);
select pg_temp.swap_text('public.erase_parent(uuid)', $a$  update users set display_name = null where id = req.user_id;$a$, $b$  perform public.remote_erase_parent(req.user_id);
  update users set display_name = null where id = req.user_id;$b$);

-- ===== Права: сначала закрыть всё, затем открыть нужное =====
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'remote\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function public.remote_state(), public.remote_apply(uuid, text, int, text, text), public.remote_leave(uuid), public.remote_admin(),
  public.remote_settings_save(boolean, numeric, int, int), public.remote_set_coach(uuid, uuid), public.remote_students(),
  public.remote_confirm_payment(uuid, numeric, timestamptz, text, date, uuid), public.remote_void_payment(uuid, text)
  to authenticated;
grant execute on function public.remote_remind_ending() to service_role;

commit;
