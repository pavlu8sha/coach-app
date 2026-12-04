import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Equipment from './Equipment';
import EquipmentSewing, { SewingEntry, sewingCopyText } from './EquipmentSewing';

// Условия: docs/acceptance/eq-order-alerts-2026-12-04.md (Б2, Б3, Б4, Б5, Б6, Б9).
const summary = (over: Record<string, unknown> = {}) => ({
  rows: [
    { kit: 'Игровая форма', size: 'S', qty: 1, orders: 1 },
    { kit: 'Игровая форма', size: 'M', qty: 3, orders: 2 },
    { kit: 'Гамаши', size: null, qty: 2, orders: 1 },
  ],
  lines: [
    { line_id: 'l1', order_id: 'o1', player: 'Иванов Иван', group: 'U10', kit: 'Игровая форма', size: 'M', qty: 2, inscription: 'IVANOV', number: '7', source: 'parent' },
    { line_id: 'l2', order_id: 'o2', player: 'Петров Пётр', group: null, kit: 'Гамаши', size: null, qty: 2, inscription: null, number: null, source: 'admin' },
  ],
  total_qty: 6, total_orders: 2, batches: [],
  ...over,
});

beforeEach(() => { window.scrollTo = vi.fn(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('«К пошиву»', () => {
  it('показывает позиции и размеры, итог, игроков с надписью и номером', async () => {
    fake.rpc.eq_sewing_summary = () => summary();
    render(<EquipmentSewing onBack={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'К пошиву' })).toBeInTheDocument();
    expect(screen.getByText('6 шт.')).toBeInTheDocument();
    expect(screen.getByText(/ждут передачи в пошив · заказов: 2/)).toBeInTheDocument();
    expect(screen.getByText('Игровая форма')).toBeInTheDocument();
    expect(screen.getByText('без размера')).toBeInTheDocument();
    expect(screen.getByText('Иванов Иван · U10 · Игровая форма M × 2 · «IVANOV» · №7')).toBeInTheDocument();
  });

  it('пусто: «Нечего передавать в пошив», кнопок передачи нет', async () => {
    fake.rpc.eq_sewing_summary = () => summary({ rows: [], lines: [], total_qty: 0, total_orders: 0 });
    render(<EquipmentSewing onBack={() => {}} />);
    expect(await screen.findByText('Нечего передавать в пошив')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Передано в пошив' })).not.toBeInTheDocument();
  });

  it('текст для копирования: позиция — размеры, без имён детей', () => {
    const s = summary();
    expect(sewingCopyText(s.rows, s.total_qty, '2026-12-04')).toBe('К пошиву, 04.12.2026\nИгровая форма — S: 1, M: 3\nГамаши — без размера: 2\nИтого: 6 шт.');
  });

  it('«Скопировать» кладёт текст в буфер и ничего не отмечает', async () => {
    fake.rpc.eq_sewing_summary = () => summary();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<EquipmentSewing onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Скопировать' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toMatch(/^К пошиву, \d\d\.\d\d\.\d{4}\nИгровая форма — S: 1, M: 3\nГамаши — без размера: 2\nИтого: 6 шт\.$/);
    expect(await screen.findByText('Список скопирован.')).toBeInTheDocument();
    expect(fake.rpcCalls('eq_sewing_mark')).toEqual([]);
  });

  it('буфер недоступен: показывается текст для ручного копирования', async () => {
    fake.rpc.eq_sewing_summary = () => summary();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('no')) }, configurable: true });
    render(<EquipmentSewing onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Скопировать' }));
    const box = await screen.findByLabelText('Текст для копирования');
    expect(box.textContent).toContain('Гамаши — без размера: 2');
  });

  it('«Передано в пошив»: подтверждение, затем вызов с идентификаторами увиденных строк и ключом', async () => {
    let calls = 0;
    fake.rpc.eq_sewing_summary = () => (calls++ === 0 ? summary() : summary({ rows: [], lines: [], total_qty: 0, total_orders: 0 }));
    fake.rpc.eq_sewing_mark = () => ({ batch_id: 'b1', qty: 6, duplicate: false });
    render(<EquipmentSewing onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Передано в пошив' }));
    const dlg = await screen.findByRole('dialog');
    expect(fake.rpcCalls('eq_sewing_mark')).toEqual([]); // без подтверждения ничего не записано
    expect(within(dlg).getByText('Передать в пошив?')).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Передать' }));
    await waitFor(() => expect(fake.rpcCalls('eq_sewing_mark')).toEqual([{ line_ids: ['l1', 'l2'], req: expect.stringMatching(/^[0-9a-f-]{36}$/) }]));
    expect(await screen.findByText('Передано в пошив: 6 шт.')).toBeInTheDocument();
    expect(await screen.findByText('Нечего передавать в пошив')).toBeInTheDocument(); // список обновился
  });

  it('отказ базы показывается понятным текстом и список перезагружается', async () => {
    let calls = 0;
    fake.rpc.eq_sewing_summary = () => { calls++; return summary(); };
    fake.rpc.eq_sewing_mark = () => ({ error: { message: 'already sent' } });
    render(<EquipmentSewing onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Передано в пошив' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Передать' }));
    expect(await screen.findByText(/Часть позиций уже передана: список обновлён/)).toBeInTheDocument();
    expect(screen.queryByText(/already sent/)).not.toBeInTheDocument(); // сырой текст базы не показываем
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));
  });

  it('«Передано раньше»: отменить можно только последнюю передачу, с подтверждением', async () => {
    fake.rpc.eq_sewing_summary = () => summary({ batches: [
      { id: 'b2', created_at: '2026-12-04T05:00:00Z', by: 'Админ', qty: 5, can_undo: true },
      { id: 'b1', created_at: '2026-12-03T05:00:00Z', by: 'Админ', qty: 4, can_undo: false },
    ] });
    fake.rpc.eq_sewing_unmark = () => ({ batch_id: 'b2', restored: 3 });
    render(<EquipmentSewing onBack={() => {}} />);
    fireEvent.click(await screen.findByText('Передано раньше'));
    const undo = await screen.findAllByRole('button', { name: 'Отменить' });
    expect(undo).toHaveLength(1);
    fireEvent.click(undo[0]);
    const dlg = await screen.findByRole('dialog');
    expect(fake.rpcCalls('eq_sewing_unmark')).toEqual([]);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Отменить передачу' }));
    await waitFor(() => expect(fake.rpcCalls('eq_sewing_unmark')).toEqual([{ batch: 'b2' }]));
    expect(await screen.findByText('Передача отменена, позиции вернулись в список.')).toBeInTheDocument();
  });

  it('ошибка загрузки: понятный текст и «Повторить» без сырого текста базы', async () => {
    fake.rpc.eq_sewing_summary = () => ({ error: { message: 'JWT expired xyz' } });
    render(<EquipmentSewing onBack={() => {}} />);
    expect(await screen.findByText('Не удалось загрузить список «К пошиву»')).toBeInTheDocument();
    expect(screen.queryByText(/JWT expired xyz/)).not.toBeInTheDocument();
  });
});

describe('вход «К пошиву» в списке экипировки', () => {
  it('кнопка показывает число штук', async () => {
    fake.rpc.eq_sewing_summary = () => summary();
    render(<SewingEntry onOpen={() => {}} />);
    expect(await screen.findByRole('button', { name: 'К пошиву · 6' })).toBeInTheDocument();
  });

  it('ошибка сервера: кнопка остаётся без числа и не ломает экран', async () => {
    fake.rpc.eq_sewing_summary = () => ({ error: { message: 'forbidden' } });
    render(<SewingEntry onOpen={() => {}} />);
    expect(await screen.findByRole('button', { name: 'К пошиву' })).toBeInTheDocument();
  });

  it('в списке экипировки есть кнопка «К пошиву»', async () => {
    fake.db.equipment_orders = [];
    fake.db.equipment_catalog = [];
    fake.rpc.eq_sewing_summary = () => summary();
    render(<Equipment />);
    expect(await screen.findByRole('button', { name: 'К пошиву · 6' })).toBeInTheDocument();
  });
});
