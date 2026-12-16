-- После возврата клиента. Очередь и её функции остаются без изменений.
begin;
drop function public.notification_journal_page(date,date,text,text,uuid,boolean,text,jsonb,integer);
drop function public.notification_journal_detail(uuid);
drop function notification_journal.clean(text), notification_journal.reason(text);
drop schema notification_journal;
commit;
