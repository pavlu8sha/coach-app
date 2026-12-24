-- 0441 (#1339): администратор напоминает одному родителю привязать ребенка. Условия: docs/LINK_REMINDER_ACCEPTANCE.md.
--  * link_reminders: кто, кому и когда напомнил. Доступ только через функции.
--  * link_reminder_list: родители своего клуба без привязки, причина отказа и последнее напоминание. Только чтение.
--  * link_reminder_send: повторяет все проверки и ставит одно сообщение в очередь бота (notifications, kind = 'link_reminder').
-- Привязки, согласия и заявки не меняются. Существующие функции не пересоздаются. Массовой рассылки нет.
-- Применять целиком, сначала db/ops/preflight.sql. Откат: db/ops/rollback-0441-link-reminder.sql.
begin;

create table if not exists public.link_reminders (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  request_id uuid not null unique,
  notification_id uuid references public.notifications(id) on delete set null,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists link_reminders_user on public.link_reminders (user_id, created_at desc);
alter table public.link_reminders enable row level security;
revoke all on public.link_reminders from public, anon, authenticated;
grant select, insert, update, delete on public.link_reminders to service_role;

-- Один текст для предпросмотра и отправки. Имени ребенка и ссылок в нем нет.
create or replace function public.link_reminder_text() returns text
language sql immutable security definer set search_path = '' as $$
  select 'Чтобы видеть расписание и записывать ребенка на тренировки, привяжите его профиль в KicksApp. Откройте приложение, найдите ребенка и отправьте заявку. Администратор клуба ее подтвердит.'::text
$$;
revoke execute on function public.link_reminder_text() from public, anon, authenticated, service_role;

-- Почему напомнить нельзя; null: можно. Одно определение для списка и для отправки.
create or replace function public.link_reminder_block(p_user uuid, c uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when u.id is null or c is null or u.club_id is distinct from c or u.is_admin or u.chosen_role is distinct from 'parent'
      or exists (select 1 from public.coach_groups cg where cg.user_id = p_user) then 'not_parent'
    when exists (select 1 from public.player_guardians g where g.user_id = p_user and public.parent_access_ok(g.user_id, g.player_id)) then 'linked'
    when exists (select 1 from public.player_guardians g where g.user_id = p_user) then 'no_consent'
    when exists (select 1 from public.link_requests r where r.user_id = p_user and r.status = 'pending') then 'pending'
    when not u.notifications_enabled then 'notifications_off'
    when (select n.state = 'failed' and n.created_at > now() - interval '7 days'
                 and (n.last_error like '403%' or n.last_error ~* '^400.*(chat not found|user is deactivated)')
            from public.notifications n where n.user_id = p_user and n.state in ('sent', 'failed')
           order by n.created_at desc, n.id limit 1) then 'bot_closed'
    when exists (select 1 from public.link_reminders l left join public.notifications n on n.id = l.notification_id
                  where l.user_id = p_user and l.created_at > now() - interval '24 hours' and coalesce(n.state, 'sent') in ('sent', 'pending')) then 'recent'
    end
  from (select 1) one left join public.users u on u.id = p_user
$$;
revoke execute on function public.link_reminder_block(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.link_reminder_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid;
begin
  if public.is_admin() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object('text', public.link_reminder_text(), 'parents', coalesce((
    select jsonb_agg(jsonb_build_object('user_id', x.id, 'block', x.block, 'last_at', l.created_at,
             -- отправленные строки очереди удаляются через 30 дней (0026): напоминание без строки считается отправленным
             'last_state', case when l.id is not null then coalesce(n.state, 'sent') end) order by x.id)
      from (select u.id, public.link_reminder_block(u.id, c) as block from public.users u where u.club_id = c and u.chosen_role = 'parent' and not u.is_admin) x
      left join lateral (select r.id, r.created_at, r.notification_id from public.link_reminders r where r.user_id = x.id order by r.created_at desc, r.id limit 1) l on true
      left join public.notifications n on n.id = l.notification_id
     where x.block is distinct from 'linked' and x.block is distinct from 'not_parent'), '[]'::jsonb));
end $$;

-- {sent, block}: sent = true, если сообщение стоит в очереди по этому запросу (в том числе при повторе запроса).
create or replace function public.link_reminder_send(p_user uuid, p_request uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c uuid; me uuid := public.current_user_id(); b text; nid uuid; old public.link_reminders;
begin
  if public.is_admin() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_user is null or p_request is null then raise exception 'bad value' using errcode = '22023'; end if;
  -- Все напоминания одному человеку идут по очереди: двойное нажатие видит первое сообщение.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('link_reminder:' || p_user::text, 0));
  select * into old from public.link_reminders l where l.request_id = p_request;
  if found then
    if old.club_id = c and old.user_id = p_user then return jsonb_build_object('sent', true, 'block', null); end if;
    raise exception 'request id reused' using errcode = '22023';
  end if;
  b := public.link_reminder_block(p_user, c);
  -- Чужой клуб, сотрудник, ребенок и несуществующий человек неотличимы: данные о них не раскрываются.
  if b = 'not_parent' then raise exception 'forbidden' using errcode = '42501'; end if;
  if b is not null then return jsonb_build_object('sent', false, 'block', b); end if;
  insert into public.notifications (user_id, kind, text) values (p_user, 'link_reminder', public.link_reminder_text()) returning id into nid;
  insert into public.link_reminders (club_id, user_id, request_id, notification_id, created_by) values (c, p_user, p_request, nid, me);
  return jsonb_build_object('sent', true, 'block', null);
end $$;

revoke execute on function public.link_reminder_list(), public.link_reminder_send(uuid, uuid) from public, anon, service_role;
grant execute on function public.link_reminder_list(), public.link_reminder_send(uuid, uuid) to authenticated;
commit;
