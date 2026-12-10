import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import EquipmentSewing from './EquipmentSewing';

// Условие Б5 (docs/acceptance/eq-652-sewing-sent-block-2026-12-10.md): в блоке «Передано раньше» видны позиции, переданные в пошив, но не выданные.
const base = { rows: [], lines: [], total_qty: 0, total_orders: 0, batches: [{ id: 'b1', created_at: '2026-12-04T11:04:03Z', by: 'Coach_Siordia', qty: 3, can_undo: true }] };
beforeEach(() => { window.scrollTo = vi.fn(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('«К пошиву»: передано, но не выдано (Б5)', () => {
  it('под списком передач подзаголовок с числом и строки: игрок, группа · комплект размер × число, дата передачи', async () => {
    fake.rpc.eq_sewing_summary = () => ({
      ...base,
      sent: [
        { line_id: 'l1', order_id: 'o1', player: 'Fedorov Lev', group: 'U7-A', kit: 'Игровая форма', size: '140', qty: 1, batch_at: '2026-12-04T11:04:03Z' },
        { line_id: 'l2', order_id: 'o2', player: null, group: null, kit: 'Шапка', size: null, qty: 2, batch_at: '2026-12-04T11:04:03Z' },
      ],
    });
    render(<EquipmentSewing onBack={() => {}} />);
    const details = (await screen.findByText('Передано раньше')).closest('details') as HTMLElement;
    expect(within(details).getByText('Передано в пошив, заказ ещё «Принят»: 2 поз.')).toBeInTheDocument();
    expect(within(details).getByText('Fedorov Lev')).toBeInTheDocument();
    expect(within(details).getByText('U7-A · Игровая форма 140 × 1 · передано 04.12.2026')).toBeInTheDocument();
    expect(within(details).getByText('Игрок')).toBeInTheDocument();
    expect(within(details).getByText('Шапка без размера × 2 · передано 04.12.2026')).toBeInTheDocument();
    expect(details.textContent).not.toMatch(/undefined|null|NaN/);
  });

  it('пустой sent или ответ без ключа (старый сервер): подзаголовка нет, экран не падает', async () => {
    fake.rpc.eq_sewing_summary = () => ({ ...base, sent: [] });
    const { unmount } = render(<EquipmentSewing onBack={() => {}} />);
    expect(await screen.findByText('Передано раньше')).toBeInTheDocument();
    expect(screen.queryByText(/заказ ещё «Принят»/)).toBeNull();
    unmount();
    fake.rpc.eq_sewing_summary = () => base;
    render(<EquipmentSewing onBack={() => {}} />);
    expect(await screen.findByText('Передано раньше')).toBeInTheDocument();
    expect(screen.queryByText(/заказ ещё «Принят»/)).toBeNull();
  });

  it('если передач нет, но sent есть, блок «Передано раньше» всё равно показан', async () => {
    fake.rpc.eq_sewing_summary = () => ({ ...base, batches: [], sent: [{ line_id: 'l1', order_id: 'o1', player: 'Fedorov Lev', group: 'U7-A', kit: 'Игровая форма', size: '140', qty: 1, batch_at: '2026-12-04T11:04:03Z' }] });
    render(<EquipmentSewing onBack={() => {}} />);
    expect(await screen.findByText('Передано в пошив, заказ ещё «Принят»: 1 поз.')).toBeInTheDocument();
  });
});
