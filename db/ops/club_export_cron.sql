-- Удаление файлов выгрузки из хранилища (0447, условие В7): раз в 10 минут. Выполнить один раз после применения 0447 и развёртывания club-export.
-- Секрет не нужен: запрос убирает только файлы старше 10 минут, данных не возвращает.
-- Требует pg_cron и pg_net (уже включены для tg-notify). Отключить: select cron.unschedule('club-export-cleanup');
select cron.schedule('club-export-cleanup', '*/10 * * * *', $$ select net.http_post(url := 'https://ypxbwhjsqkrciozdhajf.supabase.co/functions/v1/club-export', headers := '{"Content-Type":"application/json"}'::jsonb, body := '{"action":"cleanup"}'::jsonb) $$);
