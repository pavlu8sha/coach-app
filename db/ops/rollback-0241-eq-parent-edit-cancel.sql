-- Откат 0241: убрать функции правки и отмены заказа экипировки родителем.
-- Расширенное ограничение событий (значение 'edit') остаётся: журнал только для добавления, записанные события edit стереть нельзя.
-- Заказы, строки, события и история статусов, созданные или изменённые родителями, остаются как есть.
-- Все имена квалифицированы схемой public: одноимённый объект в pg_temp не должен подменить удаляемый.
begin;
drop function if exists public.eq_parent_edit_order(uuid, jsonb, text, text);
drop function if exists public.eq_parent_cancel_order(uuid, text);
drop function if exists public.eq_parent_lock_order(uuid, boolean);
drop function if exists public.eq_parent_lines_snapshot(uuid);
commit;
