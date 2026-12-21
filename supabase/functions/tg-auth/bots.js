// Вход через бота Kickstart или общий бот остальных клубов (#1236 этап 2, docs/SECOND_CLUB_BOTS_ACCEPTANCE.md, Л1).
// Одна база: какой бот подписал initData, тот бот и пришёл; клуб по боту выбирает база (auth_login_club, 0362).
import { validateInitData } from './init-data.js';

const name = v => {
  const s = String(v ?? '').trim().replace(/^@/, '');
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s) ? s : null;
};

/**
 * Боты из секретов функции: сначала бот Kickstart (TELEGRAM_BOT_TOKEN, имя TELEGRAM_BOT_USERNAME), затем общий бот
 * (TELEGRAM_SHARED_BOT_TOKEN и TELEGRAM_SHARED_BOT_USERNAME, только вместе). Без имени бота Kickstart клуб при входе
 * не выбирается (как до этапа 2).
 * @param {(k: string) => string | undefined} get
 * @returns {{name: string | null, token: string, shared?: boolean}[]}
 */
export function botsFromEnv(get) {
  const out = [];
  const main = String(get('TELEGRAM_BOT_TOKEN') ?? '');
  if (main) out.push({ name: name(get('TELEGRAM_BOT_USERNAME')), token: main });
  const shared = String(get('TELEGRAM_SHARED_BOT_TOKEN') ?? '');
  const sharedName = name(get('TELEGRAM_SHARED_BOT_USERNAME'));
  if (shared && sharedName) out.push({ name: sharedName, token: shared, shared: true });
  return out;
}

/**
 * Проверяет подпись токеном каждого бота по порядку. Подпись чужого бота даёт bad_hash; любая другая ошибка
 * (просрочена, нет пользователя) означает, что подпись совпала — она возвращается сразу, следующий токен не пробуется.
 */
export async function validateWithBots(initData, bots, opts) {
  if (!bots.length) return { ok: false, reason: 'empty' };
  let last = { ok: false, reason: 'bad_hash' };
  for (const b of bots) {
    const v = await validateInitData(initData, b.token, opts);
    if (v.ok) return { ...v, bot: b.name, shared: b.shared === true };
    if (v.reason !== 'bad_hash') return v;
    last = v;
  }
  return last;
}
