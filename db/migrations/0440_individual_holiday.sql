-- 0440: «Каникулы» для индивидуальных и вратарских занятий клуба: не создавать на эти даты и отменить уже созданные.
-- Условия: docs/SCHEDULE_HOLIDAY_ACCEPTANCE.md (К-12). Тесты: db/tests/rls_individual_holiday_test.sql, db/tests/concurrency_individual_holiday.sh.
-- Автосоздание (ind_autocreate) уже пропускает занятия из individual_skips, его тело не меняется.
-- Требует 0429 (пояс клуба). Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Откат: db/ops/rollback-0440-individual-holiday.sql.

do $m$
begin
  if to_regprocedure('public.club_tz()') is null then raise exception '0440: сначала примените 0429'; end if;
end $m$;

-- Отличает пропуск из-за каникул от занятия, удаленного вручную: снятие каникул возвращает только свои
alter table public.individual_skips add column if not exists holiday boolean not null default false;

create or replace function public.ind_holiday_check(d_from date, d_to date) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare club uuid := public.my_club();
begin
  if public.current_user_id() is null or not public.is_admin() or club is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if d_from is null or d_to is null or d_from > d_to or d_to - d_from > 90 then raise exception 'invalid date range' using errcode = '22023'; end if;
  if d_to < public.tbilisi_day((select public.club_tz()), now()) then raise exception 'date in the past' using errcode = '22023'; end if;
  return club;
end $$;

-- Будущие занятия периода. kind: new еще не создано; cancel будет отменено; kept есть оплата или отметка; skipped уже не создается.
create or replace function public.ind_holiday_rows(club uuid, d_from date, d_to date)
returns table (ext text, starts timestamp, goalkeepers boolean, session_id uuid, auto boolean, kind text)
language sql stable security definer set search_path = '' as $$
  select s.external_id, s.starts_at, s.goalkeepers, s.id, s.auto,
         case when exists (select 1 from public.individual_bookings b where b.session_id = s.id and (b.paid or b.attended is not null)) then 'kept' else 'cancel' end
    from public.individual_sessions s
   where s.club_id = club and s.starts_at >= d_from and s.starts_at < d_to + 1 and s.starts_at > (now() at time zone (select public.club_tz()))
  union all
  select x.ext, x.starts, x.goalkeepers, null::uuid, true,
         case when exists (select 1 from public.individual_skips k where k.club_id = club and k.external_id = x.ext) then 'skipped' else 'new' end
    from (select public.ind_ext_id(d::date, t.start_time, t.goalkeepers) as ext, d::date + t.start_time as starts, t.goalkeepers
            from public.individual_templates t cross join generate_series(d_from::timestamp, d_to::timestamp, interval '1 day') d
           where t.club_id = club and t.active and extract(isodow from d)::int = t.isodow) x
   where x.starts > (now() at time zone (select public.club_tz()))
     and not exists (select 1 from public.individual_sessions s where s.club_id = club and s.external_id = x.ext)
$$;

create or replace function public.ind_holiday_preview(d_from date, d_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid := public.ind_holiday_check(d_from, d_to); res jsonb;
begin
  with r as materialized (select * from public.ind_holiday_rows(club, d_from, d_to)),
       b as materialized (select bk.session_id, bk.player_id from public.individual_bookings bk join r on r.session_id = bk.session_id and r.kind = 'cancel')
  select jsonb_build_object(
    'prevent', (select count(*) from r where r.kind = 'new'),
    'already', (select count(*) from r where r.kind = 'skipped'),
    'cancel', (select coalesce(jsonb_agg(jsonb_build_object('starts', r.starts, 'goalkeepers', r.goalkeepers,
                 'players', (select count(*) from b where b.session_id = r.session_id)) order by r.starts, r.goalkeepers), '[]'::jsonb) from r where r.kind = 'cancel'),
    'kept', (select coalesce(jsonb_agg(jsonb_build_object('starts', r.starts, 'goalkeepers', r.goalkeepers) order by r.starts, r.goalkeepers), '[]'::jsonb) from r where r.kind = 'kept'),
    'families', (select count(distinct g.user_id) from public.player_guardians g
                  where g.player_id in (select b.player_id from b) and public.parent_access_ok(g.user_id, g.player_id)),
    'notify_enabled', public.booking_notify_enabled(club)) into res;
  return res;
end $$;

create or replace function public.ind_holiday_set(d_from date, d_to date, note text, notify boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid := public.ind_holiday_check(d_from, d_to); r record; u record; n_prev int := 0; n_cancel int := 0; n_kept int := 0; q int := 0;
        booked jsonb := '[]'::jsonb; one jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('ind_holiday|' || club, 0));
  insert into public.individual_skips (club_id, external_id, holiday)
    select club, x.ext, true from public.ind_holiday_rows(club, d_from, d_to) x where x.kind = 'new' on conflict do nothing;
  get diagnostics n_prev = row_count;
  for r in select x.* from public.ind_holiday_rows(club, d_from, d_to) x where x.session_id is not null order by x.session_id loop
    -- запись (ind_book) и оплата (ind_set_paid) ждут нас или мы их; состояние оплаты читаем уже под блокировкой
    perform 1 from public.individual_sessions s where s.id = r.session_id for update;
    if not found then continue; end if;
    perform 1 from public.individual_bookings b where b.session_id = r.session_id order by b.player_id for update;
    if exists (select 1 from public.individual_bookings b where b.session_id = r.session_id and (b.paid or b.attended is not null)) then n_kept := n_kept + 1; continue; end if;
    select coalesce(jsonb_agg(jsonb_build_object('session', r.ext, 'starts', r.starts, 'player', b.player_id, 'label', public.booking_session_label('individual', r.session_id))), '[]'::jsonb)
      into one from public.individual_bookings b where b.session_id = r.session_id;
    booked := booked || one;
    if r.auto then insert into public.individual_skips (club_id, external_id, holiday) values (club, r.ext, true) on conflict do nothing; end if;
    delete from public.individual_sessions s where s.id = r.session_id;
    n_cancel := n_cancel + 1;
  end loop;
  if coalesce(notify, false) and public.booking_notify_enabled(club) and booked <> '[]'::jsonb then
    for u in
      with x as materialized (
        select g.user_id, e ->> 'label' as label, (e ->> 'starts')::timestamp as starts, p.id as pid, p.full_name
          from jsonb_array_elements(booked) e
          join public.players p on p.id = (e ->> 'player')::uuid
          join public.player_guardians g on g.player_id = p.id
         where public.parent_access_ok(g.user_id, g.player_id)),
      l as (select x.user_id, x.label, x.starts, string_agg(x.full_name, ', ' order by x.full_name) as names from x group by x.user_id, x.label, x.starts)
      select l.user_id, string_agg('Занятие отменено: ' || l.label || '. Записан(ы): ' || l.names || '.', E'\n' order by l.starts, l.label) as body,
             (select array_agg(distinct x.pid) from x where x.user_id = l.user_id) as pids
        from l group by l.user_id
    loop
      perform public.enqueue_notification(u.user_id, 'booking_cancelled', public.sdc_holiday_head(note) || E'\n' || u.body, u.pids);
      q := q + 1;
    end loop;
  end if;
  if n_prev + n_cancel > 0 then
    insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
      values (public.current_user_id(), 'individual_holiday_set', 'individual_sessions', club, jsonb_build_object('bookings', booked),
              jsonb_build_object('from', d_from, 'to', d_to, 'prevented', n_prev, 'cancelled', n_cancel, 'queued', q));
  end if;
  return jsonb_build_object('prevented', n_prev, 'cancelled', n_cancel, 'kept', n_kept, 'queued', q);
end $$;

-- Снятие: автосоздание снова разрешено на будущие даты периода. Удаленные вручную занятия и прежние записи не возвращаются.
create or replace function public.ind_holiday_clear(d_from date, d_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare club uuid := public.ind_holiday_check(d_from, d_to); n int; first_ date := greatest(d_from, public.tbilisi_day((select public.club_tz()), now()));
begin
  perform pg_advisory_xact_lock(hashtextextended('ind_holiday|' || club, 0));
  delete from public.individual_skips k where k.club_id = club and k.holiday
    and substr(k.external_id, 5, 10) between to_char(first_, 'YYYY-MM-DD') and to_char(d_to, 'YYYY-MM-DD');
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.audit_log (actor_id, action, entity, entity_id, after)
      values (public.current_user_id(), 'individual_holiday_clear', 'individual_sessions', club, jsonb_build_object('from', d_from, 'to', d_to, 'restored', n));
  end if;
  return jsonb_build_object('restored', n);
end $$;

revoke execute on function public.ind_holiday_check(date, date), public.ind_holiday_rows(uuid, date, date) from public, anon, authenticated;
revoke execute on function public.ind_holiday_preview(date, date), public.ind_holiday_set(date, date, text, boolean), public.ind_holiday_clear(date, date) from public, anon;
grant execute on function public.ind_holiday_preview(date, date), public.ind_holiday_set(date, date, text, boolean), public.ind_holiday_clear(date, date) to authenticated;
