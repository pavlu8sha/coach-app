-- Удаление просроченных видео домашних заданий (0398), раз в час. Выполняет ВЛАДЕЛЕЦ в SQL Editor после развёртывания homework-video.
-- Без этого расписания обещанный родителям срок хранения не соблюдается: включать раздел для семей только после него.
-- Замените <NOTIFY_SECRET> на секрет функций (тот же, что у tg-notify). Нужны расширения pg_cron и pg_net (уже включены для tg-notify).
select cron.schedule('homework-purge', '17 * * * *', $$
  select net.http_post(
    url := 'https://ypxbwhjsqkrciozdhajf.supabase.co/functions/v1/homework-video',
    headers := '{"Content-Type": "application/json", "x-notify-secret": "<NOTIFY_SECRET>"}'::jsonb,
    body := '{"action": "purge"}'::jsonb);
$$);
-- Проверка: сколько файлов просрочено больше двух часов (должно быть 0):
-- select count(*) from public.homework_submissions where file_deleted_at is null and purge_after < now() - interval '2 hours';
-- Остановить: select cron.unschedule('homework-purge');
