// #1345: ширина «Был / Не был» в админской карточке доп. тренировки совпадает с общими отметками («Занятия»).
// jsdom не считает размеры, поэтому реальную разметку обоих экранов со стилями приложения один раз открывает установленный Chrome
// (на GitHub он есть в образе, отдельной зависимости нет). Каждое сочетание ширины, темы и языка измеряется в своем iframe.
// @ts-expect-error node в тестах без типов
import { execFileSync } from 'node:child_process';
// @ts-expect-error node в тестах без типов
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
// @ts-expect-error node в тестах без типов
import { tmpdir } from 'node:os';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import Extra from './Extra';
import Sessions from './Sessions';

const env: Record<string, string | undefined> = (globalThis as any).process.env;
const chrome = [env.CHROME_BIN, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].find(bin => {
  try { return Boolean(bin && execFileSync(bin, ['--version'], { stdio: 'pipe' })); } catch { return false; }
});

const LANGS = ['ru', 'en'] as const;
const THEMES = ['light', 'dark'] as const;
/** Ширина экрана → ширина кнопки эталона из #1345. */
const WIDTHS = [[320, 130], [360, 150], [380, 160], [390, 90]] as const;
const PLAYERS = [{ id: 'p1', full_name: 'Иванов Петр' }, { id: 'p2', full_name: 'Сидоров Ян' }];

async function markup(lang: (typeof LANGS)[number]) {
  setLangForTests(lang);
  try {
    fake.db.weekly_schedule = [1, 2, 3, 4, 5, 6, 7].map(w => ({ group_id: 'g1', weekday: w, starts_at: '18:00:00', location: 'Стадион', kind: 'Групповая' }));
    fake.db.players = PLAYERS.map(p => ({ ...p, group_id: 'g1', status: 'active' }));
    fake.db.sessions = [];
    fake.db.attendance = [];
    const common = render(<Sessions groups={[{ id: 'g1', name: 'U9' }]} />);
    await screen.findByText('Сидоров Ян');
    const reference = common.container.innerHTML;
    cleanup();

    fake.db.extra_bookings = PLAYERS.map((p, i) => ({ session_id: 'e1', player_id: p.id, paid: false, attended: i ? true : null, paid_amount: null, method: null, players: { full_name: p.full_name } }));
    fake.db.extra_sessions = [{ id: 'e1', starts_on: '2099-01-10', amount: 20, place: 'Зал', extra_bookings: fake.db.extra_bookings }];
    const admin = render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    await screen.findByRole('group', { name: /: Сидоров Ян$/ });
    const card = admin.container.innerHTML;
    cleanup();
    return { reference, card };
  } finally { setLangForTests('ru'); }
}

type Size = { width: number; height: number };
function measure(frames: { key: string; width: number; html: string }[]): Record<string, Size[]> {
  const dir: string = mkdtempSync(`${tmpdir()}/ks-width-`);
  try {
    const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    writeFileSync(`${dir}/index.html`, `<!doctype html><meta charset="utf-8">${
      frames.map(f => `<iframe data-key="${f.key}" style="display:block;border:0;width:${f.width}px;height:4000px" srcdoc="${attr(f.html)}"></iframe>`).join('')
    }<pre id="out"></pre><script>addEventListener('load', () => {
      const out = {};
      for (const f of document.querySelectorAll('iframe')) out[f.dataset.key] = [...f.contentDocument.querySelectorAll('.ks-coach-attendance-actions .mk')]
        .map(b => { const r = b.getBoundingClientRect(); return { width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 }; });
      document.getElementById('out').textContent = 'SIZES' + JSON.stringify(out) + 'END';
    });</script>`);
    const dom: string = execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars', '--no-first-run',
      `--user-data-dir=${dir}/profile`, '--virtual-time-budget=5000', '--dump-dom', `file://${dir}/index.html`], { encoding: 'utf8', stdio: 'pipe', timeout: 45_000, maxBuffer: 64 * 1024 * 1024 });
    const found = dom.match(/<pre id="out">SIZES(.*?)END<\/pre>/s);
    if (!found) throw new Error('Chrome не вернул размеры');
    return JSON.parse(found[1]);
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

it('на GitHub браузер для проверки ширины есть, она не пропускается молча', () => {
  if (env.CI) expect(chrome).toBeTruthy();
});

it.skipIf(!chrome)('#1345: кнопки в карточке доп. тренировки той же ширины, что в общих отметках, 320–390 px', async () => {
  const css = [...(readFileSync('src/main.tsx', 'utf8') as string).matchAll(/^import '\.\/(.+\.css)';/gm)].map(m => readFileSync(`src/${m[1]}`, 'utf8')).join('\n');
  expect(css).toContain('.ks-coach-attendance-actions');
  const page = (theme: string, body: string, extraCss = '') => `<!doctype html><html data-theme="${theme}"><head><meta charset="utf-8"><style>${css}\n${extraCss}</style></head><body><main class="page">${body}</main></body></html>`;
  // Контроль: та же карточка без поправки #1345. Если бы проверка не видела разницу, она бы ничего не ловила.
  const withoutFix = '.ks-mark.ks-mark-inline > .ks-coach-attendance-actions { margin-inline: 0 !important; } @media (max-width: 380px) { .ks-mark.ks-mark-inline > .ks-coach-attendance-actions { flex-basis: 100% !important; } }';
  const frames: Parameters<typeof measure>[0] = [];
  for (const lang of LANGS) {
    const { reference, card } = await markup(lang);
    for (const theme of THEMES) for (const [width] of WIDTHS) {
      const key = `${lang}-${theme}-${width}`;
      frames.push({ key: `${key}-reference`, width, html: page(theme, reference) }, { key: `${key}-card`, width, html: page(theme, card) });
      if (lang === 'ru' && theme === 'light') frames.push({ key: `${key}-control`, width, html: page(theme, card, withoutFix) });
    }
  }
  const sizes = measure(frames);
  const four = (width: number) => Array.from({ length: 4 }, () => ({ width, height: 44 })); // двое игроков по две кнопки
  for (const lang of LANGS) for (const theme of THEMES) for (const [width, expected] of WIDTHS) {
    const key = `${lang}-${theme}-${width}`;
    expect(sizes[`${key}-reference`], `${key}: общие отметки`).toEqual(four(expected));
    expect(sizes[`${key}-card`], `${key}: карточка доп. тренировки`).toEqual(four(expected));
  }
  for (const [width, expected] of WIDTHS) expect(sizes[`ru-light-${width}-control`], `${width}: без поправки`).toEqual(four(width <= 380 ? expected - 4 : expected));
}, 60_000);
