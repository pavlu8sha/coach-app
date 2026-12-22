// Чистый расчет обязательств «Прием оплат» (#1012): абонемент по месяцам и остаток взносов.
import { describe, expect, it } from 'vitest';
import { paidOf, r2, subscriptionDueMonths, sumBy, type SubMonthInput } from './cashDues';

const G = 'g1';
const never = () => false;
const base = (o: Partial<SubMonthInput> = {}): SubMonthInput => ({
  prices: [{ group_id: G, amount: 100, valid_from: '2026-01-01', valid_to: null }],
  pays: [], subs: [], groupId: G, status: 'active', payMode: null,
  isPausedMonth: never, afterLeft: never, cur: '2026-10-01', ...o,
});
const sub = (month: string, x: Partial<{ group_id: string | null; discount: boolean; written_off: boolean }> = {}) =>
  ({ month, group_id: G, discount: false, written_off: false, ...x });
const months = (i: SubMonthInput) => subscriptionDueMonths(i).map(x => x.month);

describe('subscriptionDueMonths: абонемент по месяцам', () => {
  it('без строк абонемента: прошлые месяцы не долг, текущий и следующий к оплате по тарифу', () => {
    expect(subscriptionDueMonths(base())).toEqual([
      { month: '2026-10-01', sub: undefined, tariff: 100, paid: 0 },
      { month: '2026-11-01', sub: undefined, tariff: 100, paid: 0 },
    ]);
  });

  it('прошлый месяц со строкой абонемента без оплаты — долг; оплаченный целиком — нет', () => {
    const r = subscriptionDueMonths(base({ subs: [sub('2026-09-01')], pays: [{ amount: 100, paid_on: '2026-10-03', pay_month: '2026-10-01' }] }));
    expect(r.map(x => x.month)).toEqual(['2026-09-01', '2026-11-01']);
  });

  it('частичная оплата: месяц остается с внесенной суммой; платеж без pay_month идет в месяц даты оплаты', () => {
    const r = subscriptionDueMonths(base({ pays: [{ amount: 30, paid_on: '2026-10-05' }, { amount: 20.5, paid_on: '2026-10-20', pay_month: null }] }));
    expect(r[0]).toMatchObject({ month: '2026-10-01', tariff: 100, paid: 50.5 });
  });

  it('платеж за прошлый месяц без строки абонемента делает месяц видимым, остаток к оплате', () => {
    expect(months(base({ pays: [{ amount: 40, paid_on: '2026-09-10' }] }))).toEqual(['2026-09-01', '2026-10-01', '2026-11-01']);
  });

  it('скидка и списание закрывают месяц без платежа', () => {
    expect(months(base({ subs: [sub('2026-10-01', { discount: true }), sub('2026-11-01', { written_off: true })] }))).toEqual([]);
  });

  it('пауза и месяцы после ухода без платежа не долг; с платежом месяц считается', () => {
    const paused = (m: string) => m === '2026-10-01';
    expect(months(base({ isPausedMonth: paused }))).toEqual(['2026-11-01']);
    expect(months(base({ isPausedMonth: paused, pays: [{ amount: 10, paid_on: '2026-10-02' }] }))).toEqual(['2026-10-01', '2026-11-01']);
    expect(months(base({ afterLeft: m => m >= '2026-10-01' }))).toEqual([]);
  });

  it('неактивный игрок: текущий и будущий месяцы без строки и платежа не долг', () => {
    expect(months(base({ status: 'inactive' }))).toEqual([]);
    expect(months(base({ status: 'inactive', subs: [sub('2026-10-01')] }))).toEqual(['2026-10-01']);
  });

  it('режим «за визит» убирает абонемент с месяца начала', () => {
    expect(months(base({ payMode: { pay_mode: 'per_visit', pay_mode_from: '2026-11-03' } }))).toEqual(['2026-10-01']);
  });

  it('нет тарифа или группы — месяц не рассчитывается; тариф берется по группе строки абонемента', () => {
    expect(months(base({ groupId: null }))).toEqual([]);
    expect(months(base({ prices: [] }))).toEqual([]);
    const r = subscriptionDueMonths(base({
      prices: [{ group_id: G, amount: 100, valid_from: '2026-01-01', valid_to: null }, { group_id: 'g2', amount: 70, valid_from: '2026-01-01', valid_to: null }],
      subs: [sub('2026-10-01', { group_id: 'g2' })],
    }));
    expect(r.map(x => [x.month, x.tariff])).toEqual([['2026-10-01', 70], ['2026-11-01', 100]]);
  });

  it('месяцы до начала учета долгов (DEBT_START) не рассматриваются', () => {
    expect(months(base({ subs: [sub('2026-08-01')] }))).not.toContain('2026-08-01');
  });
});

describe('sumBy и paidOf: остаток взносов матчей и событий', () => {
  const pays = sumBy([{ match_id: 'm1', amount: 10 }, { match_id: 'm1', amount: '5.25' }, { match_id: 'm2', amount: 0 }], 'match_id');

  it('суммирует платежи по взносу', () => {
    expect(pays.get('m1')).toEqual({ sum: 15.25, n: 2 });
    expect(sumBy(null, 'match_id').size).toBe(0);
  });

  it('флаг paid без платежей — оплата из импорта, взнос считается внесенным полностью', () => {
    expect(paidOf(pays, 'm9', 40, true)).toBe(40);
    expect(paidOf(pays, 'm9', 40, false)).toBe(0);
  });

  it('есть платежи — считаются они, даже при флаге paid (в том числе нулевой)', () => {
    expect(paidOf(pays, 'm1', 40, true)).toBe(15.25);
    expect(paidOf(pays, 'm2', 40, true)).toBe(0);
  });

  it('r2 округляет до копеек', () => {
    expect(r2(0.1 + 0.2)).toBe(0.3);
  });
});
