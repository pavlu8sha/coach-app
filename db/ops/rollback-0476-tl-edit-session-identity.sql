-- Откат 0476 (#915): tl_edit_session снова как в 0300. Данные и права не меняются.
begin;
create or replace function public.tl_edit_session(d date, label text, old_st time, new_st time, new_en time, new_loc text) returns int
language plpgsql security definer set search_path = '' as $$
declare c uuid; done int;
begin
  c := public.tl_legacy_admin_club();
  if d is null or nullif(trim(label), '') is null or new_st is null then raise exception 'fields required' using errcode = '22023'; end if;
  if new_en is not null and new_en <= new_st then raise exception 'bad time' using errcode = '22023'; end if;
  update public.training_log t
     set starts_at = new_st, ends_at = new_en, location = nullif(trim(new_loc), ''), hours = public.tl_hours(new_st, new_en)
   where t.club_id = c and t.held_on = d and t.group_label = trim(label) and t.starts_at is not distinct from old_st;
  get diagnostics done = row_count;
  if done = 0 then raise exception 'not found' using errcode = 'P0002'; end if;
  return done;
end $$;
commit;
