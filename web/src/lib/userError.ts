import { tr } from '../i18n';
export const ERR_NETWORK = tr('Нет связи. Проверьте интернет и попробуйте еще раз.');
/** База отменила запрос по лимиту времени: запрос откатывается целиком, связь ни при чем (инцидент 23.12.2026, «Каникулы»). */
export const ERR_DB_TIMEOUT = tr('База не успела выполнить действие, оно не сохранено. Попробуйте еще раз. Если не поможет, сообщите администратору.');
export const ERR_GENERIC = tr('Не удалось выполнить действие. Попробуйте еще раз.');

const DB_TIMEOUT = /statement timeout|lock timeout|57014|55P03/i;
const NETWORK = /fetch|network|failed to load|timeout|load failed/i;

/**
 * Запасной текст для неизвестной ошибки: сеть → «Нет связи», остальное → общий. Язык сообщения ничего не доказывает
 * (русский текст Postgres или прокси тоже может содержать SQLSTATE и имена таблиц), поэтому сырое сообщение не показывается
 * никогда, а понятные тексты задают явные мапперы (known). Подробности только в журнал.
 */
export function fallbackError(raw: string): string {
  console.error('ошибка действия', raw);
  if (raw === ERR_DB_TIMEOUT || DB_TIMEOUT.test(raw)) return ERR_DB_TIMEOUT;
  return raw === ERR_NETWORK || NETWORK.test(raw) ? ERR_NETWORK : ERR_GENERIC;
}

/** Общие ошибки, одинаковые для любого экрана (права, сессия, функция не установлена); доменные тексты задают мапперы экранов. */
export const genericKnown = (m: string): string | null =>
  /forbidden|42501|permission denied/i.test(m) ? tr('Нет прав на это действие.')
  : /not authenticated|jwt/i.test(m) ? tr('Сессия закончилась. Закройте приложение и откройте снова.')
  : /Could not find the function|schema cache/.test(m) ? tr('Эта функция еще не установлена в базе. Сообщите администратору.')
  : null;

/**
 * Понятный текст для пользователя вместо сообщения Supabase/сети (продолжение #705).
 * `known` переводит ожидаемые ошибки базы (лимиты, согласие и т. п.) и возвращает null для неизвестных.
 * Сырое сообщение пользователю не показывается никогда; подробности только в журнал.
 */
export function userError(err: unknown, known: (m: string) => string | null): string {
  const m = String((err as { message?: unknown } | null)?.message ?? err ?? '');
  const k = m ? known(m) : null;
  if (k) return k;
  if (err instanceof TypeError) {
    console.error('ошибка действия', err);
    return ERR_NETWORK;
  }
  return fallbackError(m);
}


// 0478 competition_save: SQLSTATE 55000 is shared by several terminal errors.
// Only the exact server reconfirm response authorizes displaying the explicit second confirmation.
export function competitionSaveErrorKind(error: unknown): 'reconfirm' | 'validation' | 'unknown' {
  const err = error as { code?: unknown; message?: unknown } | null;
  if (err?.code === '55000' && err.message === 'reconfirm required') return 'reconfirm';
  return err?.code === '22023' ? 'validation' : 'unknown';
}
