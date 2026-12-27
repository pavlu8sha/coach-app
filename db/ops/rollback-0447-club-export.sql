-- Откат 0447 (#1236): выгрузка данных клуба. Данные клуба не меняются; пропадает список прежних выгрузок (записи audit_log остаются).
-- До отката: убрать расписание (select cron.unschedule('club-export-cleanup');) и очистить бакет club-exports в Supabase → Storage.
drop function if exists public.club_export_removed(uuid[]), public.club_export_stale(), public.club_export_finish(uuid, boolean),
  public.club_export_section(uuid, text, int), public.club_export_begin();
drop table if exists public.club_exports;
