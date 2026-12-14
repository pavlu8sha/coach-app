-- Откат 0288 (#988): убрать напоминания должникам. Уже поставленные в очередь сообщения остаются в notifications
-- (kind = 'debt_reminder') и будут отправлены; при необходимости их можно удалить отдельно, пока state = 'pending'.
begin;
drop function if exists debt_reminder_recipients_list(uuid);
drop function if exists debt_reminder_log(date);
drop function if exists debt_reminder_send(date, text, text, uuid[], uuid);
drop function if exists debt_reminder_preview(date);
drop function if exists debt_reminder_plan(uuid, date);
drop table if exists debt_reminder_recipients;
drop table if exists debt_reminders;
commit;
