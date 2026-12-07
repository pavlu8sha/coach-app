-- Откат 0260 (#652, этап 8): убирает триггеры и функции уведомлений родителю о заказе экипировки и больше ничего.
-- Таблицы, очередь notifications, уже поставленные сообщения, настройка club_settings 'equipment.notify_parent' и существующие функции не затрагиваются.
drop trigger if exists equipment_status_notify_parent on public.equipment_order_status_history;
drop trigger if exists equipment_events_notify_parent on public.equipment_order_events;
drop function if exists public.eq_notify_parent_status();
drop function if exists public.eq_notify_parent_event();
drop function if exists public.eq_notify_parent_send(uuid, text, uuid, boolean);
drop function if exists public.eq_notify_parent_enabled(uuid);
