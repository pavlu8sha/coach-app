-- Откат 0455: напоминаний по всем видам долгов больше нет, напоминания об абонементе (0288) работают как раньше.
-- Удаляется журнал рассылок по всем долгам. Уже поставленные в очередь сообщения остаются и уйдут.
begin;
drop function if exists public.debt_notice_log();
drop function if exists public.debt_notice_send(text[], uuid[], text[], text, uuid[], uuid);
drop function if exists public.debt_notice_preview(text[], uuid[], text[], text);
drop function if exists public.debt_notice_check(text[], text);
drop function if exists public.debt_notice_plan(uuid, text[], uuid[], text[], text);
drop function if exists public.debt_notice_line(text, text, text, date, numeric, numeric, numeric, text);
drop function if exists public.debt_notice_money(numeric, text);
delete from public.debt_reminders where month is null;
alter table public.debt_reminders drop constraint if exists debt_reminders_scope_check;
alter table public.debt_reminders drop column if exists kinds;
alter table public.debt_reminders alter column month set not null;
alter table public.debt_reminder_recipients drop column if exists debt_keys;
commit;
