interface Page<T> {
  data: T[] | null;
  error: unknown;
  count: number | null;
}

// PostgREST вправе вернуть меньше запрошенного. Полноту подтверждает
// Content-Range с точным количеством, а не длина последней страницы.
export async function monthPaymentPages<T extends { id: string }>(
  read: (from: number, to: number) => PromiseLike<Page<T>>,
  active: () => boolean,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  do {
    if (!active()) throw new Error('cancelled');
    const { data, error, count } = await read(rows.length, rows.length + 499);
    if (!active()) throw new Error('cancelled');
    if (error) throw error;
    if (!Array.isArray(data) || data.length > 500 || count == null || !Number.isSafeInteger(count) || count < 0 ||
        (total !== undefined && total !== count) || rows.length + data.length > count ||
        (!data.length && rows.length < count)) throw new Error('incomplete report');
    total = count;
    {
      for (const row of data) {
        if (!row.id || seen.has(row.id)) throw new Error('inconsistent pages');
        seen.add(row.id);
      }
    }
    rows.push(...data);
  } while (rows.length < total);
  return rows;
}
