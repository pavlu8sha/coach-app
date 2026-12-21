import { expect, it } from 'vitest';
import { buildCashDay, type CashDayData } from './cashDay';
import { loadCashDay } from './loadCashDay';
import { fake } from '../test/fakeSupabase';

const day = '2026-11-01';
function source(): CashDayData {
  return {
    payments: [], services: [], camps: [], cancellations: [],
    players: [], subscriptions: [], orders: [], staff: [],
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

it('не учитывает неизвестную сумму как нулевую', async () => {
  fake.rpc.cash_day_service = () => [{ id: 'x', amount: null }];
  await expect(loadCashDay(day)).rejects.toThrow('Invalid payment amount');
});
