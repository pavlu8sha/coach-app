import { supabase } from './supabase';
import { tr } from '../i18n';

// Пол игрока для подписей участия в матче (#864, миграция 0332): у девочек «Играла / Не играла».
// Пол не указан, не загрузился или колонки еще нет — подписи как раньше, в мужском роде.
export type Sex = 'm' | 'f';

const asSex = (v: unknown): Sex | null => (v === 'm' || v === 'f' ? v : null);

/** Пол игроков по id. Ошибка или отклоненный запрос — пустая карта (экран работает, подписи как раньше). */
export async function loadPlayerSex(ids: string[]): Promise<Map<string, Sex>> {
  const out = new Map<string, Sex>();
  if (!ids.length) return out;
  try {
    const r = await supabase.from('players').select('id, sex').in('id', ids);
    if (r.error) return out;
    for (const p of (r.data ?? []) as { id: string; sex?: unknown }[]) {
      const s = asSex(p.sex);
      if (s) out.set(p.id, s);
    }
  } catch {
    // сбой сети: подписи как раньше
  }
  return out;
}

/** Поле «Пол» в форме: available=false, если колонка не читается (миграция еще не применена) — поле скрыто. */
export async function loadSexField(playerId: string | null): Promise<{ available: boolean; sex: Sex | null }> {
  try {
    const q = supabase.from('players').select('id, sex');
    const r = await (playerId ? q.eq('id', playerId) : q.limit(1));
    if (r.error) return { available: false, sex: null };
    const row = playerId ? ((r.data ?? []) as { sex?: unknown }[])[0] : undefined;
    return { available: true, sex: asSex(row?.sex) };
  } catch {
    return { available: false, sex: null };
  }
}

/** «Играл / Не играл», у девочек «Играла / Не играла». */
export const playedLabel = (played: boolean, sex?: Sex | null) =>
  sex === 'f' ? (played ? tr('Играла') : tr('Не играла')) : played ? tr('Играл') : tr('Не играл');

/** Строчная форма для плиток и строк: «играл» / «играла». */
export const playedWord = (sex?: Sex | null) => (sex === 'f' ? tr('играла') : tr('играл'));

/** Пометка лучшего игрока матча в строке результата. */
export const bestMark = (sex?: Sex | null) => (sex === 'f' ? tr('· ★ Лучшая') : tr('· ★ Лучший'));
