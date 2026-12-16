-- Refs #917: freeze existing training_log keys; leave trainer stats and legacy event selection alone.
begin;

create or replace function public.training_log_guard_external_id() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if new.external_id is distinct from old.external_id then
    raise exception 'training log external_id is immutable' using errcode = '55000';
  end if;
  return new;
end $$;
revoke execute on function public.training_log_guard_external_id() from public, anon, authenticated;
drop trigger if exists training_log_guard_external_id on public.training_log;
create trigger training_log_guard_external_id before update of external_id on public.training_log
  for each row execute function public.training_log_guard_external_id();

create or replace function public.tl_replace_coach(i uuid, new_coach text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.training_log;
begin
  perform public.tl_assert_admin();
  if nullif(trim(new_coach), '') is null then raise exception 'fields required' using errcode = '22023'; end if;
  select * into r from public.training_log where id = i;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.training_log where club_id = r.club_id and held_on = r.held_on and group_label = r.group_label and starts_at is not distinct from r.starts_at and coach = trim(new_coach) and id <> i) then
    raise exception 'coach already in' using errcode = '23505';
  end if;
  update public.training_log set coach = trim(new_coach) where id = i;
end $$;

commit;
