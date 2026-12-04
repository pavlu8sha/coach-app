-- Расписание ежедневной сводки о заказах экипировки (0241). Выполняет ВЛАДЕЛЕЦ в Supabase SQL Editor после миграции 0241.
-- Само по себе расписание ничего не отправляет: сводка уходит только когда включён выключатель (db/ops/equipment_digest_enable.sql).
-- Предварительно: Database → Extensions → pg_cron включён (он нужен для tg-notify).
-- 09:00 по Тбилиси = 05:00 UTC (Тбилиси UTC+4, без перехода на летнее время). Сменить время: unschedule и создать заново.
select cron.schedule('eq-digest', '0 5 * * *', $$ select public.eq_digest_run() $$);

-- Проверка: select * from cron.job where jobname = 'eq-digest';
-- Разовый запуск вручную: select public.eq_digest_run();   -- вернёт число поставленных в очередь сообщений
-- Остановить: select cron.unschedule('eq-digest');
