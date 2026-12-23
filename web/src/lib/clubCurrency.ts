import { supabase } from './supabase';
import { isCurrency, setCurrency, type CurrencyCode } from './currency';

// Загрузка валюты клуба (club_currency, миграция 0423; docs/CLUB_CURRENCY_ACCEPTANCE.md Э2, Э3).
// Последнее значение хранится на устройстве вместе с владельцем: при сбое сети суммы не получают чужой знак.
const STORE = 'ks-club-currency';
let owner: string | null = null;
let generation = 0;

function saved(uid: string): CurrencyCode | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { uid?: unknown; code?: unknown } | null;
    return v?.uid === uid && isCurrency(v.code) ? v.code : null;
  } catch {
    return null;
  }
}
function save(v: { uid: string; code: CurrencyCode } | null): void {
  try {
    if (v) localStorage.setItem(STORE, JSON.stringify(v));
    else localStorage.removeItem(STORE);
  } catch {
    /* хранилище недоступно: валюта придет с сервера */
  }
}

export interface ClubCurrencyState { currency: CurrencyCode; canChange: boolean }
/** Ответ сервера; missing — 0423 еще не применена. */
export async function readClubCurrency(): Promise<{ state: ClubCurrencyState | null; missing: boolean; error: unknown }> {
  try {
    const { data, error } = await supabase.rpc('club_currency');
    if (error) return { state: null, missing: error.code === 'PGRST202', error };
    const d = data as { currency?: unknown; can_change?: unknown } | null;
    if (!isCurrency(d?.currency)) return { state: null, missing: false, error: new Error('club_currency: unexpected answer') };
    return { state: { currency: d.currency, canChange: d.can_change === true }, missing: false, error: null };
  } catch (error) {
    return { state: null, missing: false, error };
  }
}

/** Перед первым экраном: ставит валюту клуба. Возвращает ошибку, только если валюту узнать неоткуда. */
export async function loadClubCurrency(uid: string): Promise<unknown> {
  owner = uid;
  const g = ++generation;
  const r = await readClubCurrency();
  if (g !== generation) return null; // уже другой пользователь или новое сохранение
  if (r.state) {
    save({ uid, code: r.state.currency });
    setCurrency(r.state.currency);
    return null;
  }
  const own = r.missing ? 'GEL' : saved(uid);
  if (!own) return r.error;
  setCurrency(own);
  return null;
}

/** После сохранения в «Настройках клуба». */
export function clubCurrencySaved(code: CurrencyCode): void {
  generation += 1;
  if (owner) save({ uid: owner, code });
  setCurrency(code);
}

/** Вход, выход и смена пользователя (App.tsx). */
export function clubCurrencyAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  const id = session?.user?.id;
  if (ev !== 'SIGNED_OUT' && (!id || id === owner)) return;
  if (ev === 'SIGNED_OUT' || owner !== null) {
    generation += 1;
    owner = null;
    save(null);
    setCurrency('GEL');
  }
}

/** Для тестов. */
export function resetClubCurrency(): void {
  generation += 1;
  owner = null;
  setCurrency('GEL');
}
