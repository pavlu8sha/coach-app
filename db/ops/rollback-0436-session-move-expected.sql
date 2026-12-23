-- Откат 0436: сначала прежнее приложение (новое вызывает варианты с ключом занятия), затем этот скрипт. Функции 0422 остаются.
begin;
drop function if exists public.session_special_delete(uuid, boolean, uuid, text);
drop function if exists public.session_move_relink(uuid, date, boolean, uuid, text);
drop function if exists public.smv_expect(uuid, uuid, text, date);
commit;
