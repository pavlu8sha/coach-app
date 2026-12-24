-- 0447 (#1236): выгрузка данных клуба одним файлом. Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, В1–В11.
-- Требует 0240 (owner_private.is_owner), 0173 (parent_access_ok), 0276 (income_rows), 0363 (my_club). Существующие строки не меняет.
-- Порядок: club_export_begin и club_export_section от имени владельца -> файл собирает Edge Function club-export ->
-- club_export_finish (только сервер) -> ссылка на 60 секунд. Откат: db/ops/rollback-0447-club-export.sql.

set check_function_bodies = off; -- неполная база: части таблиц может не быть

create table if not exists public.club_exports (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  actor_id uuid not null references public.users(id),
  status text not null default 'pending' check (status in ('pending', 'ready', 'failed')),
  created_at timestamptz not null default now(),
  removed_at timestamptz -- файла в хранилище больше нет
);
create index if not exists club_exports_club_idx on public.club_exports (club_id, created_at);
create index if not exists club_exports_live_idx on public.club_exports (created_at) where removed_at is null;
alter table public.club_exports enable row level security;
revoke all on public.club_exports from public, anon, authenticated, service_role;

-- Закрытое хранилище без политик чтения. В проверочной базе схемы storage нет, там блок пропускается.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    execute $q$
      insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('club-exports', 'club-exports', false, 20971520, array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
      on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types
    $q$;
  end if;
end $$;

-- В1, В8: начало выгрузки. Запись в журнал делается здесь: после этого ответа данные уже можно прочитать.
create or replace function public.club_export_begin() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c uuid := public.my_club();
  me uuid := public.current_user_id();
  v_id uuid;
begin
  if c is null or me is null or owner_private.is_owner(c) is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('club_export:' || c, 0));
  if (select count(*) from public.club_exports e where e.club_id = c and e.status <> 'failed' and e.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too many exports' using errcode = '22023';
  end if;
  insert into public.club_exports (club_id, actor_id) values (c, me) returning id into v_id;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
  values (me, 'club_export', 'club_exports', v_id, jsonb_build_object('club_id', c));
  return jsonb_build_object('id', v_id, 'path', c || '/' || v_id || '.xlsx',
    'club', (select k.name from public.clubs k where k.id = c),
    -- колонка currency появляется в 0423; до нее клуб считает в лари
    'currency', coalesce((select to_jsonb(p) ->> 'currency' from public.club_profile p where p.club_id = c), 'GEL'));
end $$;

-- Одна страница раздела: {total, rows}. Строка: массив значений в порядке колонок листа (supabase/functions/club-export/workbook.js).
create or replace function public.club_export_section(p_export uuid, p_section text, p_offset int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c uuid;
  tz text;
  v_today date; v_cur date; v_lim date;
  n int; res jsonb;
  page constant int := 2000;
begin
  select e.club_id into c from public.club_exports e
   where e.id = p_export and e.actor_id = public.current_user_id() and e.club_id = public.my_club()
     and e.status = 'pending' and e.created_at > now() - interval '10 minutes';
  if c is null or owner_private.is_owner(c) is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_offset is null or p_offset < 0 then raise exception 'bad paging' using errcode = '22023'; end if;
  tz := coalesce((select p.time_zone from public.club_profile p where p.club_id = c), 'Asia/Tbilisi');

  if p_section = 'players' then
    select count(*) into n from public.players p where p.club_id = c;
    select jsonb_agg(q.r order by q.full_name, q.id) into res from (
      select p.id, p.full_name, jsonb_build_array(
               coalesce(f.last_name, case when f.first_name is null then p.full_name end), f.first_name, p.birth_date, g.name,
               p.joined_on, f.jersey_number, f.primary_position, p.sex, p.status, p.pay_mode) as r
        from public.players p
        left join public.player_profiles f on f.player_id = p.id
        left join public.groups g on g.id = p.group_id
       where p.club_id = c order by p.full_name, p.id limit page offset p_offset) q;

  elsif p_section = 'parents' then
    -- В4: действует ли согласие, решает одно правило для всего приложения (parent_access_ok, 0173)
    with g as (
      select x.player_id, x.user_id, x.consent_given_at from public.player_guardians x join public.players p on p.id = x.player_id
       where p.club_id = c and public.parent_access_ok(x.user_id, x.player_id)
    )
    select (select count(*) from g), (select jsonb_agg(q.r order by q.full_name, q.player_id, q.user_id) from (
      select p.full_name, g.player_id, g.user_id, jsonb_build_array(u.display_name, u.telegram_username, p.full_name,
               (coalesce(k.granted_at, g.consent_given_at) at time zone tz)::date) as r
        from g join public.players p on p.id = g.player_id join public.users u on u.id = g.user_id
        left join public.parental_consents k on k.parent_user_id = g.user_id and k.player_id = g.player_id
              and k.consent_type = 'data_processing' and k.status = 'granted'
       order by p.full_name, g.player_id, g.user_id limit page offset p_offset) q) into n, res;

  elsif p_section = 'subscriptions' then
    -- В6: остаток по правилам debtors(); если он нулевой при недоплате, последняя колонка называет причину
    v_today := (now() at time zone tz)::date;
    v_cur := date_trunc('month', v_today)::date;
    v_lim := public.debt_month_limit(c, false, v_today);
    with pay as (
      select y.player_id, y.pay_month as month, sum(y.amount) as amt
        from public.payments y join public.players p on p.id = y.player_id where p.club_id = c group by 1, 2
    ), keys as (
      select s.player_id, s.month from public.subscriptions s join public.players p on p.id = s.player_id where p.club_id = c
      union select pay.player_id, pay.month from pay
      union select p.id, m::date from public.players p
              join public.groups g on g.id = p.group_id and coalesce(g.has_subscription, lower(g.name) <> 'индивидуальные / вратарские'),
              generate_series(greatest(v_cur, public.debt_start())::timestamp, v_lim::timestamp, interval '1 month') m
             where p.club_id = c and p.status = 'active'
    )
    select (select count(*) from keys), (select jsonb_agg(q.r order by q.month, q.full_name, q.player_id) from (
      select k.month, p.full_name, k.player_id, jsonb_build_array(k.month, p.full_name, g.name, t.due, coalesce(s.discount, false),
               coalesce(k.amt, 0), case when w.why is null then greatest(coalesce(t.due, 0) - coalesce(k.amt, 0), 0) else 0 end, w.why) as r
        from (select z.player_id, z.month, pay.amt from keys z join public.players o on o.id = z.player_id
                left join pay on pay.player_id = z.player_id and pay.month = z.month
               order by z.month, o.full_name, z.player_id limit page offset p_offset) k
        join public.players p on p.id = k.player_id
        left join public.subscriptions s on s.player_id = k.player_id and s.month = k.month
        left join public.groups g on g.id = coalesce(s.group_id, p.group_id)
        left join public.groups now_g on now_g.id = p.group_id
        cross join lateral (select public.tariff_for(c, g.id, k.month) as tariff) f
        cross join lateral (select coalesce(f.tariff, s.amount_due) as due) t
        cross join lateral (select case
            when coalesce(k.amt, 0) >= coalesce(t.due, 0) then null
            when coalesce(s.discount, false) then 'discount'
            when coalesce(s.written_off, false) then coalesce(s.closed_kind, 'forgiven')
            when k.month < public.debt_start() then 'before_start'
            when k.month > v_lim then 'future'
            when p.status <> 'active' then 'inactive'
            when f.tariff is null or g.id is null then 'no_tariff'
            when not coalesce(g.has_subscription, lower(g.name) <> 'индивидуальные / вратарские')
              or (k.month >= v_cur and not coalesce(now_g.has_subscription, lower(now_g.name) <> 'индивидуальные / вратарские', true)) then 'no_subscription'
            when k.month < v_cur and s.id is null then 'no_row'
            when public.player_per_visit_month(p.id, k.month) then 'per_visit'
            when coalesce(k.amt, 0) <= 0 and public.player_added_month(p.id) > k.month then 'before_added'
            when coalesce(k.amt, 0) <= 0 and public.player_paused_month(p.id, k.month) then 'paused'
          end as why) w
       order by k.month, p.full_name, k.player_id) q) into n, res;

  elsif p_section = 'payments' then
    -- В5: те же строки, что в «Поступлениях». Месяц отчета: у абонемента месяц абонемента, у остальных месяц даты платежа (owner_income_month_summary)
    with i as materialized (select * from owner_private.income_rows(array[c], date '1900-01-01', date '2999-12-31'))
    select (select count(*) from i), (select jsonb_agg(q.r order by q.paid_on, q.source, q.source_id) from (
      select i.paid_on, i.source, i.source_id, jsonb_build_array(i.paid_on, date_trunc('month', coalesce(y.pay_month, i.paid_on)::timestamp)::date, i.player_name,
               case when i.source = 'service' then i.kind else i.source end,
               case when i.source = 'subscription' then to_char(y.pay_month, 'MM.YYYY')
                    when i.source = 'camp' then (select k.name from public.camps k where k.id = i.event_id)
                    when i.source = 'match' then (select concat_ws(' ', to_char(m.played_on, 'DD.MM.YYYY'), m.opponent) from public.matches m where m.id = i.event_id)
                    when i.source = 'tournament' then (select t.name from public.tournaments t where t.id = i.event_id)
                    when i.kind = 'event' then (select e.name from public.club_events e where e.id = i.event_id)
                    when i.kind = 'individual' then (select to_char(x.starts_at at time zone tz, 'DD.MM.YYYY') from public.individual_sessions x where x.id = i.event_id)
                    when i.kind = 'extra' then (select to_char(x.starts_on, 'DD.MM.YYYY') from public.extra_sessions x where x.id = i.event_id)
                    when i.kind in ('visit', 'own_visit') then (select to_char(x.starts_at at time zone tz, 'DD.MM.YYYY') from public.sessions x where x.id = i.event_id)
               end,
               i.amount, i.method,
               case when i.amount < 0 then 'reversal'
                    when z.cancels is not null then 'cancelled' end) as r
        from i left join public.payments y on i.source = 'subscription' and y.id = i.source_id
        left join (select distinct x.source, x.cancels from i x where x.cancels is not null) z on z.source = i.source and z.cancels = i.source_id
       order by i.paid_on, i.source, i.source_id limit page offset p_offset) q) into n, res;

  elsif p_section = 'attendance' then
    with a as (
      select x.session_id as sid, x.player_id, s.starts_at, null::date as day, null::time as clock, 'session'::text as kind, g.name as place, x.status
        from public.attendance x join public.sessions s on s.id = x.session_id join public.groups g on g.id = s.group_id where g.club_id = c
      union all
      select b.session_id, b.player_id, s.starts_at, null, null, 'individual', s.topic, case when b.attended then 'present' else 'absent' end
        from public.individual_bookings b join public.individual_sessions s on s.id = b.session_id where s.club_id = c and b.attended is not null
      union all
      select b.session_id, b.player_id, null, s.starts_on, s.starts_time, 'extra', s.place, case when b.attended then 'present' else 'absent' end
        from public.extra_bookings b join public.extra_sessions s on s.id = b.session_id where s.club_id = c and b.attended is not null
    ), d as (
      select a.*, p.full_name, coalesce(a.day, (a.starts_at at time zone tz)::date) as on_day, coalesce(a.clock, (a.starts_at at time zone tz)::time) as at_time
        from a join public.players p on p.id = a.player_id and p.club_id = c
    )
    select (select count(*) from d), (select jsonb_agg(q.r order by q.on_day, q.sid, q.full_name, q.player_id) from (
      select d.on_day, d.sid, d.full_name, d.player_id,
             jsonb_build_array(d.on_day, to_char(d.at_time, 'HH24:MI'), d.kind, d.place, d.full_name, d.status) as r
        from d order by d.on_day, d.sid, d.full_name, d.player_id limit page offset p_offset) q) into n, res;

  elsif p_section = 'matches' then
    -- строка на игрока матча; матч без состава занимает одну строку
    with d as (
      select m.id, m.played_on, m.team, m.opponent, m.goals_for, m.goals_against, m.lifecycle_status, m.starts_at,
             (select t.name from public.tournaments t where t.id = m.tournament_id) as tournament,
             x.player_id, x.full_name, x.played, x.goals, x.best, x.performance_rating
        from public.matches m
        left join (select mp.*, p.full_name from public.match_players mp join public.players p on p.id = mp.player_id where p.club_id = c) x on x.match_id = m.id
       where m.club_id = c
    )
    select (select count(*) from d), (select jsonb_agg(q.r order by q.played_on, q.id, q.full_name, q.player_id) from (
      select d.played_on, d.id, d.full_name, d.player_id, jsonb_build_array(d.played_on, to_char(d.starts_at at time zone tz, 'HH24:MI'), d.team, d.opponent, d.tournament,
               d.goals_for, d.goals_against, d.lifecycle_status, d.full_name, d.played, d.goals, d.best, d.performance_rating) as r
        from d order by d.played_on, d.id, d.full_name, d.player_id limit page offset p_offset) q) into n, res;

  else raise exception 'bad section' using errcode = '22023'; end if;
  return jsonb_build_object('total', n, 'rows', coalesce(res, '[]'::jsonb));
end $$;

-- Итог сборки файла (только сервер)
create or replace function public.club_export_finish(p_export uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.club_exports e set status = case when p_ok then 'ready' else 'failed' end where e.id = p_export and e.status = 'pending';
  if not found then raise exception 'not pending' using errcode = '22023'; end if;
end $$;

-- В7: файлы старше 10 минут, которые еще не убраны из хранилища (в том числе брошенная сборка), и отметка об удалении
create or replace function public.club_export_stale() returns table (id uuid, path text)
language sql stable security definer set search_path = '' as $$
  select e.id, e.club_id || '/' || e.id || '.xlsx' from public.club_exports e
   where e.removed_at is null and e.created_at < now() - interval '10 minutes' order by e.created_at limit 100
$$;
create or replace function public.club_export_removed(p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  update public.club_exports e set removed_at = now() where e.id = any (p_ids) and e.removed_at is null
$$;

revoke all on function public.club_export_begin(), public.club_export_section(uuid, text, int), public.club_export_finish(uuid, boolean),
  public.club_export_stale(), public.club_export_removed(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.club_export_begin(), public.club_export_section(uuid, text, int) to authenticated;
grant execute on function public.club_export_finish(uuid, boolean), public.club_export_stale(), public.club_export_removed(uuid[]) to service_role;

reset check_function_bodies;
