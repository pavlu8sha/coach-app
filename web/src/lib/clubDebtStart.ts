import { supabase } from './supabase';
import { DEBT_START_DEFAULT, isMonthStart, setDebtStart } from './debtSeason';

// Месяц начала долгов клуба (club_debt_start, миграция 0486; docs/acceptance/club-debt-start-0486.md).
// На устройстве не хранится: один человек может перейти в другой клуб, и месяц прежнего клуба показал бы чужие долги.
let generation = 0;

export interface ClubDebtStartState { month: string; canChange: boolean }
/** Ответ сервера; missing: 0486 еще не применена. */
export async function readClubDebtStart(): Promise<{ state: ClubDebtStartState | null; missing: boolean; error: unknown }> {
  try {
    const { data, error } = await supabase.rpc('club_debt_start');
    if (error) return { state: null, missing: error.code === 'PGRST202', error };
    const d = data as { debt_start?: unknown; can_change?: unknown } | null;
    if (!isMonthStart(d?.debt_start)) return { state: null, missing: false, error: new Error('club_debt_start: unexpected answer') };
    return { state: { month: d.debt_start, canChange: d.can_change === true }, missing: false, error: null };
  } catch (error) {
    return { state: null, missing: false, error };
  }
}

/** Перед первым экраном и после смены клуба. Сбой повторяется один раз; дальше возвращается ошибка: долги от чужого месяца не показываем. */
export async function loadClubDebtStart(): Promise<unknown> {
  const g = ++generation;
  setDebtStart(DEBT_START_DEFAULT);
  let r = await readClubDebtStart();
  if (!r.state && !r.missing && g === generation) r = await readClubDebtStart();
  if (g !== generation) return null; // уже другой пользователь, другой клуб или новое сохранение
  if (r.state) setDebtStart(r.state.month);
  return r.state || r.missing ? null : r.error;
}

/** Взять перед сохранением: результат применится, только если пользователь и клуб за это время не сменились. */
export const clubDebtStartScope = (): number => generation;
export function clubDebtStartSaved(month: string, scope: number): boolean {
  if (scope !== generation) return false;
  generation += 1;
  setDebtStart(month);
  return true;
}

/** После попытки сохранить месяц неизвестен, и перечитать его не вышло: App закрывает разделы ошибкой с повтором, долги по старому месяцу не считаются. */
let onLost: ((e: unknown) => void) | null = null;
export function onClubDebtStartLost(cb: (e: unknown) => void): () => void {
  onLost = cb;
  return () => { if (onLost === cb) onLost = null; };
}
export const clubDebtStartLost = (e: unknown): void => onLost?.(e);

/** Выход, смена пользователя и смена клуба (App.tsx, resetUserCaches). */
export function clubDebtStartReset(): void {
  generation += 1;
  setDebtStart(DEBT_START_DEFAULT);
}
