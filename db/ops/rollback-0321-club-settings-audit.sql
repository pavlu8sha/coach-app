-- Emergency database rollback only. For ordinary app rollback keep 0321 installed. Keep the audit rows, their
-- club-scoped read policy and append-only protection. Retain exact timestamps
-- already captured in audit_log. The original updated_at dates remain intact.
begin;
drop trigger club_setting_stamp on public.club_settings;
drop trigger club_setting_audit on public.club_settings;
drop function public.club_setting_stamp(), public.club_setting_audit();
drop index public.audit_club_settings_history;
alter table public.club_settings drop column changed_at;
-- Keep restricted author provenance alongside the retained journal.
drop function public.club_setting_history(uuid,bigint,integer);
drop function public.club_setting_write(uuid,text,text,text);
drop function public.club_setting_history_key(text);
commit;
