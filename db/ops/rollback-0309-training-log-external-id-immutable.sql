-- Restore the legacy replace function, without changing any row data.
begin;

drop trigger if exists training_log_guard_external_id on public.training_log;
drop function if exists public.training_log_guard_external_id();

create or replace function tl_replace_coach(i uuid, new_coach text) returns void
language plpgsql security definer set search_path = public as $$
declare r training_log; base text; n int;
begin
  perform tl_assert_admin();
  if nullif(trim(new_coach), '') is null then raise exception 'fields required' using errcode = '22023'; end if;
  select * into r from training_log where id = i;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if exists (select 1 from training_log where club_id = r.club_id and held_on = r.held_on and group_label = r.group_label and starts_at is not distinct from r.starts_at and coach = trim(new_coach) and id <> i) then
    raise exception 'coach already in' using errcode = '23505';
  end if;
  base := tl_key(r.held_on, trim(new_coach), r.group_label, r.starts_at);
  select count(*) + 1 into n from training_log where club_id = r.club_id and external_id like base || '|%';
  update training_log set coach = trim(new_coach), external_id = base || '|' || n where id = i;
end $$;

commit;
