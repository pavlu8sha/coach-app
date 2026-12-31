import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { defaultGroupOrder } from '../lib/coach';
import { useEquipmentExport } from './useEquipmentExport';
import type { Order } from './equipmentOrder';

// #1283: контракт выгрузки на 1100+ строк проверяется на самом хуке, без отрисовки сотен карточек в jsdom.
// Кнопка «Скопировать» и фильтр «Товар» на экране проверяются в Equipment.test.tsx на маленьких данных.
const ord = (n: number, kit: string, extra: Record<string, unknown> = {}) => ({
  id: `o${n}`, ordered_on: `2026-09-${String(1 + (n % 28)).padStart(2, '0')}`, total: 100, paid: 100, installment: false,
  number: '7', inscription: null, location: 'Исани', status: 'accepted',
  players: { full_name: `Игрок ${String(n).padStart(4, '0')}`, groups: { name: 'U9-A' } },
  equipment_order_lines: [{ id: `o${n}-0`, kit, size: '140', quantity: 1 }], equipment_issues: [], ...extra,
});

describe('useEquipmentExport (#1283)', () => {
  const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  afterEach(() => { writeText.mockClear(); });

  it('условие 2: выгрузка берет все страницы заказов клуба, следует фильтру «Товар», без потерь и повторов', async () => {
    fake.db.equipment_orders = [
      ...Array.from({ length: 1100 }, (_, n) => ord(n, 'Дождевик')),
      ...Array.from({ length: 60 }, (_, n) => ord(2000 + n, 'Форма')), // другой товар: в выгрузку не попадает
      ord(3000, 'Дождевик', { status: 'cancelled' }), // отмененный заказ не выгружается
    ];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const fKit = 'Дождевик';
    const { result } = renderHook(() => useEquipmentExport({
      reload: 0, fOrd: '', fKit, q: '', fGroup: '', setError: () => {},
      matches: (o: Order) => o.equipment_order_lines.some(l => l.kit === fKit),
      lineOk: () => true,
      compareGroups: defaultGroupOrder.compareGroups,
    }));
    await act(() => result.current.exportCsv('copy'));
    expect(writeText).toHaveBeenCalledTimes(1);
    const lines = writeText.mock.calls[0][0].split('\r\n');
    expect(lines).toHaveLength(1101); // заголовок + 1100 вещей: больше 1000 строк одной страницы запроса
    const ids = lines.slice(1).map(l => l.split(';')[8]);
    expect(new Set(ids).size).toBe(1100);
    expect(ids).toContain('o1099');
    expect(lines.slice(1).every(l => l.split(';')[5] === 'Дождевик')).toBe(true);
    expect(ids).not.toContain('o3000');
    expect(result.current.exportMsg).toEqual({ ok: true, text: 'Список скопирован.' });
  });
});
