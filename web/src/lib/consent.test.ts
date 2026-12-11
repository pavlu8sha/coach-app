import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { CONSENT, CONSENT_VERSIONS, type RuleBlock } from './consent';
import { preferredLang } from './telegram';
import Privacy from '../screens/Privacy';

// Английский текст согласия (0281): перевод русского без изменений по смыслу и своя версия у каждого языка.
const setLang = (code?: string) => {
  (window as unknown as { Telegram?: unknown }).Telegram = code === undefined ? undefined : { WebApp: { initData: 'x', initDataUnsafe: { user: { language_code: code } } } };
};
const allText = (lang: 'ru' | 'en') => {
  const c = CONSENT[lang];
  const blocks = c.sections.flatMap(s => [s.h, ...s.blocks.flatMap((b: RuleBlock) => (typeof b === 'string' ? [b] : b))]);
  return [c.heading, c.title, ...c.intro, ...blocks, c.checkbox, ...c.agree].join('\n');
};

afterEach(() => { cleanup(); setLang(undefined); });

describe('текст согласия: русский и английский', () => {
  it('у каждого языка своя версия, обе новые (миграция 0281)', () => {
    expect(CONSENT.ru.version).toBe('lawyer-2026-11-v2');
    expect(CONSENT.en.version).toBe('lawyer-2026-11-v2-en');
    expect(CONSENT_VERSIONS).toEqual({ ru: CONSENT.ru.version, en: CONSENT.en.version });
  });

  it('английский текст отдельный: нет кириллицы', () => {
    expect(CONSENT.en).not.toBe(CONSENT.ru);
    expect(allText('en')).not.toMatch(/[\u0400-\u04FF]/);
  });

  it('в русском тексте нет буквы «е с точками»', () => {
    expect(allText('ru')).not.toMatch(/[\u0401\u0451]/);
  });

  it('перевод повторяет структуру: те же разделы, абзацы, списки и число пунктов', () => {
    const shape = (lang: 'ru' | 'en') => CONSENT[lang].sections.map(s => s.blocks.map(b => (typeof b === 'string' ? 'p' : `ul${b.length}`)).join(','));
    expect(shape('en')).toEqual(shape('ru'));
    expect(CONSENT.en.intro.length).toBe(CONSENT.ru.intro.length);
    expect(CONSENT.en.sections.map(s => s.h.split('.')[0])).toEqual(CONSENT.ru.sections.map(s => s.h.split('.')[0]));
  });

  it('контакты клуба совпадают в обоих языках', () => {
    for (const k of ['@fc_kickstart_tbs', '+995 599 85 78 25', 'fc.kickstart.tbs@gmail.com', 'Parfenov-Broytman Mika, U10-A']) {
      expect(allText('ru')).toContain(k);
      expect(allText('en')).toContain(k);
    }
  });

  it('вне Telegram (язык неизвестен): русский, как остальной интерфейс', () => {
    setLang(undefined);
    expect(preferredLang()).toBe('ru');
    (window as unknown as { Telegram?: unknown }).Telegram = { WebApp: { initData: '', initDataUnsafe: {} } };
    expect(preferredLang()).toBe('ru');
  });

  it('язык Telegram не ru: английский; ru-*: русский', () => {
    setLang('en');
    expect(preferredLang()).toBe('en');
    setLang('de');
    expect(preferredLang()).toBe('en');
    setLang('ru');
    expect(preferredLang()).toBe('ru');
  });

  it('экран правил на английском при языке Telegram en: заголовок, текст и версия', () => {
    setLang('en');
    render(createElement(Privacy, { onBack: () => {} }));
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeInTheDocument();
    expect(screen.getByText('13. Confirmation of consent')).toBeInTheDocument();
    expect(screen.getByText('lawyer-2026-11-v2-en')).toBeInTheDocument();
    expect(screen.queryByText(/Политика конфиденциальности/)).toBeNull();
  });

  it('экран правил на русском при языке Telegram ru', () => {
    setLang('ru');
    render(createElement(Privacy, { onBack: () => {} }));
    expect(screen.getByRole('heading', { level: 1, name: 'Политика конфиденциальности' })).toBeInTheDocument();
    expect(screen.getByText('lawyer-2026-11-v2')).toBeInTheDocument();
  });
});

describe('privacy.html совпадает с версиями приложения (Т4)', () => {
  it('русский раздел v2 без «е с точками» и английский раздел v2-en', async () => {
    // @ts-expect-error в проекте нет типов node; vitest читает файл напрямую
    const { readFileSync } = await import('node:fs');
    const html = readFileSync('public/privacy.html', 'utf8');
    expect(html).toContain('<section lang="ru">');
    expect(html).toContain('<section lang="en">');
    expect(html).toContain('<p class="muted">lawyer-2026-11-v2</p>');
    expect(html).toContain('<p class="muted">lawyer-2026-11-v2-en</p>');
    expect(html).not.toContain('lawyer-2026-11-v1');
    expect(html).not.toMatch(/[\u0401\u0451]/);
    for (const s of CONSENT.en.sections) expect(html).toContain(`<h3>${s.h.replace(/&/g, '&amp;')}</h3>`);
  });
});
