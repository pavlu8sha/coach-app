import { act, fireEvent, render, screen } from '@testing-library/react';
// @ts-expect-error в проекте нет типов node; vitest читает файлы напрямую
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { useConfirm, type ConfirmRequest } from './ConfirmSheet';

function Probe({ onResult, req }: { onResult: (ok: boolean) => void; req?: Partial<ConfirmRequest> }) {
  const { ask, dialog } = useConfirm();
  return (
    <>
      <button type="button" onClick={() => void ask({ title: 'Записать платеж?', lines: [['Сумма', '50 ₾'], ['Игрок', null]], confirmLabel: 'Записать', ...req }).then(onResult)}>открыть</button>
      {dialog}
    </>
  );
}

describe('окно подтверждения', () => {
  it('подтверждение возвращает true и показывает только заполненные строки', async () => {
    let result: boolean | null = null;
    render(<Probe onResult={ok => { result = ok; }} />);
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    const dialog = await screen.findByRole('dialog', { name: 'Записать платеж?' });
    expect(dialog).toHaveTextContent('50 ₾');
    expect(dialog).not.toHaveTextContent('Игрок');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Записать' })); });
    expect(result).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('«Отмена», Esc и фон возвращают false без записи', async () => {
    const results: boolean[] = [];
    render(<Probe onResult={ok => { results.push(ok); }} />);
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    await screen.findByRole('dialog');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Отмена' })); });
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    await screen.findByRole('dialog');
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    await screen.findByRole('dialog');
    await act(async () => { fireEvent.click(screen.getByRole('dialog')); });
    expect(results).toEqual([false, false, false]);
  });

  it('пока окно открыто, страница под ним не прокручивается', async () => {
    render(<Probe onResult={() => {}} />);
    expect(document.body.style.overflow).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    await screen.findByRole('dialog');
    expect(document.body.style.overflow).toBe('hidden');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Отмена' })); });
    expect(document.body.style.overflow).toBe('');
  });

  it('окно выносится в body и фиксирует страницу (iOS-вебвью игнорирует overflow на body)', async () => {
    const { container } = render(<Probe onResult={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.parentElement).toBe(document.body);
    expect(container.contains(dialog)).toBe(false);
    expect(document.body.style.position).toBe('fixed');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Отмена' })); });
    expect(document.body.style.position).toBe('');
    expect(document.body.style.top).toBe('');
  });

  it('заголовок — настоящий заголовок, диалог связан с ним через aria-labelledby (#718, A1/C3)', async () => {
    render(<Probe onResult={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    const dialog = await screen.findByRole('dialog', { name: 'Записать платеж?' });
    const heading = screen.getByRole('heading', { name: 'Записать платеж?' });
    expect(heading.className).toContain('ks-confirm-title');
    expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(dialog.hasAttribute('aria-label')).toBe(false);
  });

  it('опасное действие: тематическая кнопка без фиксированного цвета, фокус на «Отмена»', async () => {
    const results: boolean[] = [];
    render(<Probe onResult={ok => { results.push(ok); }} req={{ danger: true, confirmLabel: 'Отменить платеж' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    await screen.findByRole('dialog');
    const danger = screen.getByRole('button', { name: 'Отменить платеж' });
    expect(danger.className).toContain('ks-confirm-danger');
    expect(danger.getAttribute('style') ?? '').not.toContain('background');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Отмена' }));
    await act(async () => { fireEvent.click(danger); });
    expect(results).toEqual([true]);
  });

  it('безопасное подтверждение не получает опасный класс', async () => {
    render(<Probe onResult={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    await screen.findByRole('dialog');
    expect(screen.getByRole('button', { name: 'Записать' }).className).not.toContain('danger');
  });
});

// Токены: контраст текста на опасной кнопке ≥ 4,5:1 в обеих темах (стили vitest не считает, поэтому читаем сами файлы)
describe('опасная кнопка: токены и контраст', () => {
  const tokens: string = readFileSync('src/ui/tokens.css', 'utf8');
  const kit: string = readFileSync('src/ui/kit.css', 'utf8');
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const val = (block: string, name: string) => new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block)?.[1] ?? '';
  const light = tokens.slice(0, tokens.indexOf('@media'));
  const dark = tokens.slice(tokens.indexOf(":root[data-theme='dark']"));
  const auto = tokens.slice(tokens.indexOf('@media'), tokens.indexOf(":root[data-theme='dark']"));
  it('утвержденные значения токенов закреплены', () => {
    expect(val(light, '--ks-danger')).toBe('#c0392b');
    expect(val(light, '--ks-on-danger')).toBe('#ffffff');
    for (const b of [dark, auto]) { expect(val(b, '--ks-danger')).toBe('#f0866f'); expect(val(b, '--ks-on-danger')).toBe('#0b1020'); }
  });
  it('отступ заголовка не перекрывается `.ks-card h2`', () => {
    expect(kit).toMatch(/\.ks-card h2\.ks-confirm-title[^{]*\{[^}]*margin: 0 0 8px/);
  });
  it('светлая тема', () => { expect(ratio(val(light, '--ks-danger'), val(light, '--ks-on-danger'))).toBeGreaterThanOrEqual(4.5); });
  it('темная тема (явная и по системе)', () => {
    expect(ratio(val(dark, '--ks-danger'), val(dark, '--ks-on-danger'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(val(auto, '--ks-danger'), val(auto, '--ks-on-danger'))).toBeGreaterThanOrEqual(4.5);
  });
  it('кнопка и заголовок используют токены, глобальный h3 не тронут', () => {
    expect(kit).toMatch(/\.ks-btn\.ks-confirm-danger\s*\{[^}]*var\(--ks-danger\)[^}]*var\(--ks-on-danger\)/);
    expect(kit).toMatch(/\.ks-confirm-title\s*\{[^}]*font-size: 18px[^}]*text-transform: none/);
    expect(readFileSync('src/styles.css', 'utf8')).toContain('h3 { font-size: 0.8rem; letter-spacing: 0.06em; text-transform: uppercase;');
  });
});
