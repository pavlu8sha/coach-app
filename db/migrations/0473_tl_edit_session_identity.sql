-- 0473 (#915): перенос тренировки в журнале не склеивает два занятия и не меняет неоднозначный набор строк.
-- Условия: docs/acceptance/training-log-edit-ambiguity-915.md. Откат: db/ops/rollback-0473-tl-edit-session-identity.sql.
-- Меняется только тело tl_edit_session (последнее: 0300). Нужны 0300 (tl_legacy_admin_club) и 0386 (tl_event_lock, trainer_name_norm).
begin;
create or replace function public.tl_edit_session(d date, label text, old_st time, new_st time, new_en time, new_loc text) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid; done int; st time;
begin
  c := public.tl_legacy_admin_club();
  if d is null or nullif(trim(label), '') is null or new_st is null then raise exception 'fields required' using errcode = '22023'; end if;
  if new_en is not null and new_en <= new_st then raise exception 'bad time' using errcode = '22023'; end if;
  -- Очередь на оба занятия, всегда в одном порядке: встречные переносы не блокируют друг друга.
  for st in select distinct x from unnest(array[old_st, new_st]) x order by x nulls first loop
    perform public.tl_event_lock(c, d, label, st);
  end loop;
  -- Одно занятие: один вид; без времени начала еще одно место, один конец и каждый тренер один раз.
  if (select count(distinct t.kind) > 1
        or (old_st is null and (count(distinct coalesce(t.location, '')) filter (where t.held) > 1
          or count(distinct coalesce(t.ends_at::text, '')) filter (where t.held) > 1
          or count(*) filter (where t.held) > count(distinct lower(public.trainer_name_norm(t.coach))) filter (where t.held)))
      from public.training_log t
      where t.club_id = c and t.held_on = d and t.group_label = trim(label) and t.starts_at is not distinct from old_st) then
    raise exception 'ambiguous session' using errcode = 'P0003';
  end if;
  if new_st is distinct from old_st
     and exists (select 1 from public.training_log t where t.club_id = c and t.held_on = d and t.group_label = trim(label) and t.starts_at is not distinct from old_st)
     and exists (select 1 from public.training_log t where t.club_id = c and t.held_on = d and t.group_label = trim(label) and t.starts_at = new_st and t.held) then
    raise exception 'session exists at new time' using errcode = '23505';
  end if;
  update public.training_log t
     set starts_at = new_st, ends_at = new_en, location = nullif(trim(new_loc), ''), hours = public.tl_hours(new_st, new_en)
   where t.club_id = c and t.held_on = d and t.group_label = trim(label) and t.starts_at is not distinct from old_st;
  get diagnostics done = row_count;
  if done = 0 then raise exception 'not found' using errcode = 'P0002'; end if;
  return done;
end $$;
revoke all on function public.tl_edit_session(date, text, time, time, time, text) from public, anon;
grant execute on function public.tl_edit_session(date, text, time, time, time, text) to authenticated;
commit;
