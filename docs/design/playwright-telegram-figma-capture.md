# Захват экранов Coach App из Telegram Web в Figma через Playwright

Инструкция фиксирует рабочий способ открыть Coach App в Telegram Web под нужной ролью и передать DOM экрана в Figma для дальнейшей UX/UI-работы.

> Это локальный инструмент для дизайнерского захвата интерфейса. Он не меняет приложение, базу данных или пользовательские данные. Вход в Telegram выполняет владелец аккаунта самостоятельно на своём компьютере.

## 1. Что понадобится

- Windows / macOS / Linux с установленным Node.js.
- Google Chrome.
- Доступ к Telegram Web и Coach App.
- Доступ к целевому Figma-файлу и возможность создать новый capture через интеграцию Figma.
- Аккаунт Telegram с нужной ролью: администратор, тренер или родитель.

## 2. Первичная установка (один раз)

Откройте CMD / Terminal и выполните:

```bash
mkdir coach-app-figma-capture
cd coach-app-figma-capture
npm init -y
npm install playwright
npx playwright install chromium
```

В этой процедуре использовался Node.js v24.21.0 и npm 11.19.0. Playwright запускал установленный Google Chrome через `channel: 'chrome'`.

## 3. Как устроен вход в приложение

1. Playwright запускает отдельный постоянный профиль Chrome в папке `telegram-profile`.
2. Открывается Telegram Web: `https://web.telegram.org/`.
3. Пользователь самостоятельно проходит авторизацию в Telegram, если это необходимо.
4. Пользователь открывает бота `@kicksapp`, запускает Coach App и переходит к нужному экрану.
5. Coach App отображается внутри iframe Telegram Web. Поэтому искать приложение только среди вкладок браузера нельзя — нужно проверять также фреймы каждой вкладки.
6. В нашем окружении хост приложения оказался `coach-app-84b.pages.dev` (обратите внимание на `84b`, а не `84`). При изменении домена приложения значение нужно обновить.

## 4. Диагностика вкладок и iframe

Если Playwright не находит приложение, сначала выведите только безопасные сведения о вкладках и фреймах — не печатайте полные URL фреймов: Telegram Mini App URL может содержать параметры авторизации.

Пример безопасной диагностики:

```js
for (const p of context.pages()) {
  console.log('Вкладка:', new URL(p.url()).origin);
  for (const frame of p.frames()) {
    try {
      console.log('Frame origin:', new URL(frame.url()).origin);
    } catch {
      console.log('Frame origin: недоступен');
    }
  }
}
```

В успешной диагностике было обнаружено:
- вкладка Telegram Web на домене `web.telegram.org`;
- второй фрейм с origin `https://coach-app-84b.pages.dev`.

Не публикуйте полный URL Mini App, query string, Telegram WebApp init data, cookies, localStorage, токены, QR-коды авторизации или содержимое профиля.

## 5. Рабочий шаблон запуска Chrome и поиска приложения

Создайте файл `capture.js` в папке проекта. Перед запуском задайте точный hostname приложения. Код ниже только открывает Telegram и находит iframe; он не отправляет данные в Figma.

```js
const { chromium } = require('playwright');
const readline = require('readline/promises');
const path = require('path');

const APP_HOST = 'coach-app-84b.pages.dev';

(async () => {
  const context = await chromium.launchPersistentContext(
    path.join(__dirname, 'telegram-profile'),
    {
      channel: 'chrome',
      headless: false,
      viewport: { width: 1440, height: 1000 },
      deviceScaleFactor: 1
    }
  );

  const page = context.pages()[0] || await context.newPage();

  await page.goto('https://web.telegram.org/', {
    waitUntil: 'domcontentloaded'
  });

  console.log('Войдите в Telegram, откройте @kicksapp и Coach App.');
  console.log('Перейдите на нужный экран и нажмите Enter здесь.');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  await rl.question('Готово? Нажмите Enter...');
  rl.close();

  const matches = [];

  for (const p of context.pages()) {
    for (const frame of p.frames()) {
      try {
        if (new URL(frame.url()).hostname === APP_HOST) {
          matches.push(frame);
        }
      } catch {
        // Пропускаем фреймы с некорректным URL.
      }
    }
  }

  console.log('Найдено фреймов Coach App:', matches.length);

  if (matches.length !== 1) {
    console.log('Захват не выполнялся. Проверьте роль, экран и hostname.');
  } else {
    console.log('Coach App найден. Можно переходить к шагу 6.');
  }

  const finish = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  await finish.question('Нажмите Enter для закрытия Chrome...');
  finish.close();

  await context.close();
})().catch(error => {
  console.error('Ошибка:', error.message);
  process.exitCode = 1;
});
```

Запуск:

```bash
node capture.js
```

### Важные особенности

- `launchPersistentContext` сохраняет Telegram-сессию в локальной папке `telegram-profile`; не удаляйте эту папку, если хотите сохранить авторизацию.
- Не передавайте папку профиля, cookies или данные сессии другим людям и не добавляйте их в Git.
- Не переключайте Telegram-аккаунт во время захвата: навигация может уничтожить execution context iframe.
- Если найдено 0 фреймов — сначала проверьте, что Mini App действительно открыт, и сравните hostname через безопасную диагностику.
- Если найдено больше одного экземпляра — остановите процесс и выберите правильный экран, не делайте захват наугад.

## 6. Передача экрана в Figma

Для фактического захвата используется официальный Figma HTML-to-Design capture script. Вызов capture требует уникальных параметров, которые выдаёт интеграция Figma для конкретной операции:

- `CAPTURE_ID` — одноразовый идентификатор захвата;
- `PROMPT_ID` — идентификатор соответствующего запроса;
- `ENDPOINT` — адрес отправки, сформированный интеграцией.

Эти значения нельзя придумывать, повторно использовать после успешной отправки или хранить в репозитории. Для каждой новой операции создавайте новый capture через доступный Figma workflow и используйте выданные им значения.

Общая последовательность:

1. Создать новый capture для существующего Figma-файла через Figma-интеграцию.
2. Запустить Playwright и вручную войти в Telegram под нужной ролью.
3. Открыть нужный экран Coach App и дождаться его полной загрузки.
4. Найти iframe по точному hostname приложения.
5. Загрузить официальный скрипт Figma HTML-to-Design capture с `https://mcp.figma.com/mcp/html-to-design/capture.js`.
6. Выполнить его в контексте найденного iframe и вызвать `window.figma.captureForDesign({ captureId, endpoint, selector: 'body' })` с актуальными значениями capture.
7. Проверить ответ операции и убедиться, что новый фрейм появился в целевом Figma-файле.

В предыдущем успешном процессе для корректной работы скрипта захвата в iframe применялся маршрут Playwright, удаляющий заголовки Content Security Policy из полученных ответов. Использовать это только для локального захвата в доверенном окружении; не переносить такой обход в production-код приложения.

Пример настройки маршрута (только если она действительно требуется в текущем окружении):

```js
await context.route('**/*', async route => {
  try {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers['content-security-policy'];
    delete headers['content-security-policy-report-only'];
    await route.fulfill({ response, headers });
  } catch {
    await route.continue();
  }
});
```

Не выводите в консоль полный результат, если он содержит приватные параметры или URL с init data. Для отчёта достаточно статуса выполнения и факта появления фрейма в Figma.

## 7. Какие экраны захватывать

Захватывать роли отдельно, не меняя аккаунт посреди одного захвата:

- Администратор — административные разделы и рабочие операции.
- Тренер — группы, посещаемость, матчи и расписание.
- Родитель — ребёнок, календарь, матчи и платежи.

Сначала завершаем захват одной роли, затем закрываем браузер и запускаем новый процесс для следующей роли. На текущем этапе в Figma собираем десктопные экраны; мобильный захват планируется отдельным проходом.

## 8. Ограничения и безопасность

- Захват предназначен для UX/UI-инвентаризации и не является автоматизированным тестированием бизнес-логики.
- Размер viewport в текущем шаблоне — 1440×1000. Он задаёт десктопный контекст захвата, но не доказывает корректность адаптивной версии.
- Playwright не должен записывать пароли, Telegram init data, cookies, токены или полные Mini App URL в логи.
- Не сохраняйте `telegram-profile/`, `.env`, capture IDs и приватные данные в репозитории.
- Не запускайте повторно уже использованный capture ID: создайте новый через Figma.
- Не изменяйте исходные фреймы Figma при инвентаризации; новые варианты размещайте отдельно.
- Не используйте скрипт для массовых действий, платежей, изменения посещаемости или любых операций с данными клуба.

## 9. Устранение типовых проблем

| Симптом | Причина / действие |
|---|---|
| `Coach App не найден` | Приложение находится в iframe, а не отдельной вкладке; проверьте все frames и точный hostname. |
| Найдено 0 фреймов | Mini App не открыт, загрузка не завершена или hostname изменился. |
| Найдено несколько фреймов | Остановить захват и проверить, какой экземпляр соответствует нужному экрану. |
| `Execution context was destroyed` | Во время выполнения произошла навигация/перезагрузка iframe. Не переключайте аккаунт; откройте экран заново и получите новый capture ID, если предыдущий уже был отправлен. |
| Figma не принимает захват | Проверьте, что capture ID и prompt ID выданы для текущего запроса и ещё не использовались. |
| Лимит Figma MCP | Сохраните локальный доступ к приложению; продолжите работу после восстановления лимита или доступным способом, не создавая дубликаты и не повторяя использованный capture. |

## 10. Итог рабочего процесса

```text
Node.js + Playwright
        ↓
Persistent Chrome profile
        ↓
Telegram Web — ручная авторизация
        ↓
@kicksapp → Coach App
        ↓
Нужный экран и роль
        ↓
Поиск iframe по hostname
        ↓
Figma HTML-to-Design capture
        ↓
Новый фрейм в существующем Figma-файле
```

Эта инструкция описывает фактически опробованный способ входа и захвата. Она не является частью runtime приложения и не требует изменений в Coach App.
