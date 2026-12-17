-- Revert only the version tokens/endpoints. Existing marks and points remain untouched.
begin;
drop function if exists public.training_attendance_save_batch(text, uuid, jsonb);
drop function if exists public.training_attendance_snapshot(text, uuid);
drop function if exists public.assert_training_attendance_session(text, uuid, boolean);
drop trigger if exists ind_attendance_version on public.individual_bookings;
drop trigger if exists extra_attendance_version on public.extra_bookings;
drop function if exists public.booking_attendance_version();
alter table public.individual_bookings drop column if exists attendance_version;
alter table public.extra_bookings drop column if exists attendance_version;
commit;
