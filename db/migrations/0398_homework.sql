-- 0398 (Issue #265, #267): домашние видеозадания. Условия приёмки: docs/HOMEWORK_ACCEPTANCE.md.
-- Тренер публикует задание со ссылкой на видеоурок, семья отправляет видео, тренер группы принимает или просит повторить;
-- принятое задание открывает следующий уровень навыка и начисляет баллы в общий журнал.
--  * Таблицы закрыты для всех ролей API, работа только через функции ниже.
--  * Видео лежит в закрытом хранилище homework без политик чтения. Ссылку на загрузку и просмотр выдаёт Edge Function
--    homework-video после проверки прав здесь (homework_submit_begin, homework_video_path от имени пользователя).
--  * Раздел для семей выключен, пока администратор не включит homework.enabled.
-- Зависит от 0118 (журнал баллов), 0129, 0173, 0176, 0247. Откат: db/ops/rollback-0398-homework.sql.
-- Применять в SQL Editor целиком, сначала db/ops/preflight.sql.
begin;

create table if not exists public.homework_tasks (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  skill text not null check (skill in ('dribbling', 'first_touch', 'passing', 'shooting', 'juggling', 'fitness', 'goalkeeper')),
  level int not null check (level between 1 and 20),
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  criteria text not null default '' check (char_length(criteria) <= 1000),
  video_url text check (char_length(video_url) <= 300 and video_url ~* '^https://((www\.|m\.)?youtube\.com/(watch\?|shorts/|embed/|live/)|youtu\.be/)[a-z0-9_?=&%./-]+$'),
  difficulty int not null default 1 check (difficulty between 1 and 3),
  points int not null default 1 check (points between 0 and 5),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, club_id)
);
create index if not exists homework_tasks_club on public.homework_tasks (club_id, skill, level);

create table if not exists public.homework_assignments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.homework_tasks(id),
  group_id uuid references public.groups(id) on delete cascade,
  player_id uuid references public.players(id) on delete cascade,
  due_on date,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  check (num_nonnulls(group_id, player_id) = 1)
);
create unique index if not exists homework_assignments_group on public.homework_assignments (task_id, group_id) where cancelled_at is null and group_id is not null;
create unique index if not exists homework_assignments_player on public.homework_assignments (task_id, player_id) where cancelled_at is null and player_id is not null;

-- Согласие родителя на просмотр видео ребёнка тренером. Отдельно от согласия на обработку данных: без него видео не принимаем.
create table if not exists public.homework_video_consents (
  player_id uuid not null references public.players(id) on delete cascade,
  parent_id uuid not null references public.users(id) on delete cascade,
  granted boolean not null,
  text_version text not null, -- какой текст разрешения показан родителю, см. docs/HOMEWORK_ACCEPTANCE.md
  changed_at timestamptz not null default now(),
  primary key (player_id, parent_id)
);

create table if not exists public.homework_submissions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  task_id uuid not null,
  player_id uuid not null, -- без каскада: удаление игрока не должно оставить файл без строки
  status text not null default 'uploading' check (status in ('uploading', 'pending', 'accepted', 'retry', 'withdrawn', 'failed', 'expired')),
  storage_path text not null unique,
  mime text not null check (mime in ('video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp')),
  size_bytes bigint not null check (size_bytes between 1 and 52428800),
  submitted_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  link_at timestamptz not null default now(), -- когда выдана последняя ссылка на загрузку (действует 2 часа, с запасом 3)
  submitted_at timestamptz,
  reviewed_by uuid references public.users(id) on delete set null,
  reviewed_at timestamptz,
  stars int check (stars between 1 and 3),
  comment text check (char_length(comment) <= 500),
  points int not null default 0,
  purge_after timestamptz,       -- когда файл пора удалить
  file_deleted_at timestamptz,
  check ((status = 'accepted') = (stars is not null)),
  -- задание, игрок и отправка всегда одного клуба
  foreign key (task_id, club_id) references public.homework_tasks (id, club_id),
  foreign key (player_id, club_id) references public.players (id, club_id)
);
-- не больше одной незавершённой отправки и одного принятого решения на задание
create unique index if not exists homework_submissions_open on public.homework_submissions (player_id, task_id) where status in ('uploading', 'pending');
create unique index if not exists homework_submissions_accepted on public.homework_submissions (player_id, task_id) where status = 'accepted';
create index if not exists homework_submissions_queue on public.homework_submissions (submitted_at) where status = 'pending';
create index if not exists homework_submissions_player on public.homework_submissions (player_id, created_at);
create index if not exists homework_submissions_purge on public.homework_submissions (purge_after) where file_deleted_at is null;

-- Назначить можно только группе или игроку клуба, которому принадлежит задание
create or replace function public.homework_assignment_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select k.club_id from public.homework_tasks k where k.id = new.task_id) is distinct from
     coalesce((select g.club_id from public.groups g where g.id = new.group_id), (select pl.club_id from public.players pl where pl.id = new.player_id)) then
    raise exception 'assignment club mismatch' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists homework_assignment_guard on public.homework_assignments;
create trigger homework_assignment_guard before insert or update of task_id, group_id, player_id on public.homework_assignments
  for each row execute function public.homework_assignment_guard();

alter table public.homework_tasks enable row level security;
alter table public.homework_assignments enable row level security;
alter table public.homework_video_consents enable row level security;
alter table public.homework_submissions enable row level security;
revoke all on public.homework_tasks, public.homework_assignments, public.homework_video_consents, public.homework_submissions
  from public, anon, authenticated, service_role;

-- Закрытое хранилище. В проверочной базе схемы storage нет, там блок пропускается.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    execute $q$
      insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('homework', 'homework', false, 52428800, array['video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp'])
      on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types
    $q$;
  end if;
end $$;

-- Новый источник в журнале баллов; прежние источники и строки не меняются
alter table public.points_ledger drop constraint if exists points_ledger_source_type_check;
alter table public.points_ledger add constraint points_ledger_source_type_check
  check (source_type in ('group_session', 'individual', 'goalkeeper', 'extra', 'match', 'series_bonus', 'manual', 'homework'));

-- ===== Внутренние проверки (приложению недоступны) =====
create or replace function public.homework_enabled(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.value = 'on' from public.club_settings s where s.club_id = c and s.key = 'homework.enabled' and s.scope = ''), false)
$$;

-- Клуб сотрудника (администратор или тренер своего клуба), иначе отказ
create or replace function public.homework_staff_club() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_current_club();
begin
  if c is null or not (public.is_admin() or public.is_coach_of_club(c)) then raise exception 'forbidden' using errcode = '42501'; end if;
  return c;
end $$;

-- Смотреть и проверять видео игрока: администратор его клуба или тренер его группы
create or replace function public.homework_can_review(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.players pl where pl.id = p and pl.club_id = public.club_event_current_club())
     and (public.is_admin() or public.is_coach_of_player(p))
$$;

create or replace function public.homework_is_family(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_guardian_of(p) or public.is_self_player(p)
$$;

-- Есть согласие хотя бы одного родителя с действующим доступом, и ни один такой родитель его не отозвал
create or replace function public.homework_consent_ok(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.homework_video_consents c where c.player_id = p and c.granted and public.parent_access_ok(c.parent_id, p))
     -- отказ действует, пока родитель связан с ребёнком, даже если его собственный доступ приостановлен
     and not exists (select 1 from public.homework_video_consents c join public.player_guardians g on g.player_id = c.player_id and g.user_id = c.parent_id
                      where c.player_id = p and not c.granted)
$$;

create or replace function public.homework_assignment_due(t uuid, p uuid) returns table (assigned boolean, due_on date)
language sql stable security definer set search_path = '' as $$
  select count(*) > 0, min(a.due_on)
    from public.homework_assignments a join public.players pl on pl.id = p
   where a.task_id = t and a.cancelled_at is null and (a.player_id = p or a.group_id = pl.group_id)
$$;

-- Открыто ли задание: назначено, либо уровень не выше следующего после самого высокого принятого
create or replace function public.homework_is_open(t uuid, p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select k.status = 'published' and (
      (select d.assigned from public.homework_assignment_due(t, p) d)
      or k.level <= coalesce(
        (select min(n.level) from public.homework_tasks n where n.club_id = k.club_id and n.skill = k.skill and n.status = 'published' and n.level > done.level),
        done.level))
    from public.homework_tasks k
    cross join lateral (
      select coalesce(max(x.level), 0) as level from public.homework_submissions s join public.homework_tasks x on x.id = s.task_id
       where s.player_id = p and s.status = 'accepted' and x.skill = k.skill and x.club_id = k.club_id) done
   where k.id = t
$$;

-- ===== Общее состояние: какие входы показывать =====
create or replace function public.homework_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.club_event_current_club(); u uuid := public.current_user_id(); staff boolean;
begin
  if u is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  staff := c is not null and (public.is_admin() or public.is_coach_of_club(c));
  return jsonb_build_object('enabled', public.homework_enabled(c), 'staff', staff, 'admin', c is not null and public.is_admin(),
    -- вход нужен семье и при выключенном разделе, пока есть что отозвать (Д6)
    'keep', exists (select 1 from public.homework_video_consents v
                     where v.granted and v.player_id in (select g.player_id from public.player_guardians g where g.user_id = u)
                       and public.is_guardian_of(v.player_id) and (v.parent_id = u or public.homework_consent_ok(v.player_id)))
         or exists (select 1 from public.homework_submissions s
                     where s.player_id in (select g.player_id from public.player_guardians g where g.user_id = u union select l.player_id from public.child_links l where l.user_id = u)
                       and s.status in ('pending', 'accepted', 'retry') and s.file_deleted_at is null and s.purge_after > now() and public.homework_is_family(s.player_id)),
    'pending', case when staff then (select count(*) from public.homework_submissions s
        where s.status = 'pending' and s.purge_after > now() and public.homework_can_review(s.player_id) and public.homework_consent_ok(s.player_id)) end);
end $$;

create or replace function public.homework_set_enabled(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.homework_staff_club();
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('homework_audience:' || c::text)); -- выключение не теряется, если другой администратор меняет показ (0413)
  insert into public.club_settings as s (club_id, key, scope, value, updated_at)
  values (c, 'homework.enabled', '', case when p_on is true then 'on' else 'off' end, public.tbilisi_day(now()))
  on conflict (club_id, key, scope) do update set value = excluded.value, updated_at = excluded.updated_at
    where s.value is distinct from excluded.value;
end $$;

-- ===== Библиотека (администратор и тренеры клуба) =====
create or replace function public.homework_library() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.homework_staff_club(); u uuid := public.current_user_id(); adm boolean := public.is_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', k.id, 'skill', k.skill, 'level', k.level, 'title', k.title, 'description', k.description, 'criteria', k.criteria,
        'video_url', k.video_url, 'difficulty', k.difficulty, 'points', k.points, 'status', k.status,
        'can_edit', adm or k.created_by is not distinct from u,
        'accepted', (select count(*) from public.homework_submissions s where s.task_id = k.id and s.status = 'accepted'),
        'assignments', coalesce((
          select jsonb_agg(jsonb_build_object('id', a.id, 'group_id', a.group_id, 'player_id', a.player_id, 'due_on', a.due_on,
                   'name', coalesce(g.name, pl.full_name)) order by coalesce(g.name, pl.full_name))
            from public.homework_assignments a left join public.groups g on g.id = a.group_id left join public.players pl on pl.id = a.player_id
           where a.task_id = k.id and a.cancelled_at is null
             and (adm or public.is_coach_of_group(a.group_id) or public.is_coach_of_player(a.player_id))), '[]'::jsonb))
      order by k.skill, k.level, k.title, k.id)
      from public.homework_tasks k where k.club_id = c), '[]'::jsonb);
end $$;

-- Создание (p_id null) и правка. Менять может администратор или автор.
create or replace function public.homework_task_save(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.homework_staff_club(); u uuid := public.current_user_id(); k public.homework_tasks; nid uuid;
begin
  if jsonb_typeof(p) is distinct from 'object' or btrim(coalesce(p ->> 'title', '')) = '' then raise exception 'title required' using errcode = '22023'; end if;
  if p_id is not null then
    select * into k from public.homework_tasks where id = p_id and club_id = c for update;
    if not found or not (public.is_admin() or k.created_by is not distinct from u) then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  begin
    if p_id is null then
      insert into public.homework_tasks (club_id, skill, level, title, description, criteria, video_url, difficulty, points, created_by)
      values (c, p ->> 'skill', (p ->> 'level')::int, btrim(p ->> 'title'), btrim(coalesce(p ->> 'description', '')), btrim(coalesce(p ->> 'criteria', '')),
              nullif(btrim(coalesce(p ->> 'video_url', '')), ''), (p ->> 'difficulty')::int, (p ->> 'points')::int, u)
      returning id into nid;
    else
      update public.homework_tasks set skill = p ->> 'skill', level = (p ->> 'level')::int, title = btrim(p ->> 'title'),
             description = btrim(coalesce(p ->> 'description', '')), criteria = btrim(coalesce(p ->> 'criteria', '')),
             video_url = nullif(btrim(coalesce(p ->> 'video_url', '')), ''), difficulty = (p ->> 'difficulty')::int,
             points = (p ->> 'points')::int, updated_at = now()
       where id = p_id returning id into nid;
    end if;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception 'bad task' using errcode = '22023';
  end;
  return nid;
end $$;

create or replace function public.homework_task_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.homework_staff_club(); k public.homework_tasks;
begin
  if p_status is null or p_status not in ('published', 'archived') then raise exception 'bad status' using errcode = '22023'; end if;
  select * into k from public.homework_tasks where id = p_id and club_id = c for update;
  if not found or not (public.is_admin() or k.created_by is not distinct from public.current_user_id()) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.homework_tasks set status = p_status, updated_at = now() where id = p_id and status <> p_status;
  if p_status = 'archived' then
    update public.homework_assignments set cancelled_at = now() where task_id = p_id and cancelled_at is null;
  end if;
end $$;

-- ===== Назначение группе или игроку. Возвращает число новых назначений. =====
create or replace function public.homework_assign(p_task uuid, p_groups uuid[], p_player uuid, p_due date) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.homework_staff_club(); k public.homework_tasks; g uuid; n int := 0; fresh_groups uuid[] := '{}'; fresh_player uuid; r record;
begin
  -- блокировка задания: снятие с публикации и второе такое же назначение ждут
  select * into k from public.homework_tasks where id = p_task and club_id = c for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if k.status <> 'published' then raise exception 'task not published' using errcode = '22023'; end if;
  if p_due < public.tbilisi_day(now()) then raise exception 'due in the past' using errcode = '22023'; end if;
  if coalesce(cardinality(p_groups), 0) = 0 and p_player is null then raise exception 'nobody to assign' using errcode = '22023'; end if;
  for g in select distinct x from unnest(p_groups) x loop
    if not exists (select 1 from public.groups gr where gr.id = g and gr.club_id = c) or not (public.is_admin() or public.is_coach_of_group(g)) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    update public.homework_assignments set due_on = p_due where task_id = p_task and group_id = g and cancelled_at is null;
    if not found then
      insert into public.homework_assignments (task_id, group_id, due_on, created_by) values (p_task, g, p_due, public.current_user_id());
      n := n + 1; fresh_groups := fresh_groups || g;
    end if;
  end loop;
  if p_player is not null then
    if not public.homework_can_review(p_player) then raise exception 'forbidden' using errcode = '42501'; end if;
    update public.homework_assignments set due_on = p_due where task_id = p_task and player_id = p_player and cancelled_at is null;
    if not found then
      insert into public.homework_assignments (task_id, player_id, due_on, created_by) values (p_task, p_player, p_due, public.current_user_id());
      n := n + 1; fresh_player := p_player;
    end if;
  end if;
  if n > 0 and public.homework_enabled(c) then
    -- одно сообщение родителю, даже если детей в группах несколько
    for r in select pg.user_id, string_agg(pl.full_name, ', ' order by pl.full_name) as names, array_agg(pl.id order by pl.full_name) as pids
               from public.players pl join public.player_guardians pg on pg.player_id = pl.id
              where pl.club_id = c and pl.status = 'active' and (pl.group_id = any (fresh_groups) or pl.id = fresh_player)
                and public.parent_access_ok(pg.user_id, pg.player_id)
              group by pg.user_id
    loop
      perform public.enqueue_notification(r.user_id, 'homework_assigned', '📹 Домашнее задание: «' || k.title || '»' || E'\nИгрок: ' || r.names
        || coalesce(E'\nСрок: ' || to_char(p_due, 'DD.MM'), ''), r.pids);
    end loop;
  end if;
  return n;
end $$;

create or replace function public.homework_unassign(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.homework_staff_club(); a public.homework_assignments;
begin
  select x.* into a from public.homework_assignments x join public.homework_tasks k on k.id = x.task_id where x.id = p_id and k.club_id = c;
  if not found or not (public.is_admin() or public.is_coach_of_group(a.group_id) or public.is_coach_of_player(a.player_id)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.homework_assignments set cancelled_at = now() where id = p_id and cancelled_at is null;
end $$;

-- ===== Очередь проверки: сначала старые =====
create or replace function public.homework_queue(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.homework_staff_club();
  return (
    with q as materialized (
      select s.id, s.player_id, pl.full_name, g.name as group_name, k.title, k.skill, k.level, k.criteria, k.points, s.submitted_at,
             (select count(*) from public.homework_submissions o where o.player_id = s.player_id and o.task_id = s.task_id and o.status = 'retry') + 1 as attempt
        from public.homework_submissions s
        join public.players pl on pl.id = s.player_id left join public.groups g on g.id = pl.group_id
        join public.homework_tasks k on k.id = s.task_id
       where s.status = 'pending' and s.purge_after > now() and public.homework_can_review(s.player_id) and public.homework_consent_ok(s.player_id))
    select jsonb_build_object('total', (select count(*) from q),
      'items', coalesce((select jsonb_agg(to_jsonb(x) order by x.submitted_at, x.id)
                           from (select * from q order by submitted_at, id limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb)));
end $$;

-- ===== Решение тренера =====
create or replace function public.homework_review(p_id uuid, p_accept boolean, p_stars int, p_comment text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.homework_submissions; k public.homework_tasks; d date := public.tbilisi_day(now()); rv public.points_rule_versions;
        txt text := nullif(btrim(coalesce(p_comment, '')), ''); used int; pts int := 0; child text;
begin
  select * into s from public.homework_submissions where id = p_id for update;
  if not found or not public.homework_can_review(s.player_id) or not public.homework_consent_ok(s.player_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if s.status in ('accepted', 'retry') then raise exception 'already reviewed' using errcode = '22023'; end if;
  if s.status <> 'pending' or s.purge_after <= now() then raise exception 'not pending' using errcode = '22023'; end if;
  if p_accept is null or (p_accept and (p_stars is null or p_stars not between 1 and 3)) then raise exception 'stars required' using errcode = '22023'; end if;
  if not p_accept and txt is null then raise exception 'comment required' using errcode = '22023'; end if;
  if char_length(txt) > 500 then raise exception 'comment too long' using errcode = '22023'; end if;
  select * into k from public.homework_tasks where id = s.task_id;

  if p_accept and k.points > 0 then
    rv := public.points_rules_for(s.club_id, d);
    if rv.id is not null then
      perform pg_advisory_xact_lock(hashtext('points_homework:' || s.player_id::text));
      select coalesce(sum(l.points), 0) into used from public.points_ledger l
       where l.player_id = s.player_id and l.source_type = 'homework' and l.status = 'active' and l.month = date_trunc('month', d)::date;
      pts := least(k.points, greatest(10 - used, 0)); -- не больше 10 баллов за домашние задания в месяц
      if pts > 0 then
        perform public.points_ledger_apply(s.club_id, 'homework', s.id, jsonb_build_array(jsonb_build_object(
          'player_id', s.player_id, 'group_id', public.points_group_at(s.player_id, d), 'event_date', d, 'reason_code', 'homework', 'points', pts,
          'components', jsonb_build_object('title', k.title, 'task_id', k.id), 'rule_version_id', rv.id)), 'homework_accepted');
      end if;
    end if;
  end if;

  update public.homework_submissions
     set status = case when p_accept then 'accepted' else 'retry' end, stars = case when p_accept then p_stars end, comment = txt, points = pts,
         reviewed_by = public.current_user_id(), reviewed_at = now(), purge_after = now() + interval '30 days'
   where id = p_id;

  if public.homework_enabled(s.club_id) then
    select full_name into child from public.players where id = s.player_id;
    perform public.enqueue_to_guardians(s.player_id, 'homework_reviewed',
      case when p_accept then '✅ ' || child || ': задание «' || k.title || '» принято ' || repeat('⭐', p_stars) || case when pts > 0 then ' +' || pts || ' к баллам' else '' end
           else '🔁 ' || child || ': задание «' || k.title || '» нужно повторить' end || coalesce(E'\nТренер: ' || txt, ''));
  end if;
  return jsonb_build_object('points', pts);
end $$;

-- Отмена решения: пока файл на месте и семья не отправила новое видео
create or replace function public.homework_review_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.homework_submissions; pid uuid;
begin
  select player_id into pid from public.homework_submissions where id = p_id;
  if pid is null or not public.homework_can_review(pid) or not public.homework_consent_ok(pid) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('homework_player:' || pid::text)); -- тот же порядок, что в homework_submit_begin
  select * into s from public.homework_submissions where id = p_id for update;
  if s.status not in ('accepted', 'retry') then raise exception 'not reviewed' using errcode = '22023'; end if;
  -- отмена возвращает прежний срок непроверенного видео, 60 дней от отправки, и не продлевает его
  if s.file_deleted_at is not null or s.purge_after <= now() or s.submitted_at + interval '60 days' <= now()
     or exists (select 1 from public.homework_submissions n where n.player_id = s.player_id and n.task_id = s.task_id and n.id <> s.id
                 and n.created_at >= s.created_at and n.status in ('uploading', 'pending', 'accepted', 'retry')) then
    raise exception 'cannot cancel review' using errcode = '22023';
  end if;
  -- возврат в очередь занимает то же место, что новая отправка (В13); счёт идёт под блокировкой игрока, до изменения баллов
  if (select count(*) from public.homework_submissions n where n.player_id = pid and (n.status = 'pending' or (n.status = 'uploading' and n.purge_after > now()))) >= 3 then
    raise exception 'three videos already' using errcode = '22023';
  end if;
  perform public.points_ledger_apply(s.club_id, 'homework', s.id, '[]'::jsonb, 'homework_review_cancelled');
  update public.homework_submissions set status = 'pending', stars = null, comment = null, points = 0, reviewed_by = null, reviewed_at = null,
         purge_after = submitted_at + interval '60 days' where id = p_id;
end $$;

-- ===== Экран игрока: семья и проверяющие =====
create or replace function public.homework_player(p uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := public.current_user_id(); fam boolean := public.homework_is_family(p); parent boolean := public.is_guardian_of(p);
        pl public.players; res jsonb;
begin
  if u is null or not (fam or public.homework_can_review(p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into pl from public.players where id = p;
  res := jsonb_build_object('enabled', public.homework_enabled(pl.club_id), 'name', pl.full_name, 'active', pl.status = 'active',
    'consent', public.homework_consent_ok(p), 'can_consent', parent, 'can_submit', fam,
    'my_consent', (select c.granted from public.homework_video_consents c where c.player_id = p and c.parent_id = u));
  if fam and not public.homework_can_review(p) and not public.homework_enabled(pl.club_id) then
    -- заданий нет, но свои видео семья видит и может отозвать, пока они хранятся
    return res || jsonb_build_object('tasks', '[]'::jsonb, 'history', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'task_id', s.task_id, 'status', s.status, 'submitted_at', s.submitted_at, 'reviewed_at', s.reviewed_at,
               'stars', s.stars, 'comment', s.comment, 'points', s.points, 'has_video', true) order by s.created_at desc, s.id)
        from public.homework_submissions s
       where s.player_id = p and s.status in ('pending', 'accepted', 'retry') and s.file_deleted_at is null and s.purge_after > now()), '[]'::jsonb));
  end if;
  return res || jsonb_build_object(
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object('id', k.id, 'skill', k.skill, 'level', k.level, 'title', k.title, 'difficulty', k.difficulty, 'points', k.points,
               'assigned', d.assigned, 'due_on', d.due_on, 'open', v.visible, 'archived', k.status = 'archived')
             || case when v.visible then jsonb_build_object('description', k.description, 'criteria', k.criteria, 'video_url', k.video_url) else '{}'::jsonb end
             order by k.skill, k.level, k.title, k.id)
        from public.homework_tasks k
        cross join lateral public.homework_assignment_due(k.id, p) d
        cross join lateral (select exists (select 1 from public.homework_submissions s where s.task_id = k.id and s.player_id = p
                                            and s.status in ('pending', 'accepted', 'retry')) as sent) h
        cross join lateral (select h.sent or public.homework_is_open(k.id, p) as visible) v
       where k.club_id = pl.club_id and (k.status = 'published' or (k.status = 'archived' and h.sent))), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'task_id', s.task_id, 'status', s.status, 'submitted_at', s.submitted_at, 'reviewed_at', s.reviewed_at,
               'stars', s.stars, 'comment', s.comment, 'points', s.points,
               'has_video', s.file_deleted_at is null and s.purge_after > now()) order by s.created_at desc, s.id)
        from public.homework_submissions s where s.player_id = p and s.status in ('pending', 'accepted', 'retry')), '[]'::jsonb));
end $$;

-- Согласие родителя. Отзыв снимает видео с проверки и ставит все файлы игрока в очередь на удаление.
create or replace function public.homework_consent_set(p uuid, p_on boolean, p_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.current_user_id();
begin
  if u is null or p_on is null or not public.is_guardian_of(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- разрешить можно только действующий текст; отозвать можно с любой версии приложения
  if p_on and p_version is distinct from 'v1' then raise exception 'consent text changed' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('homework_player:' || p::text));
  -- за время ожидания связь или общее согласие могли отозвать: без повторной проверки разрешение пережило бы отзыв и ожило вместе с новой связью
  if not public.is_guardian_of(p) then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.homework_video_consents as c (player_id, parent_id, granted, text_version) values (p, u, p_on, 'v1')
  on conflict (player_id, parent_id) do update set granted = excluded.granted, text_version = case when p_on then excluded.text_version else c.text_version end, changed_at = now()
    where c.granted <> excluded.granted or (p_on and c.text_version <> excluded.text_version);
  insert into public.audit_log (actor_id, action, entity, entity_id) values (u, case when p_on then 'homework_consent_grant' else 'homework_consent_revoke' end, 'player', p);
  if not p_on then
    update public.homework_submissions
       set purge_after = least(purge_after, now()),
           status = case when status in ('uploading', 'pending') then 'withdrawn' else status end
     where player_id = p and file_deleted_at is null;
  end if;
end $$;

-- ===== Отправка видео =====
-- Ссылки, по которым файл ещё может появиться: выдана меньше 3 часов назад (сама ссылка живёт 2 часа, запас на идущую передачу), а файла по этому
-- пути нет. Файл по ссылке записывается один раз: пока по пути что-то лежит, вторая запись отклоняется. Состояние отправки не важно: отзыв или
-- повтор ссылку не отменяют. Её закрывает функция homework-video, когда удаляет файл: кладёт на его место заглушку в 1 байт.
create or replace function public.homework_open_links() returns table (id uuid, player_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if to_regclass('storage.objects') is null then -- проверочная база без хранилища: по нашим записям
    return query select s.id, s.player_id from public.homework_submissions s
      where s.link_at > now() - interval '3 hours' and s.status not in ('pending', 'accepted', 'retry') and s.file_deleted_at is null;
    return;
  end if;
  return query execute $q$ select s.id, s.player_id from public.homework_submissions s where s.link_at > now() - interval '3 hours'
    and not exists (select 1 from storage.objects o where o.bucket_id = 'homework' and o.name = s.storage_path) $q$;
end $$;

-- Сколько байт еще можно занять видео (В12). Два предела, действует меньший: 700 000 000 байт на видео домашних заданий и 1 000 000 000 байт на все файлы проекта
-- (бесплатный тариф Supabase), чтобы видео не вытеснили фото и документы клуба. Чтобы изменить пределы, поменяйте два числа ниже.
-- Считается настоящий размер файлов, а под каждую открытую ссылку полные 50 МБ: ссылка не ограничивает размер заявленным, его ограничивает только хранилище.
create or replace function public.homework_storage_free() returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare max_video constant bigint := 700000000; max_all constant bigint := 1000000000; max_file constant bigint := 52428800; video bigint; everything bigint;
begin
  if to_regclass('storage.objects') is null then
    select coalesce(sum(s.size_bytes), 0) into video from public.homework_submissions s
     where s.file_deleted_at is null and not exists (select 1 from public.homework_open_links() l where l.id = s.id);
    everything := video;
  else
    -- размер видео ещё не записан: считаем наибольший
    execute $q$ select coalesce(sum(x.bytes) filter (where x.bucket_id = 'homework'), 0), coalesce(sum(x.bytes), 0)
                  from (select o.bucket_id, coalesce((o.metadata ->> 'size')::bigint, case when o.bucket_id = 'homework' then $1 end) as bytes from storage.objects o) x $q$
      into video, everything using max_file;
  end if;
  return least(max_video - video, max_all - everything) - max_file * (select count(*) from public.homework_open_links());
end $$;

create or replace function public.homework_submit_begin(p_player uuid, p_task uuid, p_size bigint, p_mime text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.current_user_id(); pl public.players; nid uuid := gen_random_uuid(); old_id uuid; path text; ext text;
begin
  if u is null or not public.homework_is_family(p_player) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('homework_player:' || p_player::text));
  select * into pl from public.players where id = p_player;
  if not public.homework_enabled(pl.club_id) or pl.status <> 'active' then raise exception 'homework is off' using errcode = '22023'; end if;
  if not public.homework_consent_ok(p_player) then raise exception 'consent required' using errcode = '22023'; end if;
  ext := case p_mime when 'video/mp4' then 'mp4' when 'video/quicktime' then 'mov' when 'video/webm' then 'webm' when 'video/3gpp' then '3gp' end;
  if ext is null then raise exception 'bad video' using errcode = '22023'; end if;
  if p_size is null or p_size < 1 or p_size > 52428800 then raise exception 'video too large' using errcode = '22023'; end if;
  if exists (select 1 from public.homework_submissions s where s.player_id = p_player and s.task_id = p_task and s.status = 'accepted') then
    raise exception 'already accepted' using errcode = '22023';
  end if;
  if not exists (select 1 from public.homework_tasks k where k.id = p_task and k.club_id = pl.club_id) or not public.homework_is_open(p_task, p_player) then
    raise exception 'task is locked' using errcode = '22023';
  end if;
  if exists (select 1 from public.homework_submissions s where s.player_id = p_player and s.task_id = p_task and s.status = 'pending') then
    raise exception 'already pending' using errcode = '22023';
  end if;
  -- место проверяется по одному: иначе две семьи одновременно заняли бы последнее
  perform pg_advisory_xact_lock(hashtext('homework_storage'));
  -- Повтор оборванной загрузки получает новую ссылку на тот же путь: файл по нему всё равно один, поэтому повторы не занимают место ещё раз.
  -- Новое место не нужно, но и продлевать ссылку, когда хранилище уже переполнено другими файлами, нельзя.
  select s.id, s.storage_path into old_id, path from public.homework_submissions s join public.homework_open_links() l on l.id = s.id
   where s.player_id = p_player and s.task_id = p_task and s.status = 'uploading' and s.purge_after > now() and s.mime = p_mime;
  if old_id is not null then
    if public.homework_storage_free() < 0 then raise exception 'storage full' using errcode = '22023'; end if;
    update public.homework_submissions set size_bytes = p_size, submitted_by = u, link_at = now(), purge_after = now() + interval '3 hours' where id = old_id;
    return jsonb_build_object('id', old_id, 'path', path);
  end if;
  -- файл уже дошёл или формат другой: прежняя загрузка уступает новой и уходит на удаление
  update public.homework_submissions set status = 'failed', purge_after = now() where player_id = p_player and task_id = p_task and status = 'uploading';
  -- в пределе трёх видео считаются и открытые ссылки снятых отправок: иначе одна семья заняла бы место всего клуба
  if (select count(*) from public.homework_submissions s where s.player_id = p_player and (s.status = 'pending' or (s.status = 'uploading' and s.purge_after > now())
        or s.id in (select l.id from public.homework_open_links() l where l.player_id = p_player))) >= 3
     or (select count(*) from public.homework_submissions s where s.player_id = p_player and s.created_at > now() - interval '1 day') >= 10 then
    raise exception 'too many videos' using errcode = '22023';
  end if;
  -- видео раньше срока не удаляем, новые отправки ждут
  if public.homework_storage_free() < 52428800 then raise exception 'storage full' using errcode = '22023'; end if;
  path := p_player::text || '/' || nid::text || '.' || ext;
  insert into public.homework_submissions (id, club_id, task_id, player_id, storage_path, mime, size_bytes, submitted_by, purge_after)
  values (nid, pl.club_id, p_task, p_player, path, p_mime, p_size, u, now() + interval '3 hours');
  return jsonb_build_object('id', nid, 'path', path);
end $$;

-- Путь незавершённой загрузки: только тому члену семьи, который её начал
create or replace function public.homework_upload_path(p_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare s public.homework_submissions;
begin
  select * into s from public.homework_submissions where id = p_id;
  if not found or not public.homework_is_family(s.player_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- завершает только тот, кто начал: после смены аккаунта на том же телефоне отправка не продолжается
  if s.submitted_by is distinct from public.current_user_id() then raise exception 'forbidden' using errcode = '42501'; end if;
  if s.status <> 'uploading' then raise exception 'not uploading' using errcode = '22023'; end if;
  return s.storage_path;
end $$;

-- Итог загрузки: вызывает только сервер после проверки файла
create or replace function public.homework_submit_finish(p_id uuid, p_ok boolean, p_size bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare s public.homework_submissions; k public.homework_tasks; coach uuid; child text; pid uuid;
begin
  select player_id into pid from public.homework_submissions where id = p_id;
  if pid is null then raise exception 'not uploading' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('homework_player:' || pid::text));
  select * into s from public.homework_submissions where id = p_id for update;
  if s.status = 'pending' then return 'pending'; end if; -- повтор после потерянного ответа
  if s.status <> 'uploading' then raise exception 'not uploading' using errcode = '22023'; end if;
  -- за время загрузки могли отозвать согласие или доступ отправителя, выключить раздел, снять игрока с учёта: права проверяются заново под блокировкой
  if not public.homework_consent_ok(pid) or not public.homework_enabled(s.club_id)
     or not exists (select 1 from public.players pl where pl.id = pid and pl.status = 'active')
     or not (exists (select 1 from public.player_guardians g where g.player_id = pid and g.user_id = s.submitted_by and public.parent_access_ok(g.user_id, g.player_id))
             or exists (select 1 from public.child_links l where l.player_id = pid and l.user_id = s.submitted_by)) then
    update public.homework_submissions set status = 'withdrawn', purge_after = now() where id = p_id;
    return 'withdrawn';
  end if;
  -- размер обязан совпасть с заявленным: оборванный файл тренеру не показываем
  -- просроченная загрузка уже не занимает место в пределе трёх видео, поэтому и завершить её нельзя
  if p_ok is not true or p_size is distinct from s.size_bytes or s.purge_after <= now() then
    update public.homework_submissions set status = 'failed', purge_after = now() where id = p_id;
    return 'failed';
  end if;
  update public.homework_submissions set status = 'pending', size_bytes = p_size, submitted_at = now(), purge_after = now() + interval '60 days' where id = p_id;
  select * into k from public.homework_tasks where id = s.task_id;
  select full_name into child from public.players where id = s.player_id;
  for coach in select cg.user_id from public.coach_groups cg join public.players pl on pl.group_id = cg.group_id where pl.id = s.player_id loop
    if not exists (select 1 from public.notifications n where n.user_id = coach and n.kind = 'homework_submitted' and n.created_at > now() - interval '6 hours') then
      perform public.enqueue_notification(coach, 'homework_submitted', '📹 Видео на проверку: ' || child || ', «' || k.title || '». Откройте «Домашние задания».', array[s.player_id]);
    end if;
  end loop;
  return 'pending';
end $$;

-- Семья забирает своё видео, пока его не проверили
create or replace function public.homework_withdraw(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.homework_submissions;
begin
  select * into s from public.homework_submissions where id = p_id for update;
  if not found or not public.homework_is_family(s.player_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if s.status = 'withdrawn' then return; end if;
  if s.status not in ('uploading', 'pending') then raise exception 'already reviewed' using errcode = '22023'; end if;
  update public.homework_submissions set status = 'withdrawn', purge_after = now() where id = p_id;
end $$;

-- Путь к видео для ссылки на просмотр. Отказ одинаков для чужого, удалённого и несуществующего видео.
create or replace function public.homework_video_path(p_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare s public.homework_submissions;
begin
  select * into s from public.homework_submissions where id = p_id;
  if found and s.status in ('pending', 'accepted', 'retry') and s.file_deleted_at is null and s.purge_after > now()
     and (public.homework_is_family(s.player_id) or (public.homework_can_review(s.player_id) and public.homework_consent_ok(s.player_id))) then
    return s.storage_path;
  end if;
  raise exception 'forbidden' using errcode = '42501';
end $$;

-- ===== Удаление файлов по сроку: только сервер =====
-- Доступ родителя отозван на самом деле. Новый режим согласий или новая версия документа доступ только приостанавливают:
-- пока родитель не принял её, видео закрыто, но не удаляется раньше обычного срока.
create or replace function public.homework_access_withdrawn(p_parent uuid, p_player uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not public.parent_access_ok(p_parent, p_player) and (
       not exists (select 1 from public.player_guardians g where g.user_id = p_parent and g.player_id = p_player)
    or exists (select 1 from public.parental_consents pc where pc.parent_user_id = p_parent and pc.player_id = p_player
                 and pc.consent_type = 'data_processing' and pc.status = 'revoked')
    -- по прежним правилам доступ пропадает только из-за отзыва; по новым причиной может быть непринятая версия
    or not public.consent_new_model_for(p_parent, p_player))
$$;
-- Ссылка на загрузку живёт 2 часа: на место файла, удалённого раньше, кладётся заглушка. Через 3 часа после выдачи ссылки удаляем и её.
create or replace function public.homework_file_due(p_link timestamptz, p_deleted timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_deleted is null or (p_deleted < p_link + interval '3 hours' and now() >= p_link + interval '3 hours')
$$;
-- Общее согласие родителя отозвано или связь удалена: разрешение на видео больше не действует и не вернётся вместе с доступом.
-- Отказ сохраняем. Если разрешений не осталось, видео игрока удаляем так же, как при отзыве. Без аргумента: по всем игрокам.
create or replace function public.homework_drop_lost_consents(p uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.homework_video_consents c where c.granted and (p is null or c.player_id = p) and public.homework_access_withdrawn(c.parent_id, c.player_id);
  update public.homework_submissions s
     set purge_after = least(s.purge_after, now()),
         status = case when s.status in ('uploading', 'pending') then 'withdrawn' else s.status end
   where (p is null or s.player_id = p) and s.file_deleted_at is null and (s.purge_after > now() or s.status in ('pending', 'uploading'))
     and not exists (select 1 from public.homework_video_consents c where c.player_id = s.player_id and c.granted);
end $$;
-- Отзыв действует сразу, а не со следующей уборки: иначе быстрое повторное принятие общего согласия оживило бы прежнее разрешение на видео
create or replace function public.homework_access_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pid uuid := case when tg_op = 'DELETE' then old.player_id else new.player_id end;
begin
  -- завершение отправки и новое разрешение ждут отзыва или видят его итог; блокировка нужна и тогда, когда разрешения ещё нет:
  -- его могут записывать в эту же минуту
  perform pg_advisory_xact_lock(hashtext('homework_player:' || pid::text));
  if exists (select 1 from public.homework_video_consents c where c.player_id = pid) then
    perform public.homework_drop_lost_consents(pid);
  end if;
  return null;
end $$;
drop trigger if exists homework_access_changed on public.player_guardians;
create trigger homework_access_changed after update or delete on public.player_guardians
  for each row execute function public.homework_access_changed();
drop trigger if exists homework_access_changed on public.parental_consents;
create trigger homework_access_changed after insert or update on public.parental_consents
  for each row when (new.status = 'revoked' and new.consent_type = 'data_processing') execute function public.homework_access_changed();
create or replace function public.homework_purge_list(p_limit int default 100) returns table (id uuid, path text, link_open boolean)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.homework_drop_lost_consents(); -- страховка к триггерам: меняется и режим согласий клуба
  update public.homework_submissions s set status = case s.status when 'pending' then 'expired' else 'failed' end
   where s.status in ('pending', 'uploading') and s.purge_after <= now();
  return query select s.id, s.storage_path, s.link_at > now() - interval '3 hours' from public.homework_submissions s
    where s.purge_after <= now() and public.homework_file_due(s.link_at, s.file_deleted_at) order by s.purge_after, s.id limit least(greatest(coalesce(p_limit, 100), 1), 500);
end $$;

create or replace function public.homework_purge_done(p_ids uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.homework_submissions set file_deleted_at = now()
   where id = any (p_ids) and public.homework_file_due(link_at, file_deleted_at) and purge_after <= now() and status not in ('uploading', 'pending');
  get diagnostics n = row_count;
  return n;
end $$;

-- ===== Права: сначала закрыть всё, затем открыть нужное =====
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'homework\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function public.homework_state(), public.homework_set_enabled(boolean), public.homework_library(), public.homework_task_save(uuid, jsonb),
  public.homework_task_status(uuid, text), public.homework_assign(uuid, uuid[], uuid, date), public.homework_unassign(uuid), public.homework_queue(int),
  public.homework_review(uuid, boolean, int, text), public.homework_review_cancel(uuid), public.homework_player(uuid), public.homework_consent_set(uuid, boolean, text),
  public.homework_submit_begin(uuid, uuid, bigint, text), public.homework_upload_path(uuid), public.homework_withdraw(uuid), public.homework_video_path(uuid)
  to authenticated;
grant execute on function public.homework_submit_finish(uuid, boolean, bigint), public.homework_purge_list(int), public.homework_purge_done(uuid[]) to service_role;

commit;
