-- 0455: напоминания через бота по всем видам долгов («Должники → Все долги»): индивидуальные, доп. тренировки, экипировка,
-- сборы, взносы и остальное. Условия Н1–Н15: docs/acceptance/debt-notices-2026-12-25.md.
-- Журнал общий с напоминаниями об абонементе (0288): у рассылки по всем долгам month пустой, а kinds заполнен,
-- поэтому функции 0288 (они ищут по месяцу) такие рассылки не видят и не меняются.
-- Сама ничего не отправляет: только по кнопке администратора. Долги и оплаты не меняются.
-- Требует 0286, 0288, 0291 и 0423. Откат: db/ops/rollback-0455-debt-notices.sql.
begin;
set local lock_timeout = '4s';

do $guard$
begin
  if to_regprocedure('public.club_dues()') is null or to_regclass('public.debt_reminders') is null
     or to_regprocedure('public.club_currency_sign(uuid)') is null then
    raise exception '0455: сначала примените 0286, 0288 и 0423' using errcode = '55000';
  end if;
end $guard$;

alter table public.debt_reminders alter column month drop not null;
alter table public.debt_reminders add column if not exists kinds text[]; -- {} = все направления
alter table public.debt_reminders drop constraint if exists debt_reminders_scope_check;
alter table public.debt_reminders add constraint debt_reminders_scope_check check ((month is null) = (kinds is not null));
-- какие долги названы в сообщении: «игрок|вид|ссылка»; по ним считается «не чаще раза в сутки»
alter table public.debt_reminder_recipients add column if not exists debt_keys text[];

create or replace function public.debt_notice_money(n numeric, cur text) returns text
language sql immutable set search_path = '' as $$
  select case when n = trunc(n) then trunc(n)::text else to_char(n, 'FM999999990.00') end || ' ' || cur
$$;

-- Одна строка списка долгов в сообщении.
create or replace function public.debt_notice_line(k text, detail text, extra text, d date, due numeric, paid numeric, debt numeric, cur text)
returns text language sql immutable set search_path = '' as $$
  select '• ' || case k
      when 'sub' then 'Абонемент за ' || coalesce((array['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'])[extract(month from d)::int] || ' ' || extract(year from d)::int, 'месяц')
      when 'eq' then 'Экипировка' || coalesce(': ' || nullif(left(btrim(detail), 60), ''), '') || coalesce(', заказ ' || x.day, '')
      when 'ind' then case when detail = 'gk' then 'Вратарская тренировка' else 'Индивидуальная тренировка' end || coalesce(' ' || x.day, '')
      when 'extra' then 'Дополнительная тренировка' || coalesce(' ' || x.day, '')
      when 'visit' then 'Дополнительное посещение' || coalesce(' ' || x.day, '') || coalesce(', ' || nullif(left(btrim(detail), 60), ''), '')
      when 'own_visit' then 'Оплата за визит' || coalesce(' ' || x.day, '') || coalesce(', ' || nullif(left(btrim(detail), 60), ''), '')
      when 'camp' then 'Сбор' || coalesce(': ' || nullif(left(btrim(detail), 60), ''), '')
      when 'match' then 'Взнос за матч' || coalesce(' ' || x.day, '') || coalesce(', ' || nullif(left(btrim(detail), 60), ''), '')
      when 'event' then 'Взнос за турнир' || coalesce(': ' || nullif(left(btrim(detail), 60), ''), '')
      when 'club_event' then 'Мероприятие' || coalesce(': ' || nullif(left(btrim(detail), 60), ''), '') || coalesce(', ' || x.day, '')
      else coalesce(nullif(left(btrim(detail), 60), ''), 'Оплата') end
    || ': ' || public.debt_notice_money(debt, cur)
    || case when paid > 0 then ' (внесено ' || public.debt_notice_money(paid, cur) || ' из ' || public.debt_notice_money(due, cur) || ')' else '' end
    from (select to_char(d, 'DD.MM') as day) x
$$;

-- Кому и что уйдет (без записи). p_refs: выбранные турниры, сборы, матчи или занятия (ref_id из club_dues), null = все. Один проход: долги клуба считаются один раз. Только внутренний вызов.
create or replace function public.debt_notice_plan(c uuid, p_kinds text[], p_players uuid[], p_refs text[], tpl text)
returns table (user_id uuid, parent_name text, player_ids uuid[], names text, debt numeric, items int, channel text, reason text,
               last_sent_at timestamptz, message text, debt_keys text[])
language plpgsql stable security definer set search_path = '' as $$
declare cur text := public.club_currency_sign(c);
begin
  return query
  with d as materialized (
    select x.player_id pid, x.full_name, x.debt, x.kind, x.on_date, x.ref_id, x.player_id || '|' || x.kind || '|' || x.ref_id as k,
           public.debt_notice_line(x.kind, x.detail, x.extra, x.on_date, x.due, x.paid, x.debt, cur) as line
      from public.club_dues() x
     where (p_kinds is null or cardinality(p_kinds) = 0 or x.kind = any (p_kinds)) and (p_players is null or x.player_id = any (p_players))
       and (p_refs is null or x.ref_id = any (p_refs))
  ), acc as materialized (
    select pg.user_id uid, pg.player_id pid, u.display_name, u.notifications_enabled
      from public.player_guardians pg join public.users u on u.id = pg.user_id
     where pg.player_id in (select d.pid from d) and public.parent_access_ok(pg.user_id, pg.player_id)
  ), said as materialized (
    -- о чем боту уже поручали написать за последние сутки: рассылки отсюда и напоминания об абонементе (0288)
    select r.user_id uid, y.k, max(dr.created_at) at
      from public.debt_reminders dr join public.debt_reminder_recipients r on r.reminder_id = dr.id
      cross join lateral (
        select unnest(r.debt_keys) as k
        union all
        select p || '|sub|' || dr.month from unnest(r.player_ids) p where dr.month is not null
      ) y
     where dr.club_id = c and dr.created_at > now() - interval '1 day' and r.channel = 'bot' and r.user_id is not null
     group by 1, 2
  ), par as (
    select a.uid, a.display_name, a.notifications_enabled on_, d.*, s.at,
           bool_and(s.at is not null) over (partition by a.uid) as all_said
      from acc a join d on d.pid = a.pid left join said s on s.uid = a.uid and s.k = d.k
  ), addressed as (
    -- недавние долги в новое сообщение не входят; если недавние все, строка «недавно»; вручную показываем все
    select p.uid, coalesce(p.display_name, '') nm, not p.on_ as off, p.all_said, p.pid, p.full_name, p.debt, p.kind, p.on_date, p.ref_id, p.k, p.line, p.at
      from par p where not p.on_ or p.all_said or p.at is null
    union all
    select null::uuid, '', false, false, d.pid, d.full_name, d.debt, d.kind, d.on_date, d.ref_id, d.k, d.line, null::timestamptz
      from d where not exists (select 1 from acc a where a.pid = d.pid)
  ), ranked as (
    select a.*, coalesce(a.uid, a.pid) fam,
           row_number() over (partition by coalesce(a.uid, a.pid), a.uid is null order by a.full_name, a.pid, a.on_date nulls last, a.kind, a.ref_id) n
      from addressed a
  ), kids as (
    select r.fam, r.uid, r.pid, r.full_name, min(r.n) n0,
           r.full_name || E':\n' || string_agg(r.line, E'\n' order by r.n) filter (where r.n <= 25) block
      from ranked r group by r.fam, r.uid, r.pid, r.full_name
  ), txt as (
    select q.fam, q.uid, array_agg(q.pid order by q.n0) pids, string_agg(q.full_name, ', ' order by q.n0) nms, string_agg(q.block, E'\n\n' order by q.n0) body
      from kids q group by q.fam, q.uid
  ), fam as (
    select r.fam, r.uid, max(r.nm) nm, bool_or(r.off) off, bool_or(r.all_said) all_said, sum(r.debt) total, count(*)::int cnt, max(r.at) at,
           array_agg(r.k order by r.n) keys
      from ranked r group by r.fam, r.uid
  )
  select f.uid, f.nm, t.pids, t.nms, f.total, f.cnt,
         case when f.uid is null or f.off then 'manual' when f.all_said then 'recent' else 'bot' end,
         case when f.off then 'notifications_off'
              when f.uid is not null then null
              when exists (select 1 from public.player_guardians pg where pg.player_id = f.fam) then 'no_access' else 'no_parent' end,
         f.at,
         replace(replace(tpl, '{сумма}', public.debt_notice_money(f.total, cur)), '{долги}',
                 t.body || case when f.cnt > 25 then E'\n… и еще ' || (f.cnt - 25) else '' end),
         f.keys
    from fam f join txt t on t.fam = f.fam and t.uid is not distinct from f.uid;
end $$;

-- Общие проверки: администратор своего клуба, направления и текст.
create or replace function public.debt_notice_check(p_kinds text[], tpl text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare c uuid;
begin
  if public.is_admin() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not coalesce(p_kinds, '{}') <@ array['sub', 'eq', 'ind', 'extra', 'visit', 'own_visit', 'camp', 'match', 'event', 'club_event'] then
    raise exception 'bad kinds' using errcode = '22023';
  end if;
  if tpl is null or length(tpl) > 1000 or length(tpl) - length(replace(tpl, '{долги}', '')) <> length('{долги}') then
    raise exception 'bad template' using errcode = '22023';
  end if;
  return c;
end $$;

create or replace function public.debt_notice_preview(p_kinds text[], p_players uuid[], p_refs text[], tpl text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.debt_notice_check(p_kinds, tpl);
begin
  return (select jsonb_build_object('count', count(*), 'rows', coalesce(jsonb_agg(to_jsonb(p) - 'debt_keys' order by p.channel, p.names, p.user_id), '[]'::jsonb))
            from public.debt_notice_plan(c, p_kinds, p_players, p_refs, tpl) p);
end $$;

-- Отправить отмеченным родителям. p_users: кого администратор видел в списке и оставил отмеченным.
create or replace function public.debt_notice_send(p_kinds text[], p_players uuid[], p_refs text[], tpl text, p_users uuid[], req uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.debt_notice_check(p_kinds, tpl); rid uuid; r record; nid uuid;
begin
  if req is null then raise exception 'request_id required' using errcode = '22023'; end if;
  if coalesce(cardinality(p_users), 0) = 0 then raise exception 'nobody selected' using errcode = '22023'; end if;
  -- одна рассылка клуба за раз: вторая увидит, о чем уже написала первая
  perform pg_advisory_xact_lock(hashtextextended('debt_notice:' || c::text, 0));

  insert into public.debt_reminders (club_id, month, kinds, request_id, template, created_by)
  values (c, null, coalesce(p_kinds, '{}'), req, tpl, public.current_user_id())
  on conflict (request_id) do nothing
  returning id into rid;

  if rid is null then -- повтор того же запроса: ничего не отправляем
    select dr.id into rid from public.debt_reminders dr where dr.request_id = req and dr.club_id = c and dr.month is null;
    if rid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  else
    for r in select * from public.debt_notice_plan(c, p_kinds, p_players, p_refs, tpl) p where p.channel <> 'bot' or p.user_id = any (p_users) loop
      nid := null;
      if r.channel = 'bot' then
        insert into public.notifications (user_id, kind, text, player_ids)
        values (r.user_id, 'debt_reminder', r.message, r.player_ids)
        returning id into nid;
      end if;
      insert into public.debt_reminder_recipients (reminder_id, user_id, player_ids, text, channel, reason, notification_id, debt_keys)
      values (rid, r.user_id, r.player_ids, r.message, r.channel, r.reason, nid, r.debt_keys);
    end loop;
  end if;

  return (select jsonb_build_object('reminder_id', rid, 'bot', count(*) filter (where x.channel = 'bot'),
                                    'manual', count(*) filter (where x.channel = 'manual'), 'recent', count(*) filter (where x.channel = 'recent'))
            from public.debt_reminder_recipients x where x.reminder_id = rid);
end $$;

-- Последние 20 рассылок по всем долгам. Получатели одной рассылки: debt_reminder_recipients_list (0288).
-- Отправленные строки очереди удаляются через 30 дней (0026): «бот» без строки в очереди считается доставленным.
create or replace function public.debt_notice_log() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid;
begin
  if public.is_admin() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at desc), '[]'::jsonb) from (
      select dr.id as reminder_id, dr.created_at, coalesce(u.display_name, '') as created_by, dr.kinds,
             count(r.id) filter (where r.channel = 'bot') as bot,
             count(r.id) filter (where r.channel = 'bot' and coalesce(n.state, 'sent') = 'sent') as delivered,
             count(r.id) filter (where r.channel = 'bot' and n.state in ('failed', 'skipped')) as failed,
             count(r.id) filter (where r.channel = 'manual') as manual,
             count(r.id) filter (where r.channel = 'recent') as recent
        from (select * from public.debt_reminders x where x.club_id = c and x.month is null order by x.created_at desc limit 20) dr
        left join public.users u on u.id = dr.created_by
        left join public.debt_reminder_recipients r on r.reminder_id = dr.id
        left join public.notifications n on n.id = r.notification_id
       group by dr.id, dr.created_at, dr.kinds, u.display_name) l);
end $$;

revoke all on function public.debt_notice_line(text, text, text, date, numeric, numeric, numeric, text), public.debt_notice_money(numeric, text),
  public.debt_notice_plan(uuid, text[], uuid[], text[], text), public.debt_notice_check(text[], text),
  public.debt_notice_preview(text[], uuid[], text[], text), public.debt_notice_send(text[], uuid[], text[], text, uuid[], uuid), public.debt_notice_log()
  from public, anon, authenticated, service_role;
grant execute on function public.debt_notice_preview(text[], uuid[], text[], text), public.debt_notice_send(text[], uuid[], text[], text, uuid[], uuid),
  public.debt_notice_log() to authenticated;

commit;
