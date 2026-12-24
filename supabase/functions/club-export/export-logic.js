// Логика функции club-export без сети. Тесты: tests/edge/club-export-workbook.test.mjs, tests/deno/club-export.test.ts.
export const BUCKET = 'club-exports';
export const LINK_SECONDS = 60;
export const MAX_BYTES = 20 * 1024 * 1024;
export const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Путь из базы: <uuid клуба>/<uuid выгрузки>.xlsx, другое в хранилище не пишем
const PATH = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.xlsx$/;
export const safePath = (p) => typeof p === 'string' && PATH.test(p);

/** В10: раздел постранично. read(offset) -> {total, rows}. Число строк изменилось или страница пустая: null, файл не выдается. */
export async function readAll(read) {
  const rows = [];
  let total = null;
  for (;;) {
    const p = await read(rows.length);
    if (!p || !Array.isArray(p.rows) || !Number.isInteger(p.total) || (total !== null && p.total !== total)) return null;
    total = p.total;
    rows.push(...p.rows);
    if (rows.length === total) return rows;
    if (rows.length > total || p.rows.length === 0) return null;
  }
}

export function failure(error) {
  const message = String(error?.message ?? '');
  if (error?.code === '42501') return { status: 403, error: 'forbidden' };
  if (message === 'too many exports') return { status: 429, error: 'too_many' };
  if (error?.code === 'PGRST202') return { status: 503, error: 'not_installed' };
  if (error?.code === 'PGRST301' || /jwt/i.test(message)) return { status: 401, error: 'unauthorized' };
  return { status: 500, error: 'internal' };
}
