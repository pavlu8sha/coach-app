# Запуск второго клуба: пошаговая инструкция (#1236)

Одна база на все клубы. `@kicksapp` остаётся ботом Kickstart, все остальные клубы работают в одном общем боте. Делать строго по порядку: каждый шаг опирается на предыдущий. Токены и секреты в чат не присылать.

## 1. Код и база
1. Слить общий PR второго клуба при зелёных проверках.
2. Сразу после слияния применить миграции в Supabase → SQL Editor: сначала свежий `db/ops/preflight.sql` из `master`, затем по возрастанию номеров все строки `NOT_APPLIED` по 0387 включительно (0385, 0386 и 0390–0392 от других PR могут уже стоять, порядок с ними не мешает). Пока 0359 не применена, экран «О клубе» показывает «Не удалось загрузить контакты клуба», а согласие при привязке ребёнка дать нельзя, поэтому откладывать нельзя.
3. Снова запустить preflight: 0359–0363, 0367, 0368, 0376–0384 и 0387 должны быть `APPLIED`.
4. Проверить Kickstart в приложении: «О клубе», «Отметки», «Оплаты», «Ещё → Настройки клуба → Паспорт клуба» (бот `kicksapp`).

Миграция 0381 один раз записывает клуб Kickstart всем пользователям, у которых он не указан. Поэтому 0381 применяется **до** создания второго клуба.

## 2. Общий бот
1. @BotFather → `/newbot`: нейтральное имя, например «Football Club App», и адрес на `bot`. Токен сохранить у себя.
2. @BotFather → `/mybots` → новый бот → Bot Settings → Configure Mini App → включить, адрес `https://coach-app-84b.pages.dev/`. Без этого ссылка-приглашение не откроет приложение.
3. Там же Menu Button: тот же адрес.
4. Секреты (PowerShell; `<…>` заменить):
   ```powershell
   npx.cmd supabase@latest secrets set TELEGRAM_BOT_USERNAME=kicksapp --project-ref ypxbwhjsqkrciozdhajf
   npx.cmd supabase@latest secrets set TELEGRAM_SHARED_BOT_USERNAME=<имя_общего_бота> --project-ref ypxbwhjsqkrciozdhajf
   npx.cmd supabase@latest secrets set TELEGRAM_SHARED_BOT_TOKEN=<токен> --project-ref ypxbwhjsqkrciozdhajf
   npx.cmd supabase@latest secrets set TELEGRAM_SHARED_WEBHOOK_SECRET=<случайная строка> --project-ref ypxbwhjsqkrciozdhajf
   ```
5. Развернуть функции из `master` (`git switch master`, `git pull`) четырьмя командами из `docs/RUNBOOK.md`, раздел 4: `tg-auth`, `tg-login`, `tg-notify`, `tg-bot`.
6. Привязать webhook **общего** бота (у `@kicksapp` ничего не менять):
   ```powershell
   $t = Read-Host "Токен ОБЩЕГО бота"; $s = Read-Host "TELEGRAM_SHARED_WEBHOOK_SECRET"
   Invoke-RestMethod "https://api.telegram.org/bot$t/setWebhook" -Method Post -ContentType 'application/json' -Body (@{ url = 'https://ypxbwhjsqkrciozdhajf.supabase.co/functions/v1/tg-bot'; secret_token = $s; allowed_updates = @('message','callback_query') } | ConvertTo-Json)
   ```
7. Обязательно: войти в `@kicksapp` аккаунтом, которого ещё нет в базе. Должен открыться выбор роли, в логах `tg-auth` ответ 200. Если нет, **дальше не идти** и написать разработчику.

## 3. Клуб и администратор
Файл `db/ops/second-club-create.sql`, SQL Editor, по одному шагу:
1. Клубы сейчас: одна строка, Kickstart, бот `kicksapp`, `people_without_club` = 0.
2. Создать клуб: ответ содержит ссылку-приглашение `https://t.me/<бот>?startapp=club_<код>`.
3. Добавить группы: в приложении экрана создания групп нет.
4. Будущий администратор открывает ссылку-приглашение и входит. Его аккаунт Telegram **не должен быть в Kickstart**: один аккаунт относится к одному клубу. Аккаунт Павла поэтому не подойдёт, нужен другой.
5. Выдать права по `telegram_id` из шага 4. Администратор закрывает и снова открывает приложение.

## 4. Что новый администратор делает в приложении до приглашения родителей
1. «Настройки клуба → Паспорт клуба»: чат администратора, канал, филиалы. Чат попадает в текст согласия родителей.
2. «Реквизиты и правила оплаты»: форма пустая, данных Kickstart в ней нет.
3. Цены, расписание групп, игроки, тренеры.
4. Прочитать «Политику конфиденциальности»: это шаблон с названием клуба на основе текста Kickstart. Юрист его для другого клуба не проверял.

## 5. Проверка изоляции (5 минут)
- Администратор нового клуба не видит игроков, групп, оплат и матчей Kickstart; администратор Kickstart не видит новый клуб.
- Общий бот без приглашения показывает «Откройте приглашение клуба».
- Тренировка нового клуба: отметки сохраняются.

## Если что-то пошло не так
- Не входят в `@kicksapp`: проверить `TELEGRAM_BOT_USERNAME=kicksapp` и поле бота в паспорте; откат функции по `docs/RUNBOOK.md`, раздел 4.
- Общий бот нужно выключить: `npx.cmd supabase@latest secrets unset TELEGRAM_SHARED_BOT_TOKEN --project-ref ypxbwhjsqkrciozdhajf` и развернуть `tg-auth`, `tg-notify`, `tg-bot`. Kickstart продолжит работать.
- Созданный клуб из базы не удалять без разработчика.

## Чего пока нет
Один аккаунт в двух клубах, вход второго клуба из браузера, экран создания клуба и групп, импорт игроков второго клуба. Название и значок установленного сайта («KickStart») общие.
