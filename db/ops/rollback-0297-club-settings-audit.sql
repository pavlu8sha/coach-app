-- Roll back together with the old web client. Keep the audit rows, their
-- club-scoped read policy and append-only protection. Retain exact timestamps
-- already captured in audit_log. The original updated_at dates remain intact.
begin;
drop trigger club_setting_stamp on public.club_settings;
drop trigger club_setting_audit on public.club_settings;
drop function public.club_setting_stamp(), public.club_setting_audit();
drop index public.audit_club_settings_history;
alter table public.club_settings drop column changed_at;
alter policy club_settings_admin on public.club_settings using (public.is_admin()) with check (public.is_admin());
grant insert, update, delete on public.club_settings to authenticated;

create or replace function set_points_start(d date) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select id into c from clubs order by id limit 1;
  if d is null then
    delete from club_settings where club_id = c and key = 'points_start' and scope = '';
  else
    insert into club_settings (club_id, key, value, scope, updated_at) values (c, 'points_start', to_char(d, 'YYYY-MM-DD'), '', current_date)
    on conflict (club_id, key, scope) do update set value = excluded.value, updated_at = excluded.updated_at;
  end if;
end $$;
revoke execute on function set_points_start(date) from public, anon;
grant execute on function set_points_start(date) to authenticated;

drop function public.club_setting_write(uuid,text,text,text);
commit;
