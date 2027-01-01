import { describe, expect, it } from 'vitest';
import { monthlyTariffs, paidInFull, tariffFor, type MonthlyPrice } from './monthlyFinance';

const price = (group_id: string | null, amount: number, valid_from: string, valid_to: string | null = null): MonthlyPrice =>
  ({ group_id, amount, valid_from, valid_to });

describe('Тариф абонемента для кассы и карточек', () => {
  const prices = [
    price(null, 90, '2026-01-01'),
    price('a', 110, '2026-02-01', '2026-04-01'),
    price('a', 100, '2026-01-01', '2026-02-01'),
    price(null, 120, '2026-03-01'),
    price('b', 0, '2026-03-01'),
  ];
  it.each([
    ['a', '2025-12-01', null],
    ['a', '2026-01-01', 100],
    ['a', '2026-02-01', 110],
    ['a', '2026-03-01', 110],
    ['a', '2026-04-01', 110],
    ['a', '2026-05-01', 120],
    ['b', '2026-03-01', 0],
    ['c', '2026-03-01', 120],
  ] as const)('%s за %s → %s', (group, month, expected) => {
    for (const rows of [prices, [...prices].reverse()]) {
      expect(tariffFor(Object.freeze(rows), group, month)).toBe(expected);
    }
  });
  it('без общей цены тариф другой группы не подходит', () => {
    expect(tariffFor([price('b', 100, '2026-01-01')], 'a', '2026-01-01')).toBeNull();
  });
  it.each([
    [100, null, false], [100, 0, false], [99.99, 100, false],
    [100, 100, true], [101, 100, true],
  ] as const)('внесено %s при цене %s → %s', (paid, tariff, expected) => {
    expect(paidInFull(paid, tariff)).toBe(expected);
  });
});

it('matches individual tariff lookups at month boundaries, ties and zero prices', () => {
  const rows = [
    price(null, 90, '2026-02-01'), price('a', 0, '2026-01-01', '2026-03-01'),
    price('a', 30, '2026-01-01'), price('a', 50, '2026-04-01'), price(null, 110, '2026-05-01'),
  ];
  for (const month of ['2025-12-01', '2026-01-01', '2026-03-01', '2026-04-01', '2026-05-01']) {
    const lookup = monthlyTariffs(rows, month);
    for (const group of ['a', 'b']) expect(lookup(group)).toBe(tariffFor(rows, group, month));
  }
});
