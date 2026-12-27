-- Откат 0458: удаляет раздел заметок ВМЕСТЕ со всеми написанными заметками. Вернуть их можно только из резервной копии.
begin;
drop function if exists public.player_note_delete(uuid, uuid, uuid);
drop function if exists public.player_note_add(uuid, uuid, uuid, text);
drop function if exists public.player_notes_list(uuid, uuid);
drop function if exists public.player_notes_club(uuid, uuid);
drop table if exists public.player_notes;
commit;
