-- Напоминание о конце дистанционной подписки (0423), раз в день в 10:00 по Тбилиси. Выполняет ВЛАДЕЛЕЦ в SQL Editor после миграции 0423.
-- Функция ставит сообщения в общую очередь Telegram; одному периоду напоминание приходит один раз.
select cron.schedule('remote-remind', '0 6 * * *', $$ select public.remote_remind_ending() $$);
-- Остановить: select cron.unschedule('remote-remind');
