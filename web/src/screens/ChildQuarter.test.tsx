// Итоги за 3 месяца (0397), экран родителя и вход с главной. Условия: docs/CHILD_QUARTER_ACCEPTANCE.md.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasQuarterData, quarterAlt, quarterFacts, renderQuarterPng, wrapText, type QuarterSummary } from '../lib/quarterCard';
import { clubBrand } from '../lib/playerCard';
import { backStack } from '../nav';
import { fake } from '../test/fakeSupabase';
import ChildQuarter from './ChildQuarter';
import Home from './Home';
import { defaultNoteQuarter, endedQuarters, noteQuarters, quarterLabel, quarterShort } from '../lib/quarter';

const sum = (x: Partial<QuarterSummary> = {}): QuarterSummary => ({ first_name: 'Марк', group_name: 'U10-A', trainings: 11, matches: 3, note: 'Стал смелее играть.', note_group: 'U10-A', ...x });
const kid = (id: string, name: string) => ({ player_id: id, user_id: 'u', consent_revoked_at: null, players: { id, full_name: name, groups: { name: 'U10-A' } } });
const last = '2027-04';
/** Середина июля 2027: закончились два периода. */
const at = (iso: string) => vi.setSystemTime(new Date(iso));

const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? (t: string) => ({ width: t.length * 20 }) : k === 'createLinearGradient' ? () => ({ addColorStop: () => {} }) : () => {}), set: () => true });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2027-07-15T12:00:00+04:00');
  fake.rpc.child_quarter_summary = () => [sum()];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((cb: (b: Blob | null) => void) => cb(new Blob(['x'], { type: 'image/png' }))) as never);
  vi.stubGlobal('Image', class { onload: (() => void) | null = null; onerror: (() => void) | null = null; width = 10; height = 10; set src(_v: string) { queueMicrotask(() => this.onerror?.()); } });
  URL.createObjectURL = vi.fn(() => 'blob:quarter');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('периоды', () => {
  it('ИТ-01, ИТ-02, ИТ-04: только с 2027 года, до четырех закончившихся', () => {
    expect(endedQuarters('2026-12-31')).toEqual([]);
    expect(endedQuarters('2027-03-31')).toEqual([]);
    expect(endedQuarters('2027-04-01')).toEqual(['2027-01']);
    expect(endedQuarters('2028-12-31')).toEqual(['2028-07', '2028-04', '2028-01', '2027-10']);
  });
  it('ИТ-06, ИТ-07: за что пишет тренер и что открыто по умолчанию', () => {
    expect(noteQuarters('2026-12-31')).toEqual([]);
    expect(noteQuarters('2027-01-01')).toEqual(['2027-01']);
    expect(defaultNoteQuarter('2027-01-01')).toBe('2027-01');
    expect(noteQuarters('2027-04-01')).toEqual(['2027-01', '2027-04']);
    expect(defaultNoteQuarter('2027-04-30')).toBe('2027-01');
    expect(defaultNoteQuarter('2027-05-01')).toBe('2027-04');
  });
  it('подписи', () => {
    expect(quarterLabel('2027-10')).toBe('октябрь–декабрь 2027');
    expect(quarterShort('2027-04')).toBe('апр–июн');
  });
});

describe('данные периода', () => {
  it('ИТ-03: нули не показываются, формы слов верные', () => {
    expect(quarterFacts(sum({ trainings: 0, matches: 0 }))).toEqual([]);
    expect(quarterFacts(sum({ trainings: 21, matches: 2 }))).toEqual([{ value: 21, label: 'тренировка' }, { value: 2, label: 'матча' }]);
    expect(hasQuarterData(sum({ trainings: 0, matches: 0, note: null }))).toBe(false);
    expect(hasQuarterData(sum({ trainings: 0, matches: 0 }))).toBe(true);
  });
  it('ИТ-09: описание картинки повторяет ее текст', () => {
    expect(quarterAlt(sum({ note_group: null }), '2027-01')).toBe('Марк, январь–март 2027. 11 тренировок. 3 матча. Тренер: Стал смелее играть.');
  });
  it('Ц23: картинка берет тон цвета клуба, без него прежние краски', async () => {
    const stops: string[] = [];
    const rec = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 20 }) : k === 'createLinearGradient' ? () => ({ addColorStop: (_n: number, c: string) => stops.push(c) }) : () => {}), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => rec) as never);
    await renderQuarterPng(sum(), '2027-01');
    expect(stops).toEqual(['#12306a', '#0a1d46', '#050f2a']);
    stops.length = 0;
    await renderQuarterPng(sum(), '2027-01', '#c8102e');
    expect(stops).toHaveLength(3);
    for (const c of stops) expect(parseInt(c.slice(1, 3), 16)).toBeGreaterThan(parseInt(c.slice(5, 7), 16)); // красный, не синий
  });
  it.each([[undefined, ['KICKSTART', 'FC KICKSTART'], true], [clubBrand('Академия Б'), ['АКАДЕМИЯ Б'], false]] as const)('Ц23: название и знак своего клуба %#', async (brand, names, mark) => {
    const texts: string[] = [];
    const images: string[] = [];
    vi.stubGlobal('Image', class { onerror: (() => void) | null = null; set src(v: string) { images.push(v); queueMicrotask(() => this.onerror?.()); } });
    const rec = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 20 }) : k === 'fillText' ? (t: string) => texts.push(t) : k === 'createLinearGradient' ? () => ({ addColorStop: () => {} }) : () => {}), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => rec) as never);
    await renderQuarterPng(sum(), '2027-01', null, brand);
    const all = `${texts.join('|')}|${texts.join('')}`; // нижняя подпись рисуется по буквам
    for (const n of names) expect(all).toContain(n);
    expect(all.includes('KICKSTART')).toBe(mark);
    expect(images.includes('/card-mark-white.png')).toBe(mark);
  });
  it('ИТ-11: перенос строк, длинное слово делится', () => {
    const w = (t: string) => t.length;
    expect(wrapText('один два три', 8, w)).toEqual(['один два', 'три']);
    expect(wrapText('а суперпупер б', 5, w)).toEqual(['а', 'супер', 'пупер', 'б']);
    expect(wrapText('', 5, w)).toEqual([]);
  });
});

describe('экран «Итоги за 3 месяца»', () => {
  it('ИТ-03, ИТ-05: числа и слово тренера, без голов и сравнений', async () => {
    render(<ChildQuarter playerId="p1" onBack={() => {}} />);
    expect(await screen.findByText('Стал смелее играть.')).toBeInTheDocument();
    expect(screen.getByText('11')).toBeInTheDocument();
    expect(screen.getByText('тренировок')).toBeInTheDocument();
    expect(screen.getByText('Тренер U10-A')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/гол|мест|балл|оцен/i);
    expect(fake.rpcCalls('child_quarter_summary')[0]).toEqual({ p_player: 'p1', p_quarter: `${last}-01` });
  });

  it('ИТ-04: переключение периода, пустой объяснен; ИТ-10: поздний ответ прежнего периода не показан', async () => {
    let release: (v: unknown) => void = () => {};
    const prev = '2027-01';
    fake.rpc.child_quarter_summary = (a: { p_quarter: string }) => (a.p_quarter === `${last}-01` ? new Promise(r => { release = r; }) : [sum({ trainings: 0, matches: 0, note: null })]);
    render(<ChildQuarter playerId="p1" onBack={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: quarterShort(prev) }));
    expect(await screen.findByText('За эти 3 месяца отметок нет')).toBeInTheDocument();
    await act(async () => { release([sum()]); });
    expect(screen.queryByText('Стал смелее играть.')).toBeNull();
  });

  it('ИТ-10: ошибка с повтором', async () => {
    fake.rpc.child_quarter_summary = () => ({ error: { code: 'PGRST202', message: 'missing' } });
    render(<ChildQuarter playerId="p1" onBack={() => {}} />);
    expect(await screen.findByText(/миграция 0397/)).toBeInTheDocument();
    fake.rpc.child_quarter_summary = () => [sum()];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Стал смелее играть.')).toBeInTheDocument();
  });

  it('ИТ-09: картинка внутри приложения, системная «Назад» закрывает ее', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    render(<ChildQuarter playerId="p1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Картинка для семьи' }));
    expect(await screen.findByRole('img')).toHaveAttribute('src', 'blob:quarter');
    expect(screen.getByText(/удерживайте ее/)).toBeInTheDocument();
    expect(click).not.toHaveBeenCalled();
    act(() => { backStack().invoke(); });
    expect(await screen.findByRole('button', { name: 'Картинка для семьи' })).toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:quarter');
  });

  it('ИТ-09: «Поделиться» отдает файл, отмена не ошибка', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('x', 'AbortError'));
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share, canShare: () => true }));
    render(<ChildQuarter playerId="p1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Картинка для семьи' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Поделиться' }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0][0].files[0].type).toBe('image/png');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ИТ-09: сбой картинки виден, повтор работает', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementationOnce(((cb: (b: Blob | null) => void) => cb(null)) as never);
    render(<ChildQuarter playerId="p1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Картинка для семьи' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось создать картинку');
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('img')).toBeInTheDocument();
  });
});

describe('вход с главной родителя', () => {
  it('ИТ-02: кнопка только у ребенка с данными, открывает итоги, системная «Назад» возвращает', async () => {
    fake.db.player_guardians = [kid('p1', 'Марк Тест'), kid('p2', 'Аня Тест')];
    fake.rpc.child_quarter_summary = (a: { p_player: string }) => [a.p_player === 'p1' ? sum() : sum({ trainings: 0, matches: 0, note: null })];
    render(<Home />);
    const btn = await screen.findByRole('button', { name: `Итоги: ${quarterLabel(last)}, Марк Тест` });
    expect(screen.queryByRole('button', { name: `Итоги: ${quarterLabel(last)}, Аня Тест` })).toBeNull();
    fireEvent.click(btn);
    expect(await screen.findByText('Стал смелее играть.')).toBeInTheDocument();
  });

  it('ИТ-10: без миграции главная работает как раньше', async () => {
    fake.db.player_guardians = [kid('p1', 'Марк Тест')];
    fake.rpc.child_quarter_summary = () => ({ error: { code: 'PGRST202', message: 'missing' } });
    render(<Home />);
    expect(await screen.findByRole('button', { name: 'Профиль игрока: Марк Тест' })).toBeInTheDocument();
    expect(screen.queryByText(/Итоги:/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ИТ-02: до 1 апреля 2027 кнопки нет и запросов за итогами нет', async () => {
    at('2027-03-31T23:30:00+04:00');
    fake.db.player_guardians = [kid('p1', 'Марк Тест')];
    render(<Home />);
    expect(await screen.findByRole('button', { name: 'Профиль игрока: Марк Тест' })).toBeInTheDocument();
    expect(screen.queryByText(/Итоги:/)).toBeNull();
    expect(fake.rpcCalls('child_quarter_summary')).toEqual([]);
  });

  it('ИТ-04: пока период один, переключателя нет', async () => {
    at('2027-04-01T00:30:00+04:00');
    render(<ChildQuarter playerId="p1" onBack={() => {}} />);
    expect(await screen.findByText('январь–март 2027 · U10-A')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'янв–мар' })).toBeNull();
  });
});
