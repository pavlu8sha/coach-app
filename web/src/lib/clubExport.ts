import { lang } from '../i18n';
import { SUPABASE_URL, supabase } from './supabase';

// Выгрузка данных клуба (0447, Edge Function club-export). Права и частоту проверяет база от имени пользователя.
export type ExportError = 'forbidden' | 'too_many' | 'not_installed' | 'incomplete' | 'network' | 'other';
export type ExportAnswer = { ok: true; url: string; seconds: number } | { ok: false; error: ExportError };

const KNOWN: ExportError[] = ['forbidden', 'too_many', 'not_installed', 'incomplete'];

export async function createClubExport(): Promise<ExportAnswer> {
  try {
    const { data } = await supabase.auth.getSession();
    const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
    const res = await fetch(`${SUPABASE_URL}/functions/v1/club-export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}`, ...(key ? { apikey: key } : {}) },
      body: JSON.stringify({ action: 'create', lang: lang() }),
    });
    const body = (await res.json().catch(() => ({}))) as { url?: unknown; expires_in?: unknown; error?: unknown };
    if (res.ok && typeof body.url === 'string' && /^https?:\/\//.test(body.url)) return { ok: true, url: body.url, seconds: Number(body.expires_in) || 60 };
    if (res.status === 404) return { ok: false, error: 'not_installed' }; // функция еще не развернута
    return { ok: false, error: KNOWN.find(k => k === body.error) ?? 'other' };
  } catch {
    return { ok: false, error: 'network' };
  }
}
