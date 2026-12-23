-- Откат 0426 (#1236): загрузка игроков из таблицы. Загруженные игроки остаются, пропадает только возможность отменить загрузку целиком.
drop function if exists public.players_import_list(), public.players_import_undo(uuid), public.players_import(uuid, jsonb, boolean),
  public.players_import_used(uuid[]), public.players_import_date(text), public.player_name_key(text);
drop table if exists public.player_imports;
