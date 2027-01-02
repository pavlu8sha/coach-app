# Что настроить заново, если проект Supabase потерян

Копия возвращает данные, но не настройки. Здесь список того, чего нет ни в копиях Supabase, ни в копии на компьютере владельца. **Значения секретов сюда не писать**: только имена и где их взять.

Когда нужен: проект удалён или недоступен, и копия поднята в новом проекте. Для одной испорченной таблицы этот план не нужен, см. `db/ops/BACKUP.md`, раздел 6.

Полного прогона этого плана ещё не было.

## 1. Edge Functions

Код в репозитории, `supabase/functions/`. Команды деплоя: `docs/RUNBOOK.md`, раздел 4, с адресом (`--project-ref`) **нового** проекта.

| Функция | Для чего |
|---|---|
| `tg-auth` | вход в мини-приложение |
| `tg-login` | вход из браузера |
| `tg-notify` | отправка уведомлений |
| `tg-bot` | ответы бота |
| `club-export` | выгрузка данных клуба |
| `attendance-draft-key` | ключ черновика отметок, только с проверкой JWT и доступа к занятию. Оставить `VITE_ATTENDANCE_DRAFTS` выключенным до проверки восстановления |
| `camp-docs` | PDF документов сборов, команда в `supabase/functions/camp-docs/README.md` |
| `homework-video` | видео домашних заданий, команда в `supabase/functions/homework-video/README.md` |

## 2. Секреты и переменные функций

| Имя | Откуда взять |
|---|---|
| `TELEGRAM_BOT_TOKEN` | @BotFather, бот Kickstart |
| `TELEGRAM_BOT_USERNAME` | имя бота Kickstart |
| `TELEGRAM_WEBHOOK_SECRET` | придумать новую строку, та же при `setWebhook` |
| `TELEGRAM_SHARED_BOT_TOKEN` | @BotFather, общий бот остальных клубов |
| `TELEGRAM_SHARED_BOT_USERNAME` | имя общего бота |
| `TELEGRAM_SHARED_WEBHOOK_SECRET` | придумать новую строку, та же при `setWebhook` общего бота |
| `NOTIFY_SECRET` | придумать новую строку, та же в расписании `tg-notify` |
| `ALLOWED_ORIGIN` | адрес сайта, необязательно |
| `ATTENDANCE_DRAFT_SECRET` | отдельный серверный секрет из 32 случайных байт в hex. Для восстановления действующих черновиков нужен прежний секрет из защищенного хранилища. При замене старые черновики станут недоступны после перезапуска |
| `MINI_APP_URL` | адрес мини-приложения, необязательно |
| `LEADS_ENABLED` | выключатель, повторить прежнее значение |
| `TRIAL_REMINDER_SWEEP_ENABLED` | выключатель, повторить прежнее значение |

Тонкие настройки, обычно не заданы: `NOTIFY_BATCH_BUDGET_MS`, `NOTIFY_RENEW_TIMEOUT_MS`, `TELEGRAM_API_BASE`, `TELEGRAM_TIMEOUT_MS`. Supabase подставляет сам: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.

Какие из них заданы сейчас, видно в Supabase → Edge Functions → Secrets (имена без значений). Значения выключателей стоит заранее записать у себя.

## 3. Сайт (Cloudflare Pages → Settings → Variables)

`VITE_SUPABASE_URL` и `VITE_SUPABASE_PUBLISHABLE_KEY` от нового проекта, `VITE_TG_BOT_USERNAME` прежний. После смены нужна новая сборка сайта.

## 4. Расписания (`pg_cron`)

Включить расширения `pg_cron` и `pg_net`. При восстановлении копии Supabase в новый проект задания уже будут, но три из них обращаются к старому проекту: их снять и создать заново с новым адресом.

| Задание | Откуда |
|---|---|
| `tg-notify` | `docs/NOTIFICATIONS.md`; **заменить адрес проекта** и подставить `NOTIFY_SECRET` |
| `club-export-cleanup` | `db/ops/club_export_cron.sql`; **заменить адрес проекта** |
| `homework-purge` | `db/ops/homework_purge_cron.sql`; **заменить адрес проекта** и подставить `NOTIFY_SECRET` |
| `eq-digest` | `db/ops/equipment_digest_cron.sql` |
| `ind-autocreate` | `db/ops/ind_autocreate_cron.sql` |
| `match-rsvp-auto-reminders` | `db/ops/match_rsvp_cron.sql` |
| `subscription-month-auto` | `db/ops/subscription_month_cron.sql` |
| `coach-marks-remind` | команда `cron.schedule` в `db/migrations/0452_coach_notify.sql` |
| `booking-weekend-remind` | команда `cron.schedule` в `db/migrations/0464_weekend_places_reminder.sql` |

## 5. Боты Telegram

Webhook каждого бота указывает на адрес старого проекта: задать заново (`supabase/functions/tg-bot/README.md`, для второго бота `docs/SECOND_CLUB_LAUNCH_RUNBOOK.md`).

## 6. Порядок

1. Поднять копию и сверить данные (`db/ops/BACKUP.md`, разделы 6 и 10).
2. Задать секреты, развернуть функции.
3. Переключить сайт на новый проект.
4. Войти новым аккаунтом, проверить логи `tg-auth` на 200.
5. Переключить webhook ботов.
6. Последними включить расписания, начиная с `tg-notify`. До этого посмотреть очередь `notifications`: старые сообщения могут уйти повторно.
