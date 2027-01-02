'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createInterface } = require('node:readline/promises');
const { setTimeout: sleep } = require('node:timers/promises');

// Only navigation labels from adminMenu, coachMenu and App. Never infer a route
// from an arbitrary button, a title prefix, a person or a monetary amount.
const admin = 'Отметки|Игроки|Оплаты|Матчи|Мероприятия|Запросы|Индивидуальные|Дополнительные|Расписание|Экипировка|Сборы|Фото клуба|Статьи клуба|Заявки|Статистика|Учет тренеров|Баллы игроков|Давно не были|Тренеры|Группы|Цены|Реквизиты и правила оплаты|Настройки клуба|Старт подсчета баллов|Сверка баллов|Журнал уведомлений|Меню'.split('|');
const roles = {
  admin: { hub: 'Еще', tabs: [...admin, 'Еще'], rows: [...admin, ...'Прием наличных|Передача наличных|Доступ|Поступления|Расходы|Зарплаты|Ставки|Итоги за период|Прочие поступления|Результат по направлениям|Выгрузка данных'.split('|')] },
  coach: { hub: 'Еще', tabs: ['Отметки','Матчи','Посещаемость','Группа','Еще'], rows: ['Мой профиль','Учет','Мой заработок'] },
  parent: { hub: 'Профиль', tabs: ['Ребенок','Расписание','Матчи','Оплата','Профиль'], rows: ['Мои дети','Мои данные','Экипировка','Сборы','О клубе','Новости клуба','Турниры и матчи','Материалы клуба'] },
};
const bar = 'nav.ks-bottomnav:visible > div > button[type=button]:visible';
const row = 'button.ks-row[type=button]';
const clean = s => s.trim().replace(/\s+/g,' ').replaceAll('ё','е');
const stop = code => { throw new Error(code); };
const codes = new Set(['no-frame','multiple-frames','frame-changed','role-mismatch','ambiguous','hidden','unexpected-screen','blocked','missing-menu','wrong-tab','manual-back','unavailable']);
const exact = text => new RegExp('^' + text.replaceAll('.', '\\.').replaceAll('е','[её]') + '$');

async function findApp(page, host, timeout) {
  const end = Date.now() + timeout;
  do {
    const frames = page.frames().filter(f => {
      const url = new URL(f.url() || 'about:blank');
      return f !== page.mainFrame() && url.protocol === 'https:' && url.host === host;
    });
    if (frames.length > 1) stop('multiple-frames');
    if (frames.length) return frames[0];
    await sleep(80);
  } while (Date.now() < end);
  stop('no-frame');
}

async function capture(page, { host, role, output, timeout = 10000, manualBack }) {
  if (!Object.hasOwn(roles, role)) stop('role-mismatch');
  const config = roles[role];
  const root = path.join(output, role);
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const dir = await fs.mkdtemp(path.join(root, new Date().toISOString().replaceAll(':','-') + '-'));
  const report = { role, status: 'running', screens: [], step: 'iframe' };
  const write = (file, value) => fs.writeFile(path.join(dir, file), JSON.stringify(value, null, 2), { mode: 0o600 });
  const save = () => write(role + '-screens-report.json', report);
  let changed = false, frame;
  const watch = f => { if (f === frame || f === page.mainFrame()) changed = true; };
  page.on('framenavigated', watch);
  try {
    frame = await findApp(page, host, timeout);
    const element = await frame.frameElement();
    const tabs = frame.locator(bar);
    const main = frame.locator('main:visible');
    const hub = frame.locator(role === 'admin' ? 'main.ks-menu:visible' : 'main.page:visible');
    const rows = hub.locator(role === 'admin' ? ':scope > div > p.ks-label ~ ' + row : ':scope > ' + row);
    const titles = ':scope > .ks-row-main > .ks-row-title';
    const guard = async () => {
      if (changed || frame.isDetached() || await findApp(page, host, 0) !== frame) stop('frame-changed');
      if (await frame.locator('[role=dialog]:visible,dialog[open],.ks-sheet:visible').count()) stop('blocked');
    };
    async function unique(locator) {
      const n = await locator.count();
      if (n > 1) stop('ambiguous');
      if (!n || !await locator.isVisible() || !await locator.isEnabled()) stop('hidden');
    }
    async function wait(check, code) {
      const end = Date.now() + timeout;
      do {
        await guard();
        if (await check()) return;
        await sleep(80);
      } while (Date.now() < end);
      stop(code);
    }
    const tab = title => tabs.filter({ has: frame.locator('span').filter({ hasText: exact(title) }) })
      .or(frame.locator(bar + '[aria-label="' + title + '"]'));
    const active = async title => await tab(title).getAttribute('aria-current', { timeout }) === 'page';
    const ready = async () => !await frame.locator('.ks-skel:visible,[aria-busy=true]:visible').count();
    async function shot(title, check) {
      await wait(async () => await check() && await ready(), 'unexpected-screen');
      await sleep(200);
      await guard();
      if (!await check() || !await ready()) stop('unexpected-screen');
      const png = await element.screenshot({ timeout, animations: 'disabled' });
      await guard();
      if (!await check() || !await ready()) stop('unexpected-screen');
      const file = String(report.screens.length).padStart(2,'0') + '-' + title + '.png';
      await fs.writeFile(path.join(dir, file), png, {mode:0o600});
      report.screens.push({ title, file, ...await frame.locator('body').evaluate(body => ({
        headings: body.querySelectorAll('h1,h2,h3').length,
        buttons: body.querySelectorAll('button').length, links: body.querySelectorAll('a').length,
      })) });
      await save();
    }
    report.step = 'navigation';
    await wait(async () => await tabs.count() > 0, 'unavailable');
    if (await frame.locator('nav.ks-bottomnav:visible').count() !== 1) stop('ambiguous');
    const labels = (await tabs.evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label') || n.querySelector('span')?.textContent || ''))).map(clean);
    if (!labels.includes(config.hub) || labels.some(l => !config.tabs.includes(l))) stop('role-mismatch');
    if (new Set(labels).size !== labels.length) stop('ambiguous');
    // The current coach bar is fixed, unlike the configurable administrator bar.
    if (role === 'coach' && labels.length !== config.tabs.length) stop('role-mismatch');
    report.tabs = labels;
    const backFromSection = async () => {
      await guard();
      const back = frame.locator(role === 'admin' ? 'div > button.ks-back[type=button]:visible' : 'main > button.ks-back[type=button]:visible')
        .filter({hasText:exact(role === 'admin' ? 'Еще' : 'Назад')});
      if (!await back.count() && role !== 'admin') {
        if (!manualBack) stop('manual-back');
        await manualBack();
        return;
      }
      await unique(back);
      await back.click({timeout});
    };
    const headingIs = async title => await main.locator('h1:visible').filter({ hasText: exact(title) }).count() === 1;
    const isHub = async () => await active(config.hub) && await hub.locator('h1:visible').filter({ hasText: exact(config.hub) }).count() === 1;
    for (const label of [...labels.filter(l => l !== config.hub), config.hub]) {
      report.step = label;
      await guard();
      await unique(tab(label));
      if (!await active(label)) await tab(label).click({timeout});
      await wait(() => active(label), 'wrong-tab');
      await shot(label, label === config.hub ? isHub : role === 'coach'
        ? async () => await active(label) && await headingIs(label === 'Посещаемость' ? 'Статистика' : label)
        : () => active(label));
    }
    report.step = 'menu';
    // One diagnostics object. No raw HTML, links, form values or unknown strings.
    const items = await rows.evaluateAll((nodes, allowed) => nodes.map(n => {
      const safe = s => allowed.includes(s) ? s : s ? '[hidden]' : '';
      const describe = el => ({
        tag: el.localName, role: ['button','group','region'].includes(el.role) ? el.role : null,
        ariaLabel: safe(el.getAttribute('aria-label')),
        classes: [...el.classList].filter(c => /^ks-[a-z-]+$/.test(c)),
      });
      const title = n.querySelector(':scope > .ks-row-main > .ks-row-title')?.textContent.trim() || '';
      const rect = n.getBoundingClientRect();
      return { ...describe(n), text: safe(title), visible: Boolean(rect.width && rect.height && getComputedStyle(n).visibility === 'visible'),
        disabled: n.disabled, parents: [n.parentElement,n.parentElement.parentElement].filter(Boolean).map(describe) };
    }), config.rows);
    await write('menu-diagnostics.json', { role, menu: config.hub, items });
    if (!items.length) stop('missing-menu');
    const route = title => rows.filter({has: frame.locator(titles).filter({hasText: exact(title)})});
    const planned = items.filter(i => config.rows.includes(i.text));
    if (!planned.length) stop('missing-menu');
    // CoachMore always offers profile and log. A partial menu is not a
    // complete coach capture, even when another recognized row is available.
    if (role === 'coach') {
      for (const title of ['Мой профиль', 'Учет']) {
        report.step = title;
        const count = planned.filter(item => item.text === title).length;
        if (!count) stop('missing-menu');
        if (count !== 1) stop('ambiguous');
      }
    }
    report.skipped = items.length - planned.length;
    for (const item of planned) {
      report.step = item.text;
      if (!item.visible || item.disabled) stop('hidden');
      await unique(route(item.text));
    }
    for (const { text } of planned) {
      report.step = text;
      await guard();
      if (!await isHub()) stop('missing-menu');
      await unique(route(text));
      await route(text).click({timeout});
      const destination = async () => {
        if (!await active(config.hub) || await isHub()) return false;
        if (role === 'parent' && text === 'О клубе') return await main.locator('.ks-intro:visible').count() === 1;
        if (role === 'parent' && text === 'Сборы' && await main.locator('.ks-camp-facts:visible').count() === 1) return true;
        if (text === 'Оплаты') return await frame.locator('[role=tablist][aria-label="Раздел оплат"]:visible').count() === 1;
        const heading = ({ "Новости клуба":"Новости", "Запросы":"Запросы родителей", "Статьи клуба":"Материалы клуба", "Баллы игроков":"Группа" })[text] || text;
        return await main.locator("h1:visible").filter({hasText:exact(heading)}).count() === 1;
      };
      await shot(text, destination);
      // The coach's group assignments are nested under the profile, not on the
      // roster tab. Only the exact direct navigation row may be opened.
      if (role === 'coach' && text === 'Мой профиль') {
        const profileGroups = main.locator(':scope > ' + row).filter({
          has: frame.locator(titles).filter({ hasText: exact('Мои группы') }),
        });
        if (await profileGroups.count()) {
          report.step = 'Мои группы';
          await guard();
          if (!await destination()) stop('unexpected-screen');
          await unique(profileGroups);
          await profileGroups.click({ timeout });
          await shot('Мои группы', async () => await active(config.hub) && await headingIs('Мои группы') &&
            await main.locator('p.muted:visible').filter({ hasText: /^Дата проверки ·/ }).count() === 1);
          report.step = 'back-Мои группы';
          await backFromSection();
          await wait(destination, 'unexpected-screen');
        }
      }
      report.step = 'back-' + text;
      await backFromSection();
      await wait(isHub,'missing-menu');
    }
    report.status = 'complete';
    report.step = 'done';
  } catch (e) {
    report.status = 'stopped';
    report.reason = changed || frame?.isDetached() ? 'frame-changed' : codes.has(e.message) ? e.message : e.name === 'TimeoutError' ? 'timeout' : 'unavailable';
  } finally {
    page.off('framenavigated', watch);
    await save();
  }
  return { dir, report };
}

module.exports = { capture };

async function run() {
  const role = process.argv[2];
  const host = process.argv[3] || 'coach-app-84b.pages.dev';
  if (!Object.hasOwn(roles, role) || !/^[a-z0-9.-]+\.[a-z]+$/.test(host)) {
    console.error('node capture.cjs admin|coach|parent [hostname]');
    process.exitCode = 2;
    return;
  }
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: false, channel: 'chrome' });
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto('https://web.telegram.org/', {waitUntil:'domcontentloaded'});
    await prompt.question('Войдите вручную в тестовый аккаунт, откройте Coach App на русском с ролью ' + role + '. Закройте формы и вернитесь к корневым вкладкам. Enter для захвата. ');
    const {dir,report} = await capture(page, { role, host, output: path.resolve('captures'),
      manualBack: () => prompt.question('Вернитесь на один экран кнопкой Telegram «Назад», затем Enter. ') });
    console.log(path.basename(dir), report.status, report.reason || '', report.step, report.screens.length);
    if (report.status !== 'complete') process.exitCode = 1;
  } finally {
    prompt.close();
    await browser.close();
  }
}
if (require.main === module) run().catch(() => {
  console.error('Не удалось запустить захват. Проверьте Playwright, Chrome и доступность Telegram Web.');
  process.exitCode = 1;
});
