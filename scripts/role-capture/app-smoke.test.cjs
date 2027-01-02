const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { buildFixture, serveFixture } = require('./app-smoke-build.cjs');

let browser, dir, host;
before(async () => {
  const executablePath = process.env.CHROME_BIN;
  assert.ok(executablePath && path.isAbsolute(executablePath), 'Set CHROME_BIN to the preinstalled Chrome/Chromium executable; no browser download is performed');
  await fs.access(executablePath, constants.X_OK);
  dir = await buildFixture();
  host = await serveFixture(dir);
  browser = await chromium.launch({ executablePath, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
});
after(async () => {
  try { await browser?.close(); }
  finally { try { await host?.close(); } finally { if (dir) await fs.rm(dir, { recursive: true, force: true }); } }
});

const labels = {
  ru: { nav: 'Разделы', more: 'Еще', trialDecision: 'После пробной ждут решения', requests: 'Заявки', requestStage: 'Этап заявки', oneRequest: 'Найдено заявок: 1', equipmentReady: 'Экипировка готова к выдаче', birthdays: 'Дни рождения на неделю', oneBirthday: 'Игроков с днем рождения: 1', sevenDays: '· 7 дней', oneReady: 'Заказов к выдаче: 1', findPlayer: 'Найти игрока', numberHint: 'Подставить номер 77 из другого заказа игрока', failed: 'Уведомления не дошли', journal: 'Журнал уведомлений', loadError: 'Не удалось загрузить журнал', retry: 'Повторить загрузку', period: 'Последние 7 дней', stateFailed: 'Ошибка', all: 'Все', back: 'Назад', profile: 'Профиль', equipment: 'Экипировка', order: 'Заказать экипировку', form: 'Новый заказ', child: 'Ребенок', item: 'Позиция 1', catalog: 'Каталог: Позиция 1', size: 'Размер 1', qty: 'Количество 1', increase: 'Увеличить количество', add: 'Добавить в заказ', review: 'Оформить заказ', confirmation: 'Подтверждение', confirm: 'Подтвердить' },
  en: { nav: 'Sections', more: 'More', trialDecision: 'Awaiting decision after trial', requests: 'Requests', requestStage: 'Request stage', oneRequest: 'Matching requests: 1', equipmentReady: 'Equipment ready for pickup', birthdays: 'Upcoming birthdays', oneBirthday: 'Players with birthdays: 1', sevenDays: '· 7 days', oneReady: 'Orders ready for pickup: 1', findPlayer: 'Find a player', numberHint: "Use number 77 from the player's other order", failed: 'Notifications not delivered', journal: 'Notification journal', loadError: "Couldn't load the log", retry: 'Retry loading', period: 'Last 7 days', stateFailed: 'Error', all: 'All', back: 'Back', profile: 'Profile', equipment: 'Equipment', order: 'Order equipment', form: 'New order', child: 'Child', item: 'Item 1', catalog: 'Catalog: Item 1', size: 'Size 1', qty: 'Quantity 1', increase: 'Increase quantity', add: 'Add to order', review: 'Place order', confirmation: 'Confirmation', confirm: 'Confirm' },
};
const configs = [
  { lang: 'ru', width: 320, theme: 'light', native: false },
  { lang: 'ru', width: 390, theme: 'dark', native: true },
  { lang: 'en', width: 320, theme: 'dark', native: false },
  { lang: 'en', width: 390, theme: 'light', native: true },
];
const coachLabels = {
  ru: { tabs: ['Отметки', 'Матчи', 'Посещаемость', 'Группа', 'Еще'], group: 'Группа', profile: 'Мой профиль', groups: 'Мои группы', log: 'Учет', mine: 'Мои', emptyLog: 'За этот месяц записей нет', earnings: 'Мой заработок' },
  en: { tabs: ['Roll call', 'Matches', 'Attendance', 'Group', 'More'], group: 'Group', profile: 'My profile', groups: 'My groups', log: 'Log', mine: 'Mine', emptyLog: 'No records for this month', earnings: 'My earnings' },
};
const rolling = { from_day: null, to_day: null, p_state: 'failed', p_kind: null, recipient_id: null, old_only: false, p_cursor: null };
const noticeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const kit = 'Synthetic kit A';
const childA = 'synthetic-child-a', childB = 'synthetic-child-b';
const exact = (name) => ({ name, exact: true });
async function shown(locator) { await locator.waitFor({ state: 'visible' }); }
async function absent(locator) { await locator.waitFor({ state: 'hidden' }); }
async function rpc(page, name) { return page.evaluate(n => window.__coachBrowserSmoke.rpcCalls(n), name); }
async function layout(page, config, anchor) {
  if (anchor) { await shown(anchor); await anchor.scrollIntoViewIfNeeded(); }
  const metrics = await page.evaluate(() => ({ inner: innerWidth, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, theme: document.documentElement.getAttribute('data-theme'), lang: document.documentElement.lang }));
  assert.equal(metrics.inner, config.width, 'Actual browser CSS viewport must be mobile');
  assert.equal(metrics.client, config.width);
  assert.ok(metrics.scroll <= config.width + 1, `Document has horizontal overflow: ${metrics.scroll} > ${config.width}`);
  assert.equal(metrics.theme, config.theme);
  assert.equal(metrics.lang, config.lang);
  if (anchor) {
    const box = await anchor.boundingBox();
    assert.ok(box && box.width > 0 && box.x >= -1 && box.x + box.width <= config.width + 1, 'Key visible control must fit the viewport');
  }
}
async function noWrites(page) {
  const calls = await page.evaluate(() => window.__coachBrowserSmoke.calls());
  assert.deepEqual(calls.filter(c => c.kind !== 'rpc'), [], 'No synthetic table writes');
  const reads = new Set(['notifications_failed_recent', 'notification_journal_page', 'notification_journal_detail', 'notify_prefs_get']);
  assert.deepEqual(calls.filter(c => c.kind === 'rpc' && /notification|notify|broadcast|send|enqueue|eq_parent_(create|edit|cancel)|eq_(set_order_status|issue|unissue|pay|edit|delete|cancel|restore|create|add|bundle_confirm)|payment_add|mark_attendance|trial_move|lead_set_status|auth\.verifyOtp/i.test(c.name) && !reads.has(c.name)), [], 'No order, trial, auth, payment or notification mutations');
}
async function systemBack(page, scope, t, native) {
  const visibleBack = scope.getByRole('button', exact(t.back));
  if (native) {
    // Only the mock Telegram SDK is used. Wait for the real registered handler, not a second in-app Back button.
    await page.waitForFunction(() => { const s = window.__coachBrowserSmoke.nativeStatus(); return s.visible && s.handlers === 1; });
    assert.equal(await visibleBack.count(), 0);
    await page.evaluate(() => window.__coachBrowserSmoke.nativeBack());
  } else await visibleBack.click();
}

async function scenario(config, role, run) {
  const context = await browser.newContext({ viewport: { width: config.width, height: 800 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const blocked = [], panics = [];
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === host.origin && (route.request().method() === 'GET' || route.request().method() === 'HEAD')) return route.continue();
      blocked.push(`${route.request().method()} ${url.origin}`);
      return route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', ws => { blocked.push('WebSocket blocked'); ws.close(); });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => panics.push(error.message));
    await page.goto(`${host.entry}?${new URLSearchParams({ role, lang: config.lang, theme: config.theme, native: config.native ? '1' : '0' })}`);
    await shown(page.getByRole('navigation', exact(labels[config.lang].nav)));
    await run(page, labels[config.lang]);
    await noWrites(page);
    assert.deepEqual(await page.evaluate(() => window.__coachBrowserSmoke.networkStatus()), { usernameOnlyCalls: config.native ? 1 : 0, denied: [] }, 'Exactly the synthetic username-only response is mocked; all other direct access is prohibited');
    assert.deepEqual(blocked, [], 'Unexpected network access, including any live Telegram/Supabase or non-read request, must fail the test');
    assert.deepEqual(panics, [], 'Unhandled browser page errors');
  } finally { await context.close(); }
}

for (const config of configs) {
  const suffix = `${config.lang} ${config.width}px ${config.theme} ${config.native ? 'mock Telegram' : 'browser Back'}`;
  test(`actual App admin journal recovery: ${suffix}`, { timeout: 90000 }, async () => scenario(config, 'admin', async (page, t) => {
    const nav = page.getByRole('navigation', exact(t.nav));
    await nav.getByRole('button', exact(t.more)).click();
    // New #1615 positive signal and exact list. Keep the full journal
    // recovery path below; its Back assertions still require one press.
    const pending = page.getByRole('button').filter({ hasText: t.trialDecision });
    await shown(pending);
    assert.equal(await pending.getByText('1', { exact: true }).count(), 1);
    await layout(page, config, pending);
    await pending.click();
    await shown(page.getByRole('heading', exact(t.requests)));
    await shown(page.getByText(t.oneRequest, { exact: true }));
    // Leads wraps the select and its option texts inside an implicit label.
    // Match the actual unique label/select and verify the label's own text.
    const stage = page.locator('label.field').filter({ hasText: new RegExp('^' + t.requestStage) }).locator('select');
    assert.equal(await stage.count(), 1);
    await shown(stage);
    assert.equal(await stage.evaluate(select => [...select.parentElement.childNodes]
      .filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim()), t.requestStage);
    assert.equal(await stage.inputValue(), 'present');
    await shown(page.getByText('Synthetic attended trial', { exact: true }));
    assert.equal(await page.getByText('Synthetic accepted trial', { exact: true }).count(), 0);
    await layout(page, config, stage);
    if (config.native) {
      await page.waitForFunction(() => { const s = window.__coachBrowserSmoke.nativeStatus(); return s.visible && s.handlers === 1; });
      await page.evaluate(() => window.__coachBrowserSmoke.nativeBack());
      assert.equal((await page.evaluate(() => window.__coachBrowserSmoke.nativeStatus())).presses, 1);
    } else await page.locator('button.ks-back').filter({ hasText: t.more }).click();
    await shown(page.getByRole('heading', exact(t.more)));
    await shown(pending);
    // Ready-equipment queue uses the existing Equipment and OrderView,
    // but only the exact ready row belongs in the focused read-only list.
    const ready = page.getByRole('button').filter({ hasText: t.equipmentReady });
    await shown(ready);
    assert.equal(await ready.getByText('1', { exact: true }).count(), 1);
    await layout(page, config, ready);
    const beforeEquipmentBack = config.native ? (await page.evaluate(() => window.__coachBrowserSmoke.nativeStatus())).presses : 0;
    await ready.click();
    await shown(page.getByRole('heading', exact(t.equipment)));
    await shown(page.getByText(t.oneReady, { exact: true }));
    const readyRow = page.locator('main.page button.ks-row').filter({ hasText: 'Synthetic Browser Ready' });
    assert.equal(await readyRow.count(), 1);
    assert.equal(await page.getByText('Synthetic Browser Nonready', { exact: true }).count(), 0);
    const playerSearch = page.getByLabel(t.findPlayer, { exact: true });
    assert.equal(await playerSearch.count(), 1);
    await layout(page, config, playerSearch);
    await playerSearch.fill('Browser Ready');
    await shown(readyRow);
    await layout(page, config, readyRow);
    await readyRow.click();
    const orderHeading = page.getByRole('heading', exact('Synthetic Browser Ready'));
    await shown(orderHeading);
    const hint = page.getByRole('button', exact(t.numberHint));
    await layout(page, config, hint);
    await systemBack(page, page.locator('main.page').filter({ has: orderHeading }), t, config.native);
    await shown(page.getByText(t.oneReady, { exact: true }));
    assert.equal(await playerSearch.inputValue(), 'Browser Ready');
    await shown(readyRow);
    if (config.native) {
      await page.waitForFunction(() => { const s = window.__coachBrowserSmoke.nativeStatus(); return s.visible && s.handlers === 1; });
      await page.evaluate(() => window.__coachBrowserSmoke.nativeBack());
      assert.equal((await page.evaluate(() => window.__coachBrowserSmoke.nativeStatus())).presses, beforeEquipmentBack + 2);
    } else await page.locator('button.ks-back').filter({ hasText: t.more }).click();
    await shown(page.getByRole('heading', exact(t.more)));
    await shown(ready);
    // The rolling birthday signal uses the existing Players section with a
    // transient read-only list. Check positive/negative and exact Back without
    // weakening the earlier trial, ready-equipment or journal assertions.
    const birthdays = page.getByRole('button').filter({ hasText: t.birthdays });
    await shown(birthdays);
    assert.equal(await birthdays.getByText('1', { exact: true }).count(), 1);
    await shown(birthdays.getByText(t.sevenDays, { exact: false }));
    await layout(page, config, birthdays);
    const beforeBirthdayBack = config.native ? (await page.evaluate(() => window.__coachBrowserSmoke.nativeStatus())).presses : 0;
    await birthdays.click();
    await shown(page.getByText(t.oneBirthday, { exact: true }));
    await shown(page.getByRole('heading', exact(t.birthdays)));
    const birthdayRow = page.locator('main.page div.ks-row').filter({ hasText: 'Synthetic Browser Birthday' });
    assert.equal(await birthdayRow.count(), 1);
    const birthdayDay = await page.evaluate(() => window.__coachBrowserSmoke.birthdayDay());
    await shown(birthdayRow.getByText(birthdayDay.split('-').reverse().join('.'), { exact: true }));
    assert.equal(await page.getByText('Synthetic Browser Nonbirthday', { exact: true }).count(), 0);
    assert.equal(await page.getByText('Synthetic Browser Paused Birthday', { exact: true }).count(), 0);
    assert.equal(await page.getByText('Synthetic Browser Foreign Birthday', { exact: true }).count(), 0);
    await layout(page, config, birthdayRow);
    await systemBack(page, page, t, config.native);
    if (config.native) {
      assert.equal((await page.evaluate(() => window.__coachBrowserSmoke.nativeStatus())).presses, beforeBirthdayBack + 1);
    }
    await shown(page.getByRole('heading', exact(t.more)));
    await shown(birthdays);
    const beforeJournalBack = config.native ? (await page.evaluate(() => window.__coachBrowserSmoke.nativeStatus())).presses : 0;
    const failed = page.getByRole('button').filter({ hasText: t.failed });
    await shown(failed);
    assert.equal(await failed.getByText('1', { exact: true }).count(), 1);
    await layout(page, config, failed);
    await failed.click();
    await shown(page.getByRole('heading', exact(t.journal)));
    await shown(page.getByRole('alert').filter({ hasText: t.loadError }));
    assert.equal(await page.getByText('Synthetic private diagnostic').count(), 0);
    const first = await rpc(page, 'notification_journal_page');
    // Real main runs StrictMode. Initial mount may repeat its read; every read must have the exact same rolling scope.
    assert.ok(first.length === 1 || first.length === 2);
    assert.deepEqual(first, first.map(() => rolling));
    await page.evaluate(() => window.__coachBrowserSmoke.allowJournal());
    const retry = page.getByRole('button', exact(t.retry));
    await layout(page, config, retry);
    await retry.click();
    const row = page.getByRole('button').filter({ hasText: 'Synthetic failed preview' });
    await shown(row);
    assert.deepEqual(await rpc(page, 'notification_journal_page'), [...first, rolling]);
    await shown(page.getByText(t.period, { exact: false }));
    const state = page.locator('.nj-summary button[aria-pressed="true"]');
    assert.equal(await state.count(), 1);
    assert.equal((await state.innerText()).replace(/\s+/g, ' ').trim(), '1 ' + t.stateFailed);
    await layout(page, config, row);
    await row.click();
    await shown(page.getByText('Synthetic journal detail', { exact: true }));
    assert.deepEqual(await rpc(page, 'notification_journal_detail'), [{ notification_id: noticeId }]);
    await layout(page, config, page.getByText('Synthetic journal detail', { exact: true }));
    await systemBack(page, page.locator('main.journal'), t, config.native);
    await shown(row);
    await absent(page.getByText('Synthetic journal detail', { exact: true }));
    assert.deepEqual(await rpc(page, 'notification_journal_page'), [...first, rolling]);
    // Returning from detail must leave the same rolling filter and not open a different screen.
    await shown(page.getByText(t.period, { exact: false }));
    if (config.native) assert.equal((await page.evaluate(() => window.__coachBrowserSmoke.nativeStatus())).presses, beforeJournalBack + 1);
  }));

  test(`actual App coach current capture navigation: ${suffix}`, { timeout: 90000 }, async () => scenario(config, 'coach', async (page, t) => {
    const coach = coachLabels[config.lang];
    const nav = page.getByRole('navigation', exact(t.nav));
    const buttons = nav.locator(':scope > div > button[type=button]');
    assert.deepEqual(await buttons.evaluateAll(items => items.map(item => item.getAttribute('aria-label') || item.querySelector('span').textContent.trim())), coach.tabs);
    const main = page.locator('main.page');
    // Match only the exact direct ListRow title, as the capture tool does.
    const row = title => main.locator(':scope > button.ks-row[type=button]').filter({ has: page.locator('.ks-row-main > .ks-row-title').filter({ hasText: new RegExp('^' + title + '$') }) });
    const heading = title => main.getByRole('heading', { ...exact(title), level: 1 });
    const back = async (from, to) => {
      await systemBack(page, main.filter({ has: page.getByRole('heading', { ...exact(from), level: 1 }) }), t, config.native);
      await shown(heading(to));
      assert.equal(await heading(from).count(), 0);
    };
    await nav.getByRole('button', exact(coach.group)).click();
    await shown(page.locator('main.ks-group-roster'));
    assert.equal(await nav.getByRole('button', exact(coach.group)).getAttribute('aria-current'), 'page');
    assert.equal(await page.getByRole('button', { name: new RegExp('^' + coach.profile) }).count(), 0);
    await nav.getByRole('button', exact(t.more)).click();
    await shown(heading(t.more));
    assert.equal(await nav.getByRole('button', exact(t.more)).getAttribute('aria-current'), 'page');
    const profile = row(coach.profile);
    await layout(page, config, profile);
    assert.equal(await profile.count(), 1);
    assert.equal(await row(coach.groups).count(), 0);
    await profile.click();
    await shown(heading(coach.profile));
    const groups = row(coach.groups);
    await layout(page, config, groups);
    assert.equal(await groups.count(), 1);
    await shown(groups.getByText('Synthetic Coach Group', { exact: true }));
    await groups.click();
    await shown(heading(coach.groups));
    await layout(page, config, main.getByText('Synthetic Coach Group', { exact: true }));
    assert.ok((await rpc(page, 'coach_workspace')).length >= 2);
    assert.ok((await rpc(page, 'coach_workspace')).every(args => args.p_audit === false));
    await back(coach.groups, coach.profile);
    await shown(groups);
    await back(coach.profile, t.more);
    await shown(profile);
    const log = row(coach.log);
    await layout(page, config, log);
    assert.equal(await log.count(), 1);
    assert.equal(await row(coach.earnings).count(), 0);
    await log.click();
    await shown(heading(coach.log));
    assert.equal(await main.getByRole('tab', exact(coach.mine)).getAttribute('aria-selected'), 'true');
    await shown(main.getByText(coach.emptyLog, { exact: true }));
    const history = await rpc(page, 'coach_history');
    assert.ok(history.length >= 1 && history.every(args => args.p_month === null));
    await back(coach.log, t.more);
    await shown(profile);
    if (config.native) assert.equal((await page.evaluate(() => window.__coachBrowserSmoke.nativeStatus())).presses, 3);
    const calls = await page.evaluate(() => window.__coachBrowserSmoke.calls());
    const coachMutations = new Set(['open_session', 'session_special_open', 'mark_attendance', 'training_attendance_save_batch', 'points_manual_award', 'points_manual_cancel', 'notify_pref_set', 'set_notifications', 'auth.signOut', 'save_match']);
    assert.deepEqual(calls.filter(call => coachMutations.has(call.name)), [], 'No coach operations or preference changes');
  }));

  test(`actual App parent product draft: ${suffix}`, { timeout: 90000 }, async () => scenario(config, 'parent', async (page, t) => {
    const nav = page.getByRole('navigation', exact(t.nav));
    await nav.getByRole('button', exact(t.profile)).click();
    await page.getByRole('button', { name: new RegExp('^' + t.equipment) }).click();
    await page.getByRole('button', exact(t.order)).click();
    const form = page.getByRole('form', exact(t.form));
    await shown(form);
    const child = form.getByLabel(t.child, { exact: true });
    const item = form.getByLabel(t.item, { exact: true });
    const size = form.getByLabel(t.size, { exact: true });
    const qty = form.getByLabel(t.qty, { exact: true });
    const submit = form.getByRole('button', exact(t.review));
    assert.equal(await child.inputValue(), childA);
    assert.equal(await child.locator('option').filter({ hasText: 'Synthetic Unrelated' }).count(), 0);
    assert.equal(await submit.isDisabled(), true);
    const openDetail = async () => {
      await form.getByRole('group', exact(t.catalog)).getByRole('button', { name: new RegExp(kit) }).click();
      const detail = page.getByRole('dialog', exact(kit));
      await shown(detail);
      await shown(detail.getByText('Synthetic Child A', { exact: true }));
      await layout(page, config, detail);
      return detail;
    };
    let detail = await openDetail();
    await detail.getByRole('button', exact('140')).click();
    await systemBack(page, detail, t, config.native);
    await absent(detail);
    assert.equal(await item.inputValue(), '');
    detail = await openDetail();
    await detail.getByRole('button', exact('128')).click();
    await detail.getByRole('button', exact(t.increase)).click();
    await shown(detail.getByText('250 ₾', { exact: true }));
    await detail.getByRole('button', exact(t.add)).click();
    await absent(detail);
    assert.equal(await item.inputValue(), kit);
    assert.equal(await size.inputValue(), '128');
    assert.equal(await qty.inputValue(), '2');
    await shown(form.locator('b').filter({ hasText: /^250 ₾$/ }));
    await layout(page, config, submit);
    await child.selectOption(childB);
    assert.equal(await item.inputValue(), '');
    assert.equal(await qty.inputValue(), '1');
    assert.equal(await submit.isDisabled(), true);
    await child.selectOption(childA);
    assert.equal(await item.inputValue(), kit);
    assert.equal(await size.inputValue(), '128');
    assert.equal(await qty.inputValue(), '2');
    await submit.click();
    const review = page.getByRole('dialog', exact(t.confirmation));
    await shown(review);
    const selected = review.getByRole('region', exact('Synthetic Child A'));
    await shown(selected.getByText(kit, { exact: true }));
    assert.equal(await review.getByRole('region', exact('Synthetic Child B')).count(), 0);
    assert.equal(await review.getByRole('button', exact(t.confirm)).isEnabled(), true);
    await layout(page, config, review);
    // Review has a visible cancel even in Telegram; the native mocked system Back also cancels first.
    if (config.native) {
      await page.waitForFunction(() => { const s = window.__coachBrowserSmoke.nativeStatus(); return s.visible && s.handlers === 1; });
      await page.evaluate(() => window.__coachBrowserSmoke.nativeBack());
    } else await review.getByRole('button', exact(t.back)).click();
    await absent(review);
    await shown(form);
    assert.equal(await item.inputValue(), kit);
    assert.equal(await size.inputValue(), '128');
    assert.equal(await qty.inputValue(), '2');
    if (config.native) assert.equal((await page.evaluate(() => window.__coachBrowserSmoke.nativeStatus())).presses, 2);
    assert.equal((await rpc(page, 'eq_parent_create_order')).length, 0);
    assert.equal((await rpc(page, 'eq_parent_create_batch')).length, 0);
  }));
}
