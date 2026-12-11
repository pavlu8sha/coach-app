import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Equipment from './Equipment';
import EquipmentSewing, { SewingEntry, isPlainSize, sewingCopyText } from './EquipmentSewing';

// Условия: docs/acceptance/eq-order-alerts-2026-12-04.md (Б2, Б3, Б4, Б5, Б6, Б9).
const summary = (over: Record<string, unknown> = {}) => ({
  rows: [
    { kit: 'Игровая форма', size: 'S', qty: 1, orders: 1 },
    { kit: 'Игровая форма', size: 'M', qty: 3, orders: 2 },
    { kit: 'Гамаши', size: null, qty: 2, orders: 1 },
  ],
  lines: [
    { line_id: 'l1', order_id: 'o1', player: 'Иванов Иван', group: 'U10', kit: 'Игровая форма', size: 'M', qty: 2, inscription: 'IVANOV', number: '7', source: 'parent' },
    { line_id: 'l2', order_id: 'o2', player: 'Петров Петр', group: null, kit: 'Гамаши', size: null, qty: 2, inscription: null, number: null, source: 'admin' },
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
    expect(screen.getByText('без размера × 2')).toBeInTheDocument(); // У4: размеры плашками
    expect(screen.getByText('M × 3')).toBeInTheDocument();
    expect(screen.getByText('Иванов Иван')).toBeInTheDocument(); // У5: имя отдельной строкой
    expect(screen.getByText('U10 · Игровая форма M × 2 · «IVANOV» · №7')).toBeInTheDocument();
    // имя ближе к своим данным, чем к строке прошлого игрока: малый зазор внутри и отступ между игроками
    const row = screen.getByText('Иванов Иван').parentElement as HTMLElement;
    expect(row.style.gap).toBe('2px');
    expect(row.style.marginBottom).toBe('14px');
    expect(screen.getByText(/Нажмите «Передано в пошив», когда отправили список мастеру/)).toBeInTheDocument(); // У6
    expect(screen.queryByText('Размер нужно уточнить')).not.toBeInTheDocument();
  });

  it('У1–У3, У7: неясный размер идет в отдельный блок и не попадает в итог, копирование и передачу', async () => {
    fake.rpc.eq_sewing_summary = () => summary({
      rows: [
        { kit: 'Игровая форма', size: 'M', qty: 2, orders: 1 },
        { kit: 'Игровая форма', size: 'майка - 164, шорты - S', qty: 1, orders: 1 },
      ],
      lines: [
        { line_id: 'l1', order_id: 'o1', player: 'Иванов Иван', group: 'U10', kit: 'Игровая форма', size: ' m ', qty: 2, inscription: null, number: null, source: 'parent' },
        { line_id: 'l9', order_id: 'o9', player: 'Сидоров Сидор', group: 'U12', kit: 'Игровая форма', size: 'майка - 164, шорты - S', qty: 1, inscription: null, number: null, source: 'parent' },
      ],
      total_qty: 3, total_orders: 2,
    });
    fake.rpc.eq_sewing_mark = () => ({ batch_id: 'b1', qty: 2, duplicate: false });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<EquipmentSewing onBack={() => {}} />);
    expect(await screen.findByText('Размер нужно уточнить')).toBeInTheDocument();
    expect(screen.getByText('Сидоров Сидор')).toBeInTheDocument();
    expect((screen.getByText('Сидоров Сидор').closest('.ks-line') as HTMLElement).style.marginBottom).toBe('14px'); // отступ между позициями, как в «По игрокам»
    expect(screen.getByText(/«майка - 164, шорты - S»/)).toBeInTheDocument();
    expect(screen.getByText('2 шт.', { selector: 'b' })).toBeInTheDocument();
    expect(screen.getByText(/заказов: 1 · еще 1 поз\. с неясным размером/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toMatch(/Итого: 2 шт\.\nНе включено, размер нужно уточнить: 1 поз\.$/);
    expect(writeText.mock.calls[0][0]).not.toContain('майка');
    fireEvent.click(screen.getByRole('button', { name: 'Передано в пошив' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Передать' }));
    await waitFor(() => expect(fake.rpcCalls('eq_sewing_mark')).toEqual([{ line_ids: ['l1'], req: expect.any(String) }]));
  });

  it('У7: остались только неясные размеры — блок есть, кнопок передачи нет', async () => {
    fake.rpc.eq_sewing_summary = () => summary({
      rows: [{ kit: 'Футболка', size: 'шорты - S', qty: 1, orders: 1 }],
      lines: [{ line_id: 'l9', order_id: 'o9', player: 'Сидоров Сидор', group: null, kit: 'Футболка', size: 'шорты - S', qty: 1, inscription: null, number: null, source: 'parent' }],
      total_qty: 1, total_orders: 1,
    });
    render(<EquipmentSewing onBack={() => {}} />);
    expect(await screen.findByText('Размер нужно уточнить')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Передано в пошив' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Скопировать' })).not.toBeInTheDocument();
  });

  it('распознавание размера: рост, буквенные, пусто; свободный текст нет', () => {
    for (const ok of [null, '128', '140', ' 98 ', 'S', 'xl', 'XXXL', 'XXS']) expect(isPlainSize(ok)).toBe(true);
    for (const bad of ['134, спортивный костюм - 134', 'майка - 164', '1', '1234', '', 'M/L', 'XXXXL']) expect(isPlainSize(bad)).toBe(false);
  });

  it('пусто: «Нечего передавать в пошив», кнопок передачи нет', async () => {
    fake.rpc.eq_sewing_summary = () => summary({ rows: [], lines: [], total_qty: 0, total_orders: 0 });
    render(<EquipmentSewing onBack={() => {}} />);
    expect(await screen.findByText('Нечего передавать в пошив')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Передано в пошив' })).not.toBeInTheDocument();
  });

  it('текст для копирования: позиция — размеры, без имен детей', () => {
    const s = summary();
    expect(sewingCopyText(s.rows, s.total_qty, '2026-12-04')).toBe('К пошиву, 04.12.2026\nИгровая форма — S: 1, M: 3\nГамаши — без размера: 2\nИтого: 6 шт.');
    expect(sewingCopyText(s.rows, s.total_qty, '2026-12-04', 3)).toMatch(/Итого: 6 шт\.\nНе включено, размер нужно уточнить: 3 поз\.$/);
  });

  it('«Скопировать» кладет текст в буфер и ничего не отмечает', async () => {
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
    expect(await screen.findByText(/Часть позиций уже передана: список обновлен/)).toBeInTheDocument();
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

  it('ошибка сервера: кнопка остается без числа и не ломает экран', async () => {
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

  describe('кнопки статуса (С1–С5)', () => {
    const withUnclear = () => summary({
      lines: [
        { line_id: 'l1', order_id: 'o1', player: 'Иванов Иван', group: 'U10', kit: 'Игровая форма', size: '134, костюм - 134', qty: 1, inscription: null, number: null, source: 'parent' },
        { line_id: 'l2', order_id: 'o2', player: 'Петров Петр', group: 'U9', kit: 'Дождевик', size: 'M', qty: 1, inscription: null, number: null, source: 'parent' },
      ],
      rows: [{ kit: 'Дождевик', size: 'M', qty: 1, orders: 1 }],
    });
    beforeEach(() => {
      fake.db.equipment_orders = [{ id: 'o1', status: 'accepted' }, { id: 'o2', status: 'sewing' }];
      fake.rpc.eq_sewing_summary = () => withUnclear();
      fake.rpc.eq_set_order_status = () => null;
    });

    it('С1: плашка статуса в строках; С4: у «Начался пошив» нет «Сразу в Готов»', async () => {
      render(<EquipmentSewing onBack={() => {}} />);
      expect(await screen.findByText('Принят в заказ')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Дальше: Начался пошив' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Сразу в/ })).toBeInTheDocument();
      fireEvent.click(screen.getByText('По игрокам (с надписью и номером)'));
      expect(screen.getByText('Начался пошив')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Дальше: Готов к выдаче' })).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /Сразу в/ })).toHaveLength(1);
    });

    it('С2: «Дальше» после подтверждения вызывает один шаг и перезагружает список', async () => {
      render(<EquipmentSewing onBack={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Дальше: Начался пошив' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
      await waitFor(() => expect(fake.rpcCalls('eq_set_order_status')).toEqual([{ o: 'o1', st: 'sewing' }]));
      expect(await screen.findByText('Статус заказа изменен.')).toBeInTheDocument();
      expect(fake.rpcCalls('eq_sewing_summary').length).toBeGreaterThan(1);
    });

    it('С3: «Сразу в Готов» идет по шагам; ошибка останавливает цепочку', async () => {
      render(<EquipmentSewing onBack={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: /Сразу в/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
      await waitFor(() => expect(fake.rpcCalls('eq_set_order_status')).toEqual([{ o: 'o1', st: 'sewing' }, { o: 'o1', st: 'ready' }]));
      fake.calls.length = 0;
      fake.rpc.eq_set_order_status = () => ({ error: { message: 'bad transition' } });
      fireEvent.click(await screen.findByRole('button', { name: /Сразу в/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('один шаг вперед');
      expect(fake.rpcCalls('eq_set_order_status')).toHaveLength(1);
    });

    it('С1: статусы не прочитались — экран без кнопок, но работает', async () => {
      fake.db.equipment_orders = [];
      render(<EquipmentSewing onBack={() => {}} />);
      expect(await screen.findByText('Размер нужно уточнить')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Дальше|Сразу в/ })).not.toBeInTheDocument();
    });
  });
});
