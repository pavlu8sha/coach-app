import { describe, expect, it, vi } from 'vitest';
import { monthPaymentPages } from './monthPaymentPages';

const page = (count: number | null, ...ids: string[]) => ({
  count, error: null, data: ids.map(id => ({ id })),
});

describe('Полнота отчета за месяц', () => {
  it('сервер отдает меньше запрошенного, сдвиг равен числу полученных строк', async () => {
    const read = vi.fn(async (from: number) => from ? page(3, '3') : page(3, '1', '2'));
    expect(await monthPaymentPages(read, () => true)).toEqual(page(3, '1', '2', '3').data);
    expect(read.mock.calls.map(([from]) => from)).toEqual([0, 2]);
  });

  it.each([page(null), page(3), page(3, '2'), page(4, '3'), page(3, '3', '4'), page(3, ''), page(3, '2', '3')])(
    'не выдает частичный итог при нестабильной выборке %j', async last => {
      const read = async (from: number) => from ? last : page(3, '1', '2');
      await expect(monthPaymentPages(read, () => true)).rejects.toThrow();
    },
  );

  it('проверяет уникальность и ID даже на единственной странице', async () => {
    await expect(monthPaymentPages(async () => page(2, 'a', 'a'), () => true)).rejects.toThrow();
    await expect(monthPaymentPages(async () => page(1, ''), () => true)).rejects.toThrow();
  });

  it('при смене месяца останавливает дальнейшую загрузку', async () => {
    const read = vi.fn(async () => page(3, '1'));
    await expect(monthPaymentPages(read, () => !read.mock.calls.length)).rejects.toThrow('cancelled');
    expect(read).toHaveBeenCalledTimes(1);
  });
});
