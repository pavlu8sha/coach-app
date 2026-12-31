// #718, этап C1/C2: поля legacy .field, подписи и заголовки. Стили vitest не считает: правила CSS проверяются по тексту файлов.
// @ts-expect-error в проекте нет типов node; vitest читает файлы напрямую
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const kit: string = readFileSync('src/ui/kit.css', 'utf8');
const styles: string = readFileSync('src/styles.css', 'utf8');
const src = (p: string): string => readFileSync(`src/screens/${p}`, 'utf8');
const rules = (css: string, selector: string) => css.split('\n').filter(l => l.startsWith(selector + ' {') || l.startsWith(selector + ','));

describe('C1: поля legacy .field', () => {
  const rule = styles.split('\n').find(l => l.startsWith(".field input:not([type='checkbox'])")) ?? '';
  it('однострочные input и select — 46 px; флажки, переключатели, ползунок, файл, цвет и скрытые не затронуты', () => {
    expect(rule).toContain('min-height: 46px');
    expect(rule).toContain('.field select');
    for (const t of ['checkbox', 'radio', 'hidden', 'range', 'file', 'color']) expect(rule).toContain(`:not([type='${t}'])`);
    expect(rule).not.toContain('textarea');
  });
  it('видимый фокус с клавиатуры 3 px var(--ks-primary), offset 1 px, для input, select и textarea', () => {
    const f = styles.split('\n').find(l => l.startsWith('.field input:focus-visible')) ?? '';
    expect(f).toContain('.field select:focus-visible');
    expect(f).toContain('.field textarea:focus-visible');
    expect(f).toContain('outline: 3px solid var(--ks-primary); outline-offset: 1px');
  });
  it('прежние правила legacy-полей и фокус .ks-input сохранены', () => {
    expect(styles).toContain('.field input, .field select { font-size: 1rem; padding: 12px; min-height: var(--ks-tap);');
    expect(kit).toContain('.ks-input:focus { outline: 3px solid var(--ks-primary); outline-offset: 1px; }');
  });
});

describe('C2: подписи и заголовки', () => {
  it('.ks-label определен один раз и выглядит как прежде (подпись группы: 12 px, 800, капсом)', () => {
    const l = rules(kit, '.ks-label');
    expect(l).toHaveLength(1);
    expect(l[0]).toContain('display: block');
    for (const p of ['margin: 14px 0 8px', 'font-size: 0.75rem', 'font-weight: 800', 'letter-spacing: 0.06em', 'text-transform: uppercase', 'color: var(--ks-text-muted)']) expect(l[0]).toContain(p);
    expect(kit).toContain('.ks-eq-sec .ks-label { margin: 12px 0 4px; }');
  });
  it('.ks-field-label: подпись поля, обычный регистр, 14 px, semibold, muted', () => {
    const l = rules(kit, '.ks-field-label')[0] ?? '';
    for (const p of ['font-size: 14px', 'font-weight: 600', 'text-transform: none', 'letter-spacing: 0', 'color: var(--ks-text-muted)']) expect(l).toContain(p);
  });
  it('.ks-section-title: 16 px, semibold, обычный регистр, --ks-text, отступы как у h3', () => {
    const l = rules(kit, '.ks-section-title')[0] ?? '';
    for (const p of ['font-size: 16px', 'font-weight: 600', 'text-transform: none', 'color: var(--ks-text)', 'margin: 16px 0 8px', 'line-height: 1.3']) expect(l).toContain(p);
  });
  it('глобальные h1/h2/h3 не изменены', () => {
    expect(styles).toContain('h3 { font-size: 0.8rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); margin: 16px 0 8px; }');
    expect(styles).toContain('h2 { font-size: 1.1rem; margin: 0; }');
    expect(styles).toContain('h1 { font-size: 1.5rem; margin: 0 0 12px; text-wrap: balance; }');
  });
  it('новые классы применены только к проверенным местам; остальные h3 и .ks-label не тронуты', () => {
    expect(src('AdminPrices.tsx').match(/className="ks-field-label" htmlFor/g)).toHaveLength(4);
    expect(src('AdminPrices.tsx')).not.toContain('className="ks-label"');
    const titled: Record<string, number> = { 'ClubSettings.tsx': 2, 'IndTemplates.tsx': 2, 'Extra.tsx': 6, 'Individual.tsx': 3 };
    for (const [f, n] of Object.entries(titled)) expect(src(f).match(/<h3 className="ks-section-title"(?:\s[^>]*)?>/g), f).toHaveLength(n);
    expect(src('More.tsx')).not.toContain('ks-section-title');
    expect(src('PlayerPayMode.tsx')).toContain('className="ks-label" htmlFor="pm-date"');
  });
});
