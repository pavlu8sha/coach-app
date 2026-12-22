-- Откат 0395: убирает триггеры и функции уведомлений о передаче наличных. Настройка club_settings 'cash.notify' остаётся (безвредна).
drop trigger if exists cash_handover_notify_ins on owner_private.cash_handovers;
drop trigger if exists cash_handover_notify_upd on owner_private.cash_handovers;
drop function if exists owner_private.cash_notify_event();
drop function if exists owner_private.cash_notify_amt(numeric);
drop function if exists owner_private.cash_notify_enabled(uuid);
