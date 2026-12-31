import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { errMsg } from './coach';

/** Кого можно выбрать на тренировку, в расписание и в штат матча (0386): name пишется в учет, display_name — имя карточки. */
export interface TrainerOption { name: string; display_name: string; card: boolean; groups: string[] }

/** null: миграция 0386 еще не применена, экран берет имена прежним способом. Остальные ошибки пробрасываются. */
export async function loadTrainerOptions(): Promise<TrainerOption[] | null> {
  const r = await supabase.rpc('trainer_options');
  if (r.error) {
    if (r.error.code === 'PGRST202' || r.error.message.includes('Could not find the function')) return null;
    throw r.error;
  }
  if (!Array.isArray(r.data)) throw new Error('trainer options unavailable');
  return r.data as TrainerOption[];
}

/** Подпись: имя в учете и, если карточка названа иначе, имя карточки. */
export const trainerLabel = (name: string, options: TrainerOption[] | null | undefined) => {
  const o = options?.find(x => x.name === name);
  return o && o.display_name !== name ? `${name} (${o.display_name})` : name;
};

/** Тренеры, записанные в расписании строкой через запятую или точку с запятой. */
export const splitCoaches = (s: string | null) => (s ?? '').split(/[,;]/).map(x => x.trim()).filter(Boolean);

/** undefined — загрузка, null — 0386 не применена. */
export function useTrainerOptions(enabled = true) {
  const [options, setOptions] = useState<TrainerOption[] | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    loadTrainerOptions().then(o => { if (live) setOptions(o); }, e => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [enabled, attempt]);
  return { options, error, retry: () => { setError(null); setAttempt(n => n + 1); } };
}
