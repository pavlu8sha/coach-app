-- 0464 (#556): в пятницу в 18:00 по времени клуба напоминание родителям о свободных местах на индивидуальные и вратарские выходных.
-- Условия: docs/acceptance/friday-places-reminder.md (М1-М9). Тест: db/tests/rls_weekend_places_reminder_test.sql.
-- До включения переключателя в «Настройках клуба» ничего не отправляется. Записи, занятия и оплаты не меняются.
-- Требует 0289, 0402 и 0429. Повторное применение безопасно. Откат: db/ops/rollback-0464-weekend-places-reminder.sql.

-- Список ключей настроек дополняем в действующем теле: его расширяют и другие миграции.
do $patch$
declare f regprocedure := to_regprocedure('public.club_setting_history_key(text)'); def text; anchor constant text := '''equipment.notify_parent''';
begin
  if f is null or position(anchor in pg_get_functiondef(f)) = 0 then raise exception '0464: сначала примените 0402'; end if;
  def := pg_get_functiondef(f);
  if position('''booking.weekend_reminder''' in def) = 0 then execute replace(def, anchor, anchor || ',''booking.weekend_reminder'''); end if;
end $patch$;

-- Планировщик вызывает каждый час; сообщения ставятся только в пятницу в 18-м часу по времени клуба. Возвращает число сообщений.
create or replace function public.booking_weekend_remind(at timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare c record; r record; local_now timestamp; fri date; ref uuid; n int := 0;
begin
  for c in select s.club_id as id from public.club_settings s
            where s.key = 'booking.weekend_reminder' and s.scope = '' and lower(btrim(s.value)) in ('on', 'true', '1', 'да') order by s.club_id loop
    local_now := at at time zone public.club_tz_of(c.id);
    if extract(isodow from local_now) <> 5 or extract(hour from local_now) <> 18 then continue; end if;
    fri := local_now::date;
    ref := md5('booking_weekend|' || c.id || '|' || fri)::uuid;
    perform pg_advisory_xact_lock(hashtextextended('booking_weekend|' || c.id, 0));
    for r in
      with ses as materialized (
        select s.id, s.starts_at, s.goalkeepers as gk,
               case when s.goalkeepers then 'goalkeeper' when extract(isodow from s.starts_at) = 6 then 'ind_sat' else 'ind_sun' end as dir,
               public.ind_session_cap(s.id) as cap,
               (select count(*)::int from public.individual_bookings b where b.session_id = s.id) as busy
          from public.individual_sessions s
         where s.club_id = c.id and s.starts_at >= fri + 1 and s.starts_at < fri + 3
      ), open_ as materialized (
        select x.id, x.starts_at, x.gk, x.dir, x.cap - x.busy as free from ses x where x.cap is null or x.busy < x.cap
      ), kids as materialized (
        select g.user_id, p.id as pid, p.full_name
          from public.players p join public.player_guardians g on g.player_id = p.id
         where p.club_id = c.id and p.status = 'active' and exists (select 1 from open_)
           and not exists (select 1 from public.individual_bookings b join ses on ses.id = b.session_id where b.player_id = p.id)
           and public.parent_access_ok(g.user_id, p.id)
      ), fam as (
        select k.user_id, string_agg(k.full_name, ', ' order by k.full_name, k.pid) as names, array_agg(k.pid order by k.full_name, k.pid) as pids
          from kids k group by k.user_id
      )
      select f.user_id, f.names, f.pids,
             string_agg('• ' || public.booking_when(o.starts_at) || case when o.gk then ', вратарская' else ', индивидуальная' end || ': '
               || case when o.free is null then 'есть места'
                       when o.free % 10 = 1 and o.free % 100 <> 11 then o.free || ' место'
                       when o.free % 10 between 2 and 4 and o.free % 100 not between 12 and 14 then o.free || ' места'
                       else o.free || ' мест' end, E'\n' order by o.starts_at, o.gk, o.id) as body,
             jsonb_agg(jsonb_build_array(jsonb_build_object('data', 'bs:' || o.id, 'text', 'Записаться: ' || (array['сб', 'вс'])[extract(isodow from o.starts_at)::int - 5]
               || ' ' || to_char(o.starts_at, 'HH24:MI') || case when o.gk then ', вратарская' else ', индивидуальная' end)) order by o.starts_at, o.gk, o.id) as btns
        from fam f cross join open_ o
       where public.notify_direction_enabled(f.user_id, o.dir)
       group by f.user_id, f.names, f.pids
    loop
      if not public.booking_notice_once('booking_weekend', ref, r.user_id) then continue; end if;
      insert into public.notifications (user_id, kind, text, player_ids, buttons)
        values (r.user_id, 'booking_weekend', E'На выходных есть свободные места:\n' || r.body || E'\nМожно записать: ' || r.names || '.', r.pids, r.btns);
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function public.booking_weekend_remind(timestamptz) from public, anon, authenticated, service_role;

-- Расписание вызова создается само, если включен pg_cron. Повторное применение обновляет ту же запись.
do $cron$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    execute $q$ select cron.schedule('booking-weekend-remind', '0 * * * *', 'select public.booking_weekend_remind()') $q$;
  end if;
end $cron$;
