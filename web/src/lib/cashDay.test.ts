import { expect, it } from 'vitest';
import { buildCashDay, type CashDayData } from './cashDay';
import { loadCashDay, readCashDayPages } from './loadCashDay';
import { fake } from '../test/fakeSupabase';

const day = '2026-11-01';
function source(): CashDayData {
  return {
    payments: [], services: [], camps: [], cancellations: [],
    players: [], subscriptions: [], orders: [], staff: [], paymentActionsReady: true, missingHistoricalPlayers: [],
  };
}

it('отличает пустой день от неполной загрузки, оставляет известные строки', () => {
  const data = source();
  expect(buildCashDay(day, data, []).totals).toEqual({ cash: 0, transfer: 0, total: 0 });
  data.services.push({ id: 'a', amount: 10, what: 'Мероприятие', full_name: 'А', method: 'Перевод' });
  const report = buildCashDay(day, data, ['оплаты сборов']);
  expect(report.totals).toBeNull();
  expect(report.rows).toHaveLength(1);
});

it('на границе суток в Тбилиси берет месяц абонемента и группу того месяца, сохраняет порядок импорта', () => {
  const data = source();
  data.players.push({ id: 'p', groups: { name: 'New' } });
  data.subscriptions.push({ player_id: 'p', month: '2026-10-01', groups: { name: 'Old' } });
  data.staff.push({ id: 'a', staff: 'Test' });
  const base = { player_id: 'p', amount: 10, method: 'Наличные', players: null };
  data.payments.push({ ...base, id: 'c' }, { ...base, id: 'b' },
    { ...base, id: 'a', recorded_at: '2026-10-31T20:01:00Z', pay_month: '2026-10-01' });
  const report = buildCashDay(day, data, []);
  expect(report.rows.map(r => r.id)).toEqual(['a', 'b', 'c']);
  expect(report.rows[0].sub).toMatch(/^00:01 · Абонемент 10\.26, Old, Оплата, Наличные · внес Test$/);
  expect(report.rows[1].sub).toContain('New');
  expect(data.payments.map(r => r.id)).toEqual(['c', 'b', 'a']);
});

it('платежи других игроков и возврат за сбор не гасят одинаковый абонемент', () => {
  const data = source();
  const base = { amount: 15, method: 'Перевод', players: null };
  data.payments.push({ ...base, id: 'a', player_id: 'p' }, { ...base, id: 'b', player_id: 'other', amount: -15 });
  data.camps.push({ ...base, id: 'c', player_id: 'p', amount: -15, kind: 'refund' });
  const report = buildCashDay(day, data, []);
  expect(report.rows.filter(r => r.canCorrect).map(r => r.id)).toEqual(['a']);
  expect(report.totals).toEqual({ cash: 0, transfer: -15, total: -15 });
});

it('отсутствие ответа по услугам не считается нулевой выручкой', async () => {
  fake.rpc.cash_day_service = () => null;
  expect(await loadCashDay(day)).toMatchObject({ totals: null, failed: ['оплаты экипировки и занятий'] });
  fake.rpc.cash_day_service = () => [];
  expect(await loadCashDay(day)).toMatchObject({ totals: { total: 0 }, failed: [] });
});

it('не учитывает неизвестную сумму как нулевую, оставляет другие источники', async () => {
  fake.db.payments = [{ id: 'p', amount: 10, method: 'Наличные', paid_on: day }];
  fake.rpc.cash_day_service = () => [{ id: 'x', amount: null }];
  const report = await loadCashDay(day);
  expect(report.totals).toBeNull();
  expect(report.rows.map(x => x.id)).toEqual(['p']);
  expect(report.failed).toContain('оплаты экипировки и занятий');
});

it('301/501/1001: exact count and adaptive pages preserve all visible rows', async () => {
  const rows = Array.from({ length: 1001 }, (_, i) => ({ id: String(i).padStart(6, '0') }));
  const offsets: number[] = [];
  const result = await readCashDayPages(async (from, to) => {
    offsets.push(from);
    return { data: rows.slice(from, Math.min(to + 1, from + 301)), error: null, count: rows.length };
  }, r => (r as { id: string }).id);
  expect(result.complete).toBe(true);
  expect(result.rows).toEqual(rows);
  expect(offsets).toEqual([0, 301, 602, 903]);
});

it('count drift, duplicate/repeated page and premature empty cannot yield a complete report', async () => {
  for (const next of [
    { data: [{ id: 'b' }], error: null, count: 3 },
    { data: [{ id: 'a' }], error: null, count: 2 },
    { data: [], error: null, count: 2 },
    { data: [{ id: 'b' }], error: null, count: null },
  ]) {
    const result = await readCashDayPages(async from => from === 0 ? { data: [{ id: 'a' }], error: null, count: 2 } : next,
      r => (r as { id: string }).id);
    expect(result.complete).toBe(false);
    expect(result.rows).toEqual([{ id: 'a' }]);
  }
});

it('stale loader stops issuing pages', async () => {
  let active = true, calls = 0;
  await expect(readCashDayPages(async () => { calls++; active = false; return { data: [{ id: 'a' }], error: null, count: 2 }; },
    r => (r as { id: string }).id, undefined, () => active)).rejects.toThrow('superseded');
  expect(calls).toBe(1);
});

it('501 subscription + 1001 camp receipts: no old 500-row cap, signed methods and full rows', async () => {
  fake.db.payments = Array.from({ length: 501 }, (_, i) => ({ id: 'p' + String(i).padStart(5, '0'), player_id: 'p', amount: 1, method: 'Наличные', paid_on: day }));
  fake.db.camp_payments = Array.from({ length: 1001 }, (_, i) => ({ id: 'c' + String(i).padStart(5, '0'), amount: i === 0 ? -1 : 1, method: 'Перевод', paid_on: day, kind: i === 0 ? 'refund' : 'payment' }));
  fake.rpc.cash_day_service = () => [];
  const report = await loadCashDay(day);
  expect(report.rows).toHaveLength(1502);
  expect(report.failed).toEqual([]);
  expect(report.totals).toEqual({ cash: 501, transfer: 999, total: 1500 });
});

it('linked cancellation failure disables correction, preserves known rows; unrelated service failure does not disable safe payment', async () => {
  fake.db.payments = [{ id: 'p', player_id: 'p1', amount: 10, method: 'Наличные', paid_on: day }];
  fake.rpc.cash_day_service = () => [];
  const first = fake.hold('payments'), second = fake.hold('payments');
  const pending = loadCashDay(day);
  first.release();
  second.release({ error: { message: 'boom' } });
  const bad = await pending;
  expect(bad.totals).toBeNull();
  expect(bad.rows[0].canCorrect).toBe(false);
  expect(bad.failed).toContain('отметки об отменах оплат');
  fake.rpc.cash_day_service = () => null;
  const other = await loadCashDay(day);
  expect(other.totals).toBeNull();
  expect(other.rows[0].canCorrect).toBe(true);
});

it('typed author identity prevents cross-ledger UUID collisions, old unique author metadata still works', () => {
  const data = source();
  data.payments.push({ id: 'same', amount: 2, method: 'Наличные', players: null });
  data.services.push({ id: 'same', amount: 3, method: 'Перевод', what: 'Мероприятие', full_name: 'A' });
  data.staff.push({ id: 'same', kind: 'Абонемент', staff: 'Staff A' }, { id: 'same', kind: 'Мероприятие', staff: 'Staff B' });
  const report = buildCashDay(day, data, []);
  expect(report.rows.find(x => x.what === 'Абонемент')?.staff).toBe('Staff A');
  expect(report.rows.find(x => x.what === 'Мероприятие')?.staff).toBe('Staff B');
});

it('failed historical-group metadata never relabels an old subscription as current group', async () => {
  fake.db.payments = [{ id: 'p', player_id: 'p1', pay_month: '2026-10-01', paid_on: day, amount: 10, method: 'Наличные' }];
  fake.db.players = [{ id: 'p1', groups: { name: 'Current group' } }];
  fake.errors.subscriptions = 'offline';
  fake.rpc.cash_day_service = () => [];
  const report = await loadCashDay(day);
  expect(report.totals?.total).toBe(10);
  expect(report.rows[0].sub).not.toContain('Current group');
});

it('0442: источник правки способа известен для каждого вида, неизвестный вид не угадывается, оплата гостя сбора тоже правится (#1325)', () => {
  const data = source();
  const s = (id: string, what: string, extra = {}) => ({ id, amount: 10, what, full_name: 'А', player_id: 'p', method: 'Перевод', ...extra });
  data.services.push(s('1', 'Экипировка'), s('2', 'Взнос матча'), s('3', 'Взнос события'), s('4', 'Новый вид'), s('5', 'Мероприятие', { amount: -10 }));
  data.camps.push({ id: '6', amount: 10, method: 'Перевод', player_id: 'p', players: null }, { id: '7', amount: 10, method: 'Перевод', players: null, camp_participants: { guest_name: 'Г' } });
  const report = buildCashDay(day, data, []);
  expect(Object.fromEntries(report.rows.map(r => [r.id, r.source]))).toEqual({ 1: 'service_payments', 2: 'match_payments', 3: 'tournament_payments', 4: null, 5: null, 6: 'camp_payments', 7: 'camp_payments' });
});
