-- Откат 0398 (домашние видеозадания). ВНИМАНИЕ: удаляет задания, назначения, согласия и историю проверок.
-- Сначала удалить файлы хранилища homework (Supabase → Storage → homework → Empty bucket): после отката пути к ним неизвестны.
-- Начисленные баллы остаются в журнале. Поэтому источник 'homework' в ограничении остаётся, если такие строки есть.
begin;
drop trigger if exists homework_access_changed on public.player_guardians;
drop trigger if exists homework_access_changed on public.parental_consents;
drop table if exists public.homework_submissions, public.homework_video_consents, public.homework_assignments, public.homework_tasks;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'homework\_%' loop
    execute format('drop function %s', f);
  end loop;
  if not exists (select 1 from public.points_ledger where source_type = 'homework') then
    alter table public.points_ledger drop constraint if exists points_ledger_source_type_check;
    alter table public.points_ledger add constraint points_ledger_source_type_check
      check (source_type in ('group_session', 'individual', 'goalkeeper', 'extra', 'match', 'series_bonus', 'manual'));
  end if;
end $$;
delete from public.club_settings where key in ('homework.enabled', 'homework.groups');
commit;
