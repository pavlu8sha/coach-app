-- 0288 (#988): напоминания должникам за месяц абонемента. Администратор своего клуба в «Должники» видит, кому уйдет
-- напоминание, и отправляет его через бота. Условия приемки: docs/DEBT_REMINDERS_ACCEPTANCE.md.
-- Кому: родителям должников месяца (тот же расчет, что debtors(m)), у которых есть доступ к ребенку (parent_access_ok).
--  * Один родитель получает одно сообщение за рассылку; дети с долгом перечислены в {имя} через запятую.
--  * Родитель отключил уведомления, или родителя в приложении нет: строка «вручную», сообщение в очередь не ставится.
--  * Родитель уже получил напоминание за этот месяц меньше суток назад: строка «недавно», повторно не ставится.
-- Долги пересчитываются в момент отправки: кто успел оплатить, не получает сообщение.
-- Повторный вызов с тем же request_id ничего не отправляет и возвращает итог первой отправки.
-- Согласие родителя проверяется еще раз при выдаче из очереди (player_ids, 0176). Данные о долгах и оплатах не меняются.
-- Откат: db/ops/rollback-0288-debt-reminders.sql.
begin;

create table debt_reminders (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references clubs(id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  request_id uuid not null unique,
  template text not null check (length(btrim(template)) between 1 and 1000),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index debt_reminders_club_month on debt_reminders (club_id, month, created_at desc);

create table debt_reminder_recipients (
  id uuid primary key default gen_random_uuid(),
  reminder_id uuid not null references debt_reminders(id) on delete cascade,
  user_id uuid references users(id) on delete set null, -- null: у ребенка нет родителя в приложении
  player_ids uuid[] not null,
  text text not null,
  channel text not null check (channel in ('bot', 'manual', 'recent')),
  reason text check (reason in ('no_parent', 'notifications_off')),
  notification_id uuid references notifications(id) on delete set null
);
create index debt_reminder_recipients_reminder on debt_reminder_recipients (reminder_id);
create index debt_reminder_recipients_user on debt_reminder_recipients (user_id) where channel = 'bot';

alter table debt_reminders enable row level security;          -- политик нет: только функции ниже
alter table debt_reminder_recipients enable row level security;
revoke all on debt_reminders, debt_reminder_recipients from public, anon, authenticated;

-- Кому уйдет напоминание за месяц m (без записи). Только администратор своего клуба.
create or replace function debt_reminder_plan(c uuid, mm date)
returns table (user_id uuid, parent_name text, player_ids uuid[], names text, debt numeric, channel text, reason text, last_sent_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with d as (
    select db.player_id pid, db.full_name, db.debt
      from debtors(mm) db join players p on p.id = db.player_id
     where p.club_id = c and db.debt > 0
       -- как на экране «Должники»: в текущем и будущих месяцах ушедший в индивидуальные абонементом не должен
       and (mm < date_trunc('month', tbilisi_day(now()))::date
            or not exists (select 1 from groups g where g.id = p.group_id and lower(btrim(g.name)) like 'индивидуальн%'))
  ), par as (
    select pg.user_id uid, d.pid, d.full_name, d.debt
      from d join player_guardians pg on pg.player_id = d.pid
     where parent_access_ok(pg.user_id, d.pid)
  ), fam as (
    select par.uid, array_agg(par.pid order by par.full_name) pids, string_agg(par.full_name, ', ' order by par.full_name) nm, sum(par.debt) debt
      from par group by par.uid
  ), last_bot as (
    select r.user_id uid, max(dr.created_at) last_at
      from debt_reminder_recipients r join debt_reminders dr on dr.id = r.reminder_id
     where dr.club_id = c and dr.month = mm and r.channel = 'bot'
     group by r.user_id
  )
  select f.uid, coalesce(u.display_name, ''), f.pids, f.nm, f.debt,
         case when not u.notifications_enabled then 'manual'
              when lb.last_at > now() - interval '1 day' then 'recent' else 'bot' end,
         case when not u.notifications_enabled then 'notifications_off' end,
         lb.last_at
    from fam f join users u on u.id = f.uid
    left join last_bot lb on lb.uid = f.uid
  union all
  select null::uuid, '', array[d.pid], d.full_name, d.debt, 'manual', 'no_parent', null::timestamptz
    from d where not exists (select 1 from par where par.pid = d.pid)
$$;
revoke execute on function debt_reminder_plan(uuid, date) from public, anon, authenticated;

create or replace function debt_reminder_preview(m date)
returns table (user_id uuid, parent_name text, player_ids uuid[], names text, debt numeric, channel text, reason text, last_sent_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select * from debt_reminder_plan(c, date_trunc('month', m)::date) p order by p.channel, p.names;
end $$;

-- Отправить. only_players: дети, выбранные на экране (null: все должники месяца). month_label подставляется в {месяц}.
create or replace function debt_reminder_send(m date, tpl text, month_label text, only_players uuid[], req uuid)
returns table (reminder_id uuid, bot int, manual int, recent int)
language plpgsql security definer set search_path = public, pg_temp as $$
declare c uuid; mm date := date_trunc('month', m)::date; rid uuid; lbl text; r record; nid uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if req is null then raise exception 'request_id required'; end if;
  if tpl is null or length(btrim(tpl)) = 0 or length(tpl) > 1000 then raise exception 'bad template'; end if;
  lbl := left(coalesce(nullif(btrim(month_label), ''), to_char(mm, 'MM.YYYY')), 40);

  insert into debt_reminders (club_id, month, request_id, template, created_by)
  values (c, mm, req, tpl, current_user_id())
  on conflict (request_id) do nothing
  returning id into rid;

  if rid is null then -- повтор того же запроса: ничего не отправляем
    select dr.id into rid from debt_reminders dr where dr.request_id = req and dr.club_id = c;
    if rid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  else
    perform pg_advisory_xact_lock(hashtextextended('debt_reminder:' || c::text || ':' || mm::text, 0));
    for r in select * from debt_reminder_plan(c, mm) p
              where only_players is null or p.player_ids && only_players loop
      r.player_ids := case when only_players is null then r.player_ids
                           else array(select x from unnest(r.player_ids) x where x = any(only_players)) end;
      r.names := (select string_agg(pl.full_name, ', ' order by pl.full_name) from players pl where pl.id = any(r.player_ids));
      nid := null;
      if r.channel = 'bot' then
        insert into notifications (user_id, kind, text, player_ids)
        values (r.user_id, 'debt_reminder', replace(replace(tpl, '{месяц}', lbl), '{имя}', r.names), r.player_ids)
        returning id into nid;
      end if;
      insert into debt_reminder_recipients (reminder_id, user_id, player_ids, text, channel, reason, notification_id)
      values (rid, r.user_id, r.player_ids, replace(replace(tpl, '{месяц}', lbl), '{имя}', r.names), r.channel, r.reason, nid);
    end loop;
  end if;

  return query
    select rid, count(*) filter (where x.channel = 'bot')::int, count(*) filter (where x.channel = 'manual')::int,
           count(*) filter (where x.channel = 'recent')::int
      from debt_reminder_recipients x where x.reminder_id = rid;
end $$;

-- Журнал рассылок за месяц с итогами доставки. Отправленные строки очереди удаляются через 30 дней (0026):
-- строка «бот» без записи в очереди считается доставленной.
create or replace function debt_reminder_log(m date)
returns table (reminder_id uuid, created_at timestamptz, created_by text, template text,
               bot int, delivered int, failed int, manual int, recent int)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select dr.id, dr.created_at, coalesce(u.display_name, ''), dr.template,
           count(r.id) filter (where r.channel = 'bot')::int,
           count(r.id) filter (where r.channel = 'bot' and coalesce(n.state, 'sent') = 'sent')::int,
           count(r.id) filter (where r.channel = 'bot' and n.state in ('failed', 'skipped'))::int,
           count(r.id) filter (where r.channel = 'manual')::int,
           count(r.id) filter (where r.channel = 'recent')::int
      from debt_reminders dr
      left join users u on u.id = dr.created_by
      left join debt_reminder_recipients r on r.reminder_id = dr.id
      left join notifications n on n.id = r.notification_id
     where dr.club_id = c and dr.month = date_trunc('month', m)::date
     group by dr.id, u.display_name
     order by dr.created_at desc;
end $$;

-- Получатели одной рассылки. state: pending, sent, failed, skipped (нет согласия при выдаче) или null (не через бота).
create or replace function debt_reminder_recipients_list(rid uuid)
returns table (user_id uuid, parent_name text, names text, text text, channel text, reason text, state text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  c := club_event_current_club();
  if c is null or not exists (select 1 from debt_reminders dr where dr.id = rid and dr.club_id = c) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select r.user_id, coalesce(u.display_name, ''),
           (select string_agg(pl.full_name, ', ' order by pl.full_name) from players pl where pl.id = any(r.player_ids)),
           r.text, r.channel, r.reason,
           case when r.channel = 'bot' then coalesce(n.state, 'sent') end
      from debt_reminder_recipients r
      left join users u on u.id = r.user_id
      left join notifications n on n.id = r.notification_id
     where r.reminder_id = rid
     order by r.channel, 3;
end $$;

revoke execute on function debt_reminder_preview(date), debt_reminder_send(date, text, text, uuid[], uuid),
  debt_reminder_log(date), debt_reminder_recipients_list(uuid) from public, anon;
grant execute on function debt_reminder_preview(date), debt_reminder_send(date, text, text, uuid[], uuid),
  debt_reminder_log(date), debt_reminder_recipients_list(uuid) to authenticated;

commit;
