// @ts-expect-error node:fs в тестах без типов node
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clubPaint, clubTheme, clubColorError, contrast, standardTheme, type ClubTokens } from './clubTheme';
import { applyTelegramTheme, setClubColor } from './telegram-theme';

// Условия: docs/CLUB_THEME_ACCEPTANCE.md
const modes = ['light', 'dark'] as const;
const TG = { light: ['#ffffff', '#efeff4', '#f1f1f1'], dark: ['#000000', '#17212b', '#212121', '#1c1c1d', '#18222d', '#232e3c'] };
const root = document.documentElement;
const css = (f: string): string => readFileSync(`src/${f}`, 'utf8');
type W = { Telegram?: unknown };

/** Все пары «текст — фон», которые обязаны читаться. */
const pairs = (t: ClubTokens, mode: 'light' | 'dark'): [string, string, string, number][] => [
  ...[t.bg, t.surface, t['primary-subtle'], ...TG[mode]].map(g => ['ссылка', t.primary, g, 4.5] as [string, string, string, number]),
  ['надпись на кнопке', t['on-fill'], t.fill, 4.5],
  ['надпись на градиенте', t['on-fill'], t['fill-2'], 4.5],
  ['надпись на основном', t['on-primary'], t.primary, 4.5],
  ['текст', t.text, t.bg, 7],
  ['серый текст на фоне', t['text-muted'], t.bg, 4.5],
  ['серый текст на карточке', t['text-muted'], t.surface, 4.5],
  ['рамка поля', t['border-strong'], t.surface, 3],
  ...(mode === 'dark' ? [['заливка на карточке', t.fill, t.surface, 3] as [string, string, string, number]] : []),
];

describe('Расчет оттенков (Ц2–Ц8, Ц11)', () => {
  it('Ц5: все цвета сетки читаются в обеих темах', () => {
    const bad: string[] = [];
    let checked = 0;
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
      const seed = `#${[r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')}`;
      if (clubColorError(seed)) continue;
      checked += 1;
      for (const m of modes) for (const [name, a, c, min] of pairs(clubTheme(seed, m), m)) {
        if (contrast(a, c) < min) bad.push(`${seed} ${m} ${name} ${contrast(a, c).toFixed(2)}`);
      }
    }
    expect(checked).toBeGreaterThan(190);
    expect(bad).toEqual([]);
  });

  it('Ц2: в светлой теме заливка ровно цвет клуба, надпись белая или темная', () => {
    expect(clubTheme('#ffd100', 'light').fill).toBe('#ffd100');
    expect(clubTheme('#ffd100', 'light')['on-fill']).not.toBe('#ffffff');
    expect(clubTheme('#c8102e', 'light').fill).toBe('#c8102e');
    expect(clubTheme('#c8102e', 'light')['on-fill']).toBe('#ffffff');
  });

  it('Ц4: черный клуб дает серые фоны без оттенка', () => {
    const { bg } = clubTheme('#1a1a1a', 'light');
    expect(bg.slice(1, 3)).toBe(bg.slice(3, 5));
    expect(bg.slice(3, 5)).toBe(bg.slice(5, 7));
  });

  it('Ц7: цвета статусов расчет не трогает', () => {
    for (const m of modes) expect(Object.keys(clubTheme('#c8102e', m)).filter(k => /success|warning|danger/.test(k))).toEqual([]);
  });

  it('Ц8: ссылка красного клуба далека от цвета долга', () => {
    expect(contrast(clubTheme('#c8102e', 'light').primary, '#c0392b')).toBeGreaterThan(1.8);
    expect(contrast(clubTheme('#c8102e', 'dark').primary, '#f0866f')).toBeGreaterThan(1.3);
  });

  it('Ц11: почти белый и неверный код не принимаются', () => {
    expect(clubColorError('#ffffff')).toBe('light');
    expect(clubColorError('#fffbe6')).toBe('light');
    for (const v of ['', 'red', '#fff', '#12345g', '25335a', '#25335a;']) expect(clubColorError(v)).toBe('format');
    expect(clubColorError('#FFD100')).toBeNull();
  });
});

describe('Краски карточки и обложки (Ц20, Ц21)', () => {
  const inks = ['#12306a', '#0a1d46', '#050f2a', '#142546ed', 'rgba(120,175,255,0.55)', 'rgba(205,220,250,0.92)'];
  it('Ц20: без цвета клуба и с неверным кодом краски прежние', () => {
    for (const c of [null, undefined, 'red', '#ffffff']) expect(inks.map(clubPaint(c))).toEqual(inks);
  });

  it('прозрачность сохраняется, формат верный', () => {
    const p = clubPaint('#c8102e');
    expect(p('#142546ed')).toMatch(/^#[0-9a-f]{6}ed$/);
    expect(p('rgba(120,175,255,0.55)')).toMatch(/^rgba\(\d+,\d+,\d+,0\.55\)$/);
    expect(p('#12306a')).not.toBe('#12306a');
  });

  it('белый текст читается на фоне карточки и обложки любого цвета сетки, QR темный на белом', () => {
    const bad: string[] = [];
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
      const seed = `#${[r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')}`;
      if (clubColorError(seed)) continue;
      const p = clubPaint(seed);
      for (const ink of ['#12306a', '#0a1d46', '#050f2a', '#142546', '#11203a', '#0c1939', '#34457a', '#141c33']) if (contrast(p(ink), '#ffffff') < 7) bad.push(`${seed} ${ink}`);
    }
    expect(bad).toEqual([]);
  });

  it('черный клуб: краски серые', () => {
    const x = clubPaint('#1a1a1a')('#12306a');
    expect(x.slice(1, 3)).toBe(x.slice(3, 5));
    expect(x.slice(3, 5)).toBe(x.slice(5, 7));
  });
});

describe('Применение цвета (Ц1–Ц4)', () => {
  beforeEach(() => { root.removeAttribute('style'); localStorage.clear(); });
  afterEach(() => {
    setClubColor(null);
    delete (window as unknown as W).Telegram;
    root.removeAttribute('style');
    root.removeAttribute('data-theme');
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('Ц1: без цвета клуба на странице нет ни одной переменной поверх стилей', () => {
    applyTelegramTheme('hybrid');
    expect(root.getAttribute('style') ?? '').toBe('');
  });

  it('цвет ставится и полностью снимается', () => {
    localStorage.setItem('ks-theme', 'light');
    setClubColor('#00843d');
    expect(root.style.getPropertyValue('--ks-fill')).toBe('#00843d');
    expect(root.style.getPropertyValue('--ks-primary')).toBe(clubTheme('#00843d', 'light').primary);
    setClubColor(null);
    expect(root.getAttribute('style') ?? '').toBe('');
  });

  it('неверный цвет не ломает экран: остается стандартная тема', () => {
    setClubColor('javascript:1');
    expect(root.getAttribute('style') ?? '').toBe('');
  });

  it('смена темы пересчитывает оттенки', () => {
    localStorage.setItem('ks-theme', 'light');
    setClubColor('#25335a');
    const light = root.style.getPropertyValue('--ks-primary');
    localStorage.setItem('ks-theme', 'dark');
    applyTelegramTheme('hybrid');
    expect(root.style.getPropertyValue('--ks-primary')).toBe(clubTheme('#25335a', 'dark').primary);
    expect(root.style.getPropertyValue('--ks-primary')).not.toBe(light);
  });

  it('в браузере «Авто» следует за темой устройства', () => {
    let dark = false;
    const cbs: (() => void)[] = [];
    vi.stubGlobal('matchMedia', () => ({ get matches() { return dark; }, addEventListener: (_: string, cb: () => void) => { cbs.push(cb); } }));
    setClubColor('#00843d');
    expect(root.style.getPropertyValue('--ks-bg')).toBe(clubTheme('#00843d', 'light').bg);
    dark = true;
    cbs.forEach(cb => cb());
    expect(root.style.getPropertyValue('--ks-bg')).toBe(clubTheme('#00843d', 'dark').bg);
  });

  it('Ц4: в Telegram фон и карточки из темы Telegram, основной цвет клуба', () => {
    (window as unknown as W).Telegram = { WebApp: { initData: 'x', colorScheme: 'dark', themeParams: { bg_color: '#17212b', secondary_bg_color: '#0e1621' } } };
    setClubColor('#c8102e');
    expect(root.style.getPropertyValue('--ks-bg')).toBe('#0e1621');
    expect(root.style.getPropertyValue('--ks-surface')).toBe('#17212b');
    expect(root.style.getPropertyValue('--ks-fill')).toBe(clubTheme('#c8102e', 'dark').fill);
    setClubColor(null);
    expect(root.style.getPropertyValue('--ks-bg')).toBe('#0e1621');
    expect(root.style.getPropertyValue('--ks-fill')).toBe('');
  });
});

describe('Стили (Ц1, Ц2, Ц6)', () => {
  it('Ц1: заливка по умолчанию равна прежнему основному цвету', () => {
    const t = css('ui/tokens.css');
    expect(t).toContain('--ks-fill: var(--ks-primary);');
    expect(t).toContain('--ks-on-fill: var(--ks-on-primary);');
    expect(t).toContain('--ks-fill-2: color-mix(in srgb, var(--ks-primary) 62%, #000);');
    expect(t).toContain('--ks-knob: #fff;');
  });

  it('стандартная тема предпросмотра совпадает с tokens.css', () => {
    const t = css('ui/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const light = t.slice(0, t.indexOf('@media'));
    const dark = t.slice(t.indexOf(":root[data-theme='dark']"));
    for (const [mode, block] of [['light', light], ['dark', dark]] as const) {
      const s = standardTheme(mode);
      for (const n of ['bg', 'surface', 'text', 'text-muted', 'border', 'border-strong', 'primary-subtle', 'neutral-fill', 'neutral-strong', 'primary', 'on-primary'] as const) {
        const hex = block.match(new RegExp(`--ks-${n}:\\s*(#[0-9a-f]+)`, 'i'))?.[1].toLowerCase();
        expect(hex?.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3'), `${mode} ${n}`).toBe(s[n]);
      }
    }
  });

  it('Ц2: надпись на заливке клуба всегда --ks-on-fill, и наоборот', () => {
    const rules = (css('ui/kit.css') + css('styles.css')).replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{[^{}]*\}/g) ?? [];
    const filled = rules.filter(r => /background: var\(--ks-fill\)/.test(r));
    expect(filled.length).toBeGreaterThanOrEqual(9);
    for (const r of filled) expect(r, r).toContain('color: var(--ks-on-fill)');
    for (const r of rules.filter(x => /[; ]color: var\(--(ks-on-primary|accent-fg)\)/.test(x))) expect(r, r).toMatch(/background: var\(--(ks-primary|accent)\)/);
  });
});
