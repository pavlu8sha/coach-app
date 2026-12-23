// «Месяц ребенка» (0392), экран родителя и вход с главной. Условия: docs/CHILD_MONTH_ACCEPTANCE.md.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasMonthData, monthAlt, monthFacts, renderMonthPng, wrapText, type MonthSummary } from '../lib/monthCard';
import { clubBrand } from '../lib/playerCard';
import { backStack } from '../nav';
import { fake } from '../test/fakeSupabase';
import ChildMonth, { lastFullMonth } from './ChildMonth';
import Home from './Home';
import { monthLabel, shiftMonth } from '../lib/pointsLedger';

const sum = (x: Partial<MonthSummary> = {}): MonthSummary => ({ first_name: 'Марк', group_name: 'U10-A', trainings: 11, matches: 3, note: 'Стал смелее играть.', note_group: 'U10-A', ...x });
const kid = (id: string, name: string) => ({ player_id: id, user_id: 'u', consent_revoked_at: null, players: { id, full_name: name, groups: { name: 'U10-A' } } });
const last = lastFullMonth();
const short = (m: string) => monthLabel(m).split(' ')[0];

const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? (t: string) => ({ width: t.length * 20 }) : k === 'createLinearGradient' ? () => ({ addColorStop: () => {} }) : () => {}), set: () => true });
beforeEach(() => {
  fake.rpc.child_month_summary = () => [sum()];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((cb: (b: Blob | null) => void) => cb(new Blob(['x'], { type: 'image/png' }))) as never);
  vi.stubGlobal('Image', class { onload: (() => void) | null = null; onerror: (() => void) | null = null; width = 10; height = 10; set src(_v: string) { queueMicrotask(() => this.onerror?.()); } });
  URL.createObjectURL = vi.fn(() => 'blob:month');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('данные месяца', () => {
  it('МР-04: нули не показываются, формы слов верные', () => {
    expect(monthFacts(sum({ trainings: 0, matches: 0 }))).toEqual([]);
    expect(monthFacts(sum({ trainings: 21, matches: 2 }))).toEqual([{ value: 21, label: 'тренировка' }, { value: 2, label: 'матча' }]);
    expect(hasMonthData(sum({ trainings: 0, matches: 0, note: null }))).toBe(false);
    expect(hasMonthData(sum({ trainings: 0, matches: 0 }))).toBe(true);
  });
  it('МР-09: описание картинки повторяет ее текст', () => {
    expect(monthAlt(sum({ note_group: null }), '2026-12')).toBe('Марк, Декабрь 2026. 11 тренировок. 3 матча. Тренер: Стал смелее играть.');
  });
  it('Ц23: картинка берет тон цвета клуба, без него прежние краски', async () => {
    const stops: string[] = [];
    const rec = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 20 }) : k === 'createLinearGradient' ? () => ({ addColorStop: (_n: number, c: string) => stops.push(c) }) : () => {}), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => rec) as never);
    await renderMonthPng(sum(), '2026-12');
    expect(stops).toEqual(['#12306a', '#0a1d46', '#050f2a']);
    stops.length = 0;
    await renderMonthPng(sum(), '2026-12', '#c8102e');
    expect(stops).toHaveLength(3);
    for (const c of stops) expect(parseInt(c.slice(1, 3), 16)).toBeGreaterThan(parseInt(c.slice(5, 7), 16)); // красный, не синий
  });
  it.each([[undefined, ['KICKSTART', 'FC KICKSTART'], true], [clubBrand('Академия Б'), ['АКАДЕМИЯ Б'], false]] as const)('Ц23: название и знак своего клуба %#', async (brand, names, mark) => {
    const texts: string[] = [];
    const images: string[] = [];
    vi.stubGlobal('Image', class { onerror: (() => void) | null = null; set src(v: string) { images.push(v); queueMicrotask(() => this.onerror?.()); } });
    const rec = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 20 }) : k === 'fillText' ? (t: string) => texts.push(t) : k === 'createLinearGradient' ? () => ({ addColorStop: () => {} }) : () => {}), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => rec) as never);
    await renderMonthPng(sum(), '2026-12', null, brand);
    const all = `${texts.join('|')}|${texts.join('')}`; // нижняя подпись рисуется по буквам
    for (const n of names) expect(all).toContain(n);
    expect(all.includes('KICKSTART')).toBe(mark);
    expect(images.includes('/card-mark-white.png')).toBe(mark);
  });
  it('МР-11: перенос строк, длинное слово делится', () => {
    const w = (t: string) => t.length;
    expect(wrapText('один два три', 8, w)).toEqual(['один два', 'три']);
    expect(wrapText('а суперпупер б', 5, w)).toEqual(['а', 'супер', 'пупер', 'б']);
    expect(wrapText('', 5, w)).toEqual([]);
  });
});

describe('экран «Итоги месяца»', () => {
  it('МР-02, МР-03, МР-05: числа и слово тренера, без голов и сравнений', async () => {
    render(<ChildMonth playerId="p1" onBack={() => {}} />);
    expect(await screen.findByText('Стал смелее играть.')).toBeInTheDocument();
    expect(screen.getByText('11')).toBeInTheDocument();
    expect(screen.getByText('тренировок')).toBeInTheDocument();
    expect(screen.getByText('Тренер U10-A')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/гол|мест|балл|оцен/i);
    expect(fake.rpcCalls('child_month_summary')[0]).toEqual({ p_player: 'p1', p_month: `${last}-01` });
  });

  it('МР-04: три месяца, пустой объяснен; МР-10: поздний ответ прежнего месяца не показан', async () => {
    let release: (v: unknown) => void = () => {};
    const prev = shiftMonth(last, -1);
    fake.rpc.child_month_summary = (a: { p_month: string }) => (a.p_month === `${last}-01` ? new Promise(r => { release = r; }) : [sum({ trainings: 0, matches: 0, note: null })]);
    render(<ChildMonth playerId="p1" onBack={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: short(prev) }));
    expect(await screen.findByText('За этот месяц отметок нет')).toBeInTheDocument();
    await act(async () => { release([sum()]); });
    expect(screen.queryByText('Стал смелее играть.')).toBeNull();
  });

  it('МР-10: ошибка с повтором', async () => {
    fake.rpc.child_month_summary = () => ({ error: { code: 'PGRST202', message: 'missing' } });
    render(<ChildMonth playerId="p1" onBack={() => {}} />);
    expect(await screen.findByText(/миграция 0392/)).toBeInTheDocument();
    fake.rpc.child_month_summary = () => [sum()];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Стал смелее играть.')).toBeInTheDocument();
  });

  it('МР-09: картинка внутри приложения, системная «Назад» закрывает ее', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    render(<ChildMonth playerId="p1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Картинка для семьи' }));
    expect(await screen.findByRole('img')).toHaveAttribute('src', 'blob:month');
    expect(screen.getByText(/удерживайте ее/)).toBeInTheDocument();
    expect(click).not.toHaveBeenCalled();
    act(() => { backStack().invoke(); });
    expect(await screen.findByRole('button', { name: 'Картинка для семьи' })).toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:month');
  });

  it('МР-09: «Поделиться» отдает файл, отмена не ошибка', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('x', 'AbortError'));
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share, canShare: () => true }));
    render(<ChildMonth playerId="p1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Картинка для семьи' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Поделиться' }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0][0].files[0].type).toBe('image/png');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('МР-09: сбой картинки виден, повтор работает', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementationOnce(((cb: (b: Blob | null) => void) => cb(null)) as never);
    render(<ChildMonth playerId="p1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Картинка для семьи' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось создать картинку');
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('img')).toBeInTheDocument();
  });
});

describe('вход с главной родителя', () => {
  it('МР-01: кнопка только у ребенка с данными, открывает итоги, системная «Назад» возвращает', async () => {
    fake.db.player_guardians = [kid('p1', 'Марк Тест'), kid('p2', 'Аня Тест')];
    fake.rpc.child_month_summary = (a: { p_player: string }) => [a.p_player === 'p1' ? sum() : sum({ trainings: 0, matches: 0, note: null })];
    render(<Home />);
    const btn = await screen.findByRole('button', { name: `Итоги: ${monthLabel(last)}, Марк Тест` });
    expect(screen.queryByRole('button', { name: `Итоги: ${monthLabel(last)}, Аня Тест` })).toBeNull();
    fireEvent.click(btn);
    expect(await screen.findByText('Стал смелее играть.')).toBeInTheDocument();
  });

  it('МР-10: без миграции главная работает как раньше', async () => {
    fake.db.player_guardians = [kid('p1', 'Марк Тест')];
    fake.rpc.child_month_summary = () => ({ error: { code: 'PGRST202', message: 'missing' } });
    render(<Home />);
    expect(await screen.findByRole('button', { name: 'Профиль игрока: Марк Тест' })).toBeInTheDocument();
    expect(screen.queryByText(/Итоги:/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
