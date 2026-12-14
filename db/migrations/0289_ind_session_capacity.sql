-- Свое число мест на индивидуальном или вратарском занятии (просьба Павла 13.12.2026: в воскресенье в одно время
-- индивидуальное 3 места и вратарское 4). Условия: docs/acceptance/ind-session-capacity-2026-12-14.md.
-- Как у дополнительных тренировок (extra_sessions.capacity, extra_set_capacity, 0142): пусто — лимит из настроек клуба (ind_cap).
-- Тела существующих функций берутся из базы и меняются одной подстановкой (урок 2026-11-11: не затирать правки соседних PR).

alter table public.individual_sessions add column capacity int;
alter table public.individual_sessions add constraint individual_sessions_capacity_range check (capacity is null or capacity between 1 and 100);

-- Лимит занятия: свое число мест или клубное. Служебная, из приложения не вызывается.
create or replace function public.ind_session_cap(s uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(i.capacity, public.ind_cap(i.club_id, i.goalkeepers)) from public.individual_sessions i where i.id = s
$$;
revoke execute on function public.ind_session_cap(uuid) from public, anon, authenticated;

-- Задать число мест занятия (null — вернуть клубное). Только администратор и только у занятия своего клуба
-- (club_event_current_club(), как в 0286; клуб не определен или занятие чужого клуба — отказ 42501, ревью #1101). Возвращает, на сколько записанных больше нового лимита (0 — все в порядке);
-- записи не удаляются. Если мест стало больше, очередь получает сообщение (триггер waitlist_ind_session ниже).
create or replace function public.ind_set_capacity(s uuid, cap int) returns int
language plpgsql security definer set search_path = '' as $$
declare ses public.individual_sessions; n int; eff int; c uuid;
begin
  perform public.ind_assert_admin();
  c := public.club_event_current_club();
  if c is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into ses from public.individual_sessions where id = s for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if ses.club_id is distinct from c then raise exception 'forbidden' using errcode = '42501'; end if;
  if cap is not null and (cap < 1 or cap > 100) then raise exception 'bad capacity' using errcode = '22023'; end if;
  update public.individual_sessions set capacity = cap where id = s;
  eff := coalesce(cap, public.ind_cap(ses.club_id, ses.goalkeepers));
  select count(*)::int into n from public.individual_bookings where session_id = s;
  return case when eff is not null and n > eff then n - eff else 0 end;
end $$;
revoke execute on function public.ind_set_capacity(uuid, int) from public, anon;
grant execute on function public.ind_set_capacity(uuid, int) to authenticated;

-- Места считаются по лимиту занятия: запись (админ, родитель, бот, очередь идут через ind_book), очередь, экран записи, смена типа.
do $mig$
declare r record; def text; cnt int;
begin
  for r in select * from (values
    ('ind_book(uuid,uuid)',
     $o$cap := ind_cap(ses.club_id, ses.goalkeepers);$o$,
     $n$cap := ind_session_cap(s);$n$),
    ('waitlist_state(text,uuid)',
     $o$cap := ind_cap(i.club_id, i.goalkeepers);$o$,
     $n$cap := ind_session_cap(s);$n$),
    ('booking_board()',
     $o$ind_cap(s.club_id, s.goalkeepers)$o$,
     $n$ind_session_cap(s.id)$n$),
    ('ind_edit_session(uuid,date,time,text,boolean,time)',
     $o$cap := ind_cap(ses.club_id, new_gk);$o$,
     $n$cap := coalesce(ses.capacity, ind_cap(ses.club_id, new_gk));$n$),
    ('waitlist_trg_ind_session()',
     $o$new.id, true);
  end if;$o$,
     $n$new.id, true);
  elsif new.capacity is distinct from old.capacity then
    perform waitlist_notify(case when new.goalkeepers then 'goalkeeper' else 'individual' end, new.id);
  end if;$n$)
  ) v(sig, old_s, new_s) loop
    def := pg_get_functiondef(to_regprocedure('public.' || r.sig));
    if def is null then raise exception '% not found', r.sig; end if;
    cnt := (length(def) - length(replace(def, r.old_s, ''))) / length(r.old_s);
    if cnt <> 1 then raise exception '%: expected one occurrence of the cap expression, found %', r.sig, cnt; end if;
    execute replace(def, r.old_s, r.new_s);
  end loop;
end $mig$;

-- Очередь получает сообщение и при изменении числа мест
drop trigger if exists waitlist_ind_session on public.individual_sessions;
create trigger waitlist_ind_session after update of starts_at, capacity or delete on public.individual_sessions
  for each row execute function public.waitlist_trg_ind_session();
