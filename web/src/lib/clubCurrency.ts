import { supabase } from './supabase';
import { DEFAULT_ZONE, deviceZone, setClubZone } from './clubTime';
import { isCurrency, setCurrency, type CurrencyCode } from './currency';

// Загрузка валюты и часового пояса клуба (club_currency, миграции 0423 и 0429; docs/CLUB_CURRENCY_ACCEPTANCE.md Э2, Э3, docs/CLUB_TIME_ZONE_ACCEPTANCE.md Э3).
// Последнее значение хранится на устройстве вместе с владельцем: при сбое сети суммы не получают чужой знак, а занятия чужое время.
const STORE = 'ks-club-currency';
let owner: string | null = null;
let generation = 0;
let shown: Known = { code: 'GEL', zone: DEFAULT_ZONE };

interface Known { code: CurrencyCode; zone: string }
function saved(uid: string): Known | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { uid?: unknown; code?: unknown; zone?: unknown } | null;
    return v?.uid === uid && isCurrency(v.code) ? { code: v.code, zone: deviceZone(v.zone) ? String(v.zone) : DEFAULT_ZONE } : null;
  } catch {
    return null;
  }
}
function save(v: ({ uid: string } & Known) | null): void {
  try {
    if (v) localStorage.setItem(STORE, JSON.stringify(v));
    else localStorage.removeItem(STORE);
  } catch {
    /* хранилище недоступно: валюта придет с сервера */
  }
}

function use(v: Known): void {
  shown = v;
  setCurrency(v.code);
  setClubZone(v.zone);
}

/** timeZone null — 0429 еще не применена: пояс Тбилиси, менять нельзя. */
export interface ClubCurrencyState { currency: CurrencyCode; canChange: boolean; timeZone: string | null; canChangeZone: boolean }
/** Ответ сервера; missing — 0423 еще не применена. */
export async function readClubCurrency(): Promise<{ state: ClubCurrencyState | null; missing: boolean; error: unknown }> {
  try {
    const { data, error } = await supabase.rpc('club_currency');
    if (error) return { state: null, missing: error.code === 'PGRST202', error };
    const d = data as { currency?: unknown; can_change?: unknown; time_zone?: unknown; can_change_zone?: unknown } | null;
    if (!isCurrency(d?.currency) || (d.time_zone !== undefined && !deviceZone(d.time_zone))) return { state: null, missing: false, error: new Error('club_currency: unexpected answer') };
    return { state: { currency: d.currency, canChange: d.can_change === true, timeZone: d.time_zone === undefined ? null : String(d.time_zone), canChangeZone: d.can_change_zone === true }, missing: false, error: null };
  } catch (error) {
    return { state: null, missing: false, error };
  }
}

/** Перед первым экраном: ставит валюту и часовой пояс клуба. Возвращает ошибку, только если узнать их неоткуда. */
export async function loadClubCurrency(uid: string): Promise<unknown> {
  owner = uid;
  const g = ++generation;
  const r = await readClubCurrency();
  if (g !== generation) return null; // уже другой пользователь или новое сохранение
  if (r.state) {
    const now = { code: r.state.currency, zone: r.state.timeZone ?? DEFAULT_ZONE };
    save({ uid, ...now });
    use(now);
    return null;
  }
  const own = r.missing ? { code: 'GEL' as const, zone: DEFAULT_ZONE } : saved(uid);
  if (!own) return r.error;
  use(own);
  return null;
}

/** После сохранения в «Настройках клуба». */
export function clubCurrencySaved(code: CurrencyCode): void { changed({ ...shown, code }); }
export function clubZoneSaved(zone: string): void { changed({ ...shown, zone }); }
function changed(v: Known): void {
  generation += 1;
  if (owner) save({ uid: owner, ...v });
  use(v);
}

/** Вход, выход и смена пользователя (App.tsx). */
export function clubCurrencyAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  const id = session?.user?.id;
  if (ev !== 'SIGNED_OUT' && (!id || id === owner)) return;
  if (ev === 'SIGNED_OUT' || owner !== null) {
    generation += 1;
    owner = null;
    save(null);
    use({ code: 'GEL', zone: DEFAULT_ZONE });
  }
}

/** Для тестов. */
export function resetClubCurrency(): void {
  generation += 1;
  owner = null;
  use({ code: 'GEL', zone: DEFAULT_ZONE });
}
