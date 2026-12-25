import { afterEach, describe, expect, it } from 'vitest';
import { formatGroupedClubAmount, setCurrency } from './currency';
import { monthIso, monthName, nextMonth } from './monthFormat';
import { gel as oldGel, monthIso as oldIso, monthName as oldName, nextMonth as oldNext } from '../screens/MonthPayments';

afterEach(() => setCurrency('GEL'));

describe('Shared formatting helpers (#1515)', () => {
  it('keeps screen exports as aliases of the exact shared functions', () => {
    expect([oldGel, oldIso, oldName, oldNext]).toEqual([formatGroupedClubAmount, monthIso, monthName, nextMonth]);
    expect(oldGel).toBe(formatGroupedClubAmount);
    expect(oldIso).toBe(monthIso);
    expect(oldName).toBe(monthName);
    expect(oldNext).toBe(nextMonth);
  });
  it('preserves integer grouping, fractional precision and the current currency', () => {
    expect(formatGroupedClubAmount(0)).toBe('0 ₾');
    expect(formatGroupedClubAmount(23038)).toBe('23\u00a0038 ₾');
    expect(formatGroupedClubAmount(1234567.5)).toBe('1\u00a0234\u00a0567.50 ₾');
    expect(formatGroupedClubAmount(-1000.125)).toBe('-1\u00a0000.13 ₾');
    setCurrency('EUR');
    expect(formatGroupedClubAmount(1250.25)).toBe('1\u00a0250.25 €');
    setCurrency('USD');
    expect(oldGel(1250)).toBe('1\u00a0250 $');
  });
  it('preserves device-local calendar months at month/year boundaries', () => {
    expect(monthIso(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-01');
    expect(monthIso(new Date(2027, 0, 1, 0, 0))).toBe('2027-01-01');
    expect(monthIso(new Date(2028, 1, 29, 12))).toBe('2028-02-01');
    expect(nextMonth('2026-12-31')).toBe('2027-01-01');
    expect(nextMonth('2028-02-29')).toBe('2028-03-01');
    expect(nextMonth('2027-01-01')).toBe('2027-02-01');
  });
  it('names the month in the app language (#1495)', () => {
    localStorage.setItem('ks.lang', 'ru');
    expect(monthName('2026-12-01')).toBe('Декабрь 2026 г.');
    expect(monthName('2027-01-31')).toBe('Январь 2027 г.');
    localStorage.setItem('ks.lang', 'en');
    expect(monthName('2026-12-01')).toBe('December 2026');
    localStorage.removeItem('ks.lang');
  });
});
