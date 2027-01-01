import { supabase } from './supabase';
import { DEBT_START_DEFAULT, isMonthStart, setDebtStart } from './debtSeason';

// Месяц начала долгов клуба (club_debt_start, миграция 0486; docs/acceptance/club-debt-start-0486.md).
// Последнее значение хранится на устройстве вместе с владельцем: при сбое сети чужой месяц не подставляется.
const STORE = 'ks-club-debt-start';
let owner: string | null = null;
let generation = 0;

function saved(uid: string): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { uid?: unknown; month?: unknown } | null;
    return v?.uid === uid && isMonthStart(v.month) ? v.month : null;
  } catch {
    return null;
  }
}
function keep(month: string): void {
  try {
    if (owner) localStorage.setItem(STORE, JSON.stringify({ uid: owner, month }));
  } catch {
    /* хранилище недоступно: месяц придет с сервера */
  }
}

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

/** Перед первым экраном. Возвращает ошибку, только если узнать месяц неоткуда: долги от чужого месяца не показываем. */
export async function loadClubDebtStart(uid: string): Promise<unknown> {
  owner = uid;
  const g = ++generation;
  const r = await readClubDebtStart();
  if (g !== generation) return null; // уже другой пользователь или новое сохранение
  const month = r.state?.month ?? (r.missing ? DEBT_START_DEFAULT : saved(uid));
  if (!month) return r.error;
  if (r.state) keep(month);
  setDebtStart(month);
  return null;
}

/** После сохранения в «Настройках клуба». */
export function clubDebtStartSaved(month: string): void {
  generation += 1;
  keep(month);
  setDebtStart(month);
}
