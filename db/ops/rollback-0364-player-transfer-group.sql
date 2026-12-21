-- Откат 0364: удаляет функцию player_transfer_group. Данные не затрагиваются (переведённые игроки остаются в новых группах).
drop function if exists public.player_transfer_group(uuid, uuid, date, boolean, text);
