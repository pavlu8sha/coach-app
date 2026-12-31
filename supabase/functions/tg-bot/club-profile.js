// Паспорт клуба для бота (#1236, 1в): читается из базы (rpc/club_profile_by_bot, миграция 0361) и хранится в памяти функции.
// Чистая логика кэша: сеть передаётся функцией fetchRows (index.ts), время — now (тесты).
import { clubFromRow } from './bot-logic.js';

const RETRY_MS = 60_000; // после ошибки база не опрашивается чаще раза в минуту

/**
 * @param {() => Promise<unknown>} fetchRows  ответ rpc/club_profile_by_bot (массив строк)
 * @returns {{ get: () => Promise<ReturnType<typeof clubFromRow>> }}
 */
export function createClubCache(fetchRows, { ttlMs = 300_000, now = Date.now } = {}) {
  let club = null;      // последний удачный ответ (null — паспорта нет)
  let until = 0;        // до какого момента ответ не перечитывается
  let pending = null;   // идущее чтение (одновременные запросы делят его)
  return {
    async get() {
      if (now() < until) return club;
      if (!pending) {
        pending = (async () => {
          try {
            const rows = await fetchRows();
            if (!Array.isArray(rows)) throw new Error('club_profile: неверный ответ');
            club = clubFromRow(rows[0] ?? null);
            until = now() + ttlMs;
          } catch (e) {
            console.error('club_profile', e instanceof Error ? e.message : String(e));
            until = now() + RETRY_MS; // остаётся последний удачный ответ (или null: нейтральные тексты)
          } finally {
            pending = null;
          }
        })();
      }
      await pending;
      return club;
    },
  };
}
