import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { setLangForTests } from '../i18n';
import { useOwnerMonths } from './useOwnerPeriod';

it('keeps the selected month and Georgian labels when Intl lacks ka-GE', () => {
  const support = vi.spyOn(Intl.DateTimeFormat, 'supportedLocalesOf').mockReturnValue([]);
  setLangForTests('ka');
  try {
    const { result, rerender } = renderHook(() => useOwnerMonths('2027-01-01', '2024-12-09'));
    const months = result.current;
    expect(months).toHaveLength(14);
    expect(months[0].label).toBe('იანვარი, 2027');
    expect(months.at(-1)?.label).toBe('დეკემბერი, 2024');
    rerender();
    expect(result.current).toBe(months);
  } finally {
    setLangForTests(null);
    support.mockRestore();
  }
});
