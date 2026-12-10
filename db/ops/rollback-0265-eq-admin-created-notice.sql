-- Откат 0265: убирает отложенный триггер и его функцию; остальное (0260 и ранее) не трогает.
drop trigger if exists equipment_admin_created_notice on public.equipment_orders;
drop function if exists public.eq_notify_parent_created();
