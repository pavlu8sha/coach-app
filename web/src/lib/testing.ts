import { useEffect, useState, useSyncExternalStore } from 'react';
import { supabase } from './supabase';
import { tr } from '../i18n';

export interface Definition { id: string; name: string; unit: string; protocol: string | null }
export interface SheetSummary { id: string; definition_id: string; test_date: string; revision: number; published: boolean }
export interface Catalog { definitions: Definition[]; sheets: SheetSummary[] }
export type Measurement = number | string;
export interface SheetRow {
  player_id: string; full_name: string; value: Measurement | null; skipped: boolean; reason: string | null;
  previous_value: Measurement | null; previous_date: string | null;
}
export interface Sheet extends SheetSummary { name: string; unit: string; protocol: string | null; can_publish: boolean; rows: SheetRow[] }
export interface HistoryRow { definition_id: string; name: string; unit: string; protocol: string | null; test_date: string; value: Measurement | null; skipped: boolean }
export const clubDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const errorText = (e: unknown): string => {
  const info = e as { code?: string; message?: string } | null;
  const { message: m = '' } = info ?? {};
  if (info?.code === '42501' || /forbidden|unauthorized|permission|invalid roster/i.test(m)) return tr('Недостаточно прав для этого действия.');
  if (/stale|revision|conflict|published|already exists/i.test(m) || info?.code === '40001') return tr('Данные изменились. Загрузите ведомость заново перед продолжением.');
  return tr('Не удалось выполнить запрос. Проверьте соединение и попробуйте снова.');
};
export const denied = (e: unknown) => errorText(e) === tr('Недостаточно прав для этого действия.');
export async function testRpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data as T;
}

// Only an in-memory invalidation token. Never retain results or draft values across identities.
let actor: string | null | undefined;
let authEpoch = 0;
const watchers = new Set<() => void>();
export function testingAuthEvent(event: string, session: { user?: { id?: string } } | null) {
  const next = event === 'SIGNED_OUT' ? null : session?.user?.id;
  if (next === undefined || next === actor) return;
  actor = next; authEpoch++; watchers.forEach(fn => fn());
}
const subscribe = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
const snapshot = () => authEpoch;

// Never reuse rows from an earlier group, player or session, including the render before effects run.
export function useTestRead<T>(name: string, args: Record<string, string> = {}) {
  const [attempt, setAttempt] = useState(0);
  const params = JSON.stringify(args);
  const scope = useSyncExternalStore(subscribe, snapshot);
  const key = JSON.stringify([name, params, attempt, scope]);
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    if (actor === null) { setState({ key, error: tr('Недостаточно прав для этого действия.') }); return; }
    let live = true;
    void testRpc<T>(name, JSON.parse(params)).then(data => {
      if (live) setState(data == null ? { key, error: errorText(null) } : { key, data });
    }, e => { if (live) setState({ key, error: errorText(e) }); });
    return () => { live = false; };
  }, [name, params, key]);
  return { ...(state?.key === key ? state : {}), reload: () => setAttempt(a => a + 1) };
}

export interface InputRow { raw: string; skipped: boolean; reason: string }
export const inputRow = (row: SheetRow): InputRow => ({ raw: row.value == null ? '' : String(row.value), skipped: row.skipped, reason: row.reason ?? '' });
export function decimal(raw: string): string | null | undefined {
  const text = raw.trim().replace(',', '.');
  if (text === '') return null;
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(text)) return undefined;
  const [whole, frac] = text.split('.');
  const f = frac?.replace(/0+$/, '');
  return whole.replace(/^0+(?=\d)/, '') + (f ? '.' + f : '');
}
