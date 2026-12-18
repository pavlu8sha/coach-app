import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { dueSubtotal, calculateDues, type DuesData } from './cashDuesCalculation';
import { readDuesData } from './cashDuesData';

const player = { id: 'p', full_name: 'Test', group_id: 'g', groups: { name: 'U10' } };
const now = '2026-10-05T12:00';
const data: DuesData = {
  logRows: [], payMode: null, endsOn: null, uncalc: false,
  prices: [{ group_id: 'g', amount: 100, valid_from: '2026-09-01', valid_to: null }],
  pays: [{ paid_on: '2026-10-02', amount: 25 }], subs: [],
  orders: [{ id: 'kit', paid: 15, total: 50, ordered_on: null, equipment_order_lines: [] }],
  ind: [{ session_id: 'i', amount: 30, individual_sessions: { starts_at: '2026-10-05T11:59', goalkeepers: false } }],
  extra: [{ session_id: 'x', extra_sessions: { starts_on: '2026-10-05', amount: 13 } }],
  camps: [{ id: 'c', amount: 120, camps: null, camp_payments: [{ amount: 70 }, { amount: -20 }] }],
  mFees: [{ match_id: 'm', amount: 15, paid: false, matches: null }],
  mPays: [{ match_id: 'm', amount: 3 }],
  tFees: [{ tournament_id: 't', amount: 80, paid: false, tournaments: null }],
  tPays: [{ tournament_id: 't', amount: 40 }, { tournament_id: 't', amount: -10 }],
  vis: [{ session_id: 'v', amount: 8, sessions: null }],
  own: [{ session_id: 'o', amount: 10, sessions: null }],
  cev: [{ event_id: 'e', status: 'active', individual_price: 45, club_events: {
    name: 'Test', starts_on: '2026-10-02', place: null, base_price: 75, status: 'finished',
  } }],
  cevPays: [{ ref_id: 'e', amount: 20 }],
};

describe('расчёт кассы по снимку данных', () => {
  it('сохраняет назначение и остаток каждой строки, включая возвраты и отдельный аванс', () => {
    const result = calculateDues(player, data, now);
    expect(result.missing).toEqual([]);
    expect(result.uncalc).toBe(false);
    expect(result.dues.map(d => [d.kind, d.target, d.due - d.paid, !!d.advance])).toEqual([
      ['sub', '2026-10-01', 75, false], ['sub', '2026-11-01', 100, true],
      ['eq', 'kit', 35, false], ['ind', 'i', 30, false], ['extra', 'x', 13, false],
      ['camp', 'c', 70, false], ['match', 'm', 12, false], ['event', 't', 50, false],
      ['visit', 'v', 8, false], ['own_visit', 'o', 10, false], ['club_event', 'e', 25, false],
    ]);
    expect(calculateDues(player, data, now, true).dues[1].advance).toBe(false);
  });

  it('не выставляет будущие занятия и закрытые обязательства', () => {
    const d = calculateDues(player, { ...data, uncalc: true, camps: [],
      mPays: [{ match_id: 'm', amount: 15 }], tPays: [{ tournament_id: 't', amount: 80 }],
      cevPays: [{ ref_id: 'e', amount: 45 }] }, '2026-10-04T23:59');
    expect(d.uncalc).toBe(true);
    expect(d.dues.map(x => x.kind)).toEqual(['eq', 'visit', 'own_visit']);
  });
});

describe('ошибки источников', () => {
  it.each(['prices', 'payments', 'subscriptions', 'equipment_orders', 'individual_bookings',
    'extra_bookings', 'camp_participants'])('не выдаёт итог при отказе %s', async table => {
    fake.errors[table] = 'offline';
    await expect(readDuesData(player)).rejects.toThrow('offline');
  });

  it.each(['match_fees', 'match_payments', 'tournament_fees', 'tournament_payments',
    'session_guests', 'own_visits', 'club_event_participants', 'service_payments'])(
    'отличает потерю ответа %s от пустого списка', async table => {
      fake.rejectsNext[table] = 'offline';
      const first = calculateDues(player, await readDuesData(player), now);
      expect(first.missing).toHaveLength(1);
      const retry = calculateDues(player, await readDuesData(player), now);
      expect(retry.missing).toEqual([]);
    });
});

it('нулевой итог требует полной загрузки, аванс не маскирует ошибку', () => {
  expect(dueSubtotal([], false, [])).toBe(0);
  expect(dueSubtotal([{ due: 100, paid: 0, advance: true }], false, ['visit'])).toBeNull();
  expect(dueSubtotal([{ due: 40, paid: 5 }], false, ['visit'])).toBe(35);
  expect(dueSubtotal([{ due: 40, paid: 5 }], true, [])).toBeNull();
});
