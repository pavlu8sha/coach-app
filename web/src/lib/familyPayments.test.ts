import { expect, it } from 'vitest';
import { familyPayments, type Due } from './familyPayments';

it('keeps siblings and repeated charges separate and preserves visit breakdown', () => {
  const visit: Due = { player_id: 'a', kind: 'own_visit', title: 'Visit', on_date: '2026-11-05',
    due: 20, paid: 10, debt: 8, confirmed_paid: 6, historical_paid: 4, waived: 2 };
  const summary = familyPayments(
    [{ player_id: 'b', month: '2026-11', tariff: 100, paid: 30, debt: 70 }],
    [visit, { ...visit }, { ...visit, kind: 'eq', player_id: 'b' }],
  );
  expect(summary('a').total).toBe(16);
  expect(summary('a').visitMonths).toEqual([['2026-11-01',
    { n: 2, due: 40, confirmed: 12, historical: 8, debt: 16, waived: 4 }]]);
  expect(summary('b').total).toBe(78);
  expect(summary('b').visitMonths).toEqual([]);
  expect(summary('c').outstanding).toEqual([]);
});
