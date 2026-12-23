import { useLayoutEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { fmtDate, coachError } from '../lib/coach';
import { supabase } from '../lib/supabase';

interface Preview {
  club_id: string;
  weekend_start: string; weekend_end: string; notify_enabled: boolean;
  enabled_count: number; unset_only_count: number;
  slots: { direction: 'ind_sat' | 'ind_sun' | 'goalkeeper'; starts_at: string; free: number }[];
}

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  v.slice(0, 4) !== '0000' && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) &&
  new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const exactKeys = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(v, key));
const parse = (v: unknown, expectedClubId: string): Preview | null => {
  if (!record(v) || !exactKeys(v, ['club_id', 'weekend_start', 'weekend_end', 'notify_enabled', 'enabled_count', 'unset_only_count', 'slots']) ||
      v.club_id !== expectedClubId ||
      !date(v.weekend_start) || !date(v.weekend_end) ||
      new Date(v.weekend_start + 'T00:00:00Z').getUTCDay() !== 6 ||
      Date.parse(v.weekend_end + 'T00:00:00Z') - Date.parse(v.weekend_start + 'T00:00:00Z') !== 86400000 ||
      typeof v.notify_enabled !== 'boolean' || !count(v.enabled_count) ||
      !count(v.unset_only_count) || !Array.isArray(v.slots) ||
      (!v.notify_enabled && (v.enabled_count !== 0 || v.unset_only_count !== 0)) ||
      (v.slots.length === 0 && (v.enabled_count !== 0 || v.unset_only_count !== 0))) return null;
  if (v.slots.some(s => !record(s) || !exactKeys(s, ['direction', 'starts_at', 'free']) ||
    typeof s.direction !== 'string' || !['ind_sat', 'ind_sun', 'goalkeeper'].includes(s.direction) ||
    typeof s.starts_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?$/.test(s.starts_at) ||
    ![v.weekend_start, v.weekend_end].includes(s.starts_at.slice(0, 10)) ||
    (s.direction === 'ind_sat' && s.starts_at.slice(0, 10) !== v.weekend_start) ||
    (s.direction === 'ind_sun' && s.starts_at.slice(0, 10) !== v.weekend_end) ||
    !count(s.free) || s.free < 1 || s.free > 100)) return null;
  return v as unknown as Preview;
};

export default function WeekendPlacesPreview({ expectedClubId }: { expectedClubId: string | null }) {
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  // undefined means no identity has been observed; null is a known signed-out session.
  const actor = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    const sub = supabase.auth.onAuthStateChange?.((event, session) => {
      const next = session?.user?.id ?? null;
      if (event === 'INITIAL_SESSION' && actor.current === undefined) { actor.current = next; return; }
      if (next !== actor.current || event === 'SIGNED_OUT') {
        actor.current = next; sequence.current++;
        active.current?.abort(); active.current = null;
        setData(null); setError(null); setBusy(false);
      }
    });
    return () => { sequence.current++; active.current?.abort(); active.current = null; sub?.data.subscription.unsubscribe(); };
  }, []);
  const check = async () => {
    if (active.current) return;
    const request = new AbortController();
    active.current = request; setBusy(true); setError(null); setData(null);
    const seq = ++sequence.current;
    const current = () => sequence.current === seq && active.current === request && !request.signal.aborted;
    const fail = () => setError(tr('Не удалось загрузить данные'));
    try {
      if (!expectedClubId) { fail(); return; }
      const before = await supabase.auth.getUser();
      if (!current()) return;
      const uid = before.data.user?.id;
      if (before.error || !uid || (actor.current !== undefined && actor.current !== uid)) { fail(); return; }
      actor.current = uid;
      const session = await supabase.auth.getSession();
      if (!current()) return;
      const token = session.data.session?.access_token;
      if (session.error || session.data.session?.user?.id !== uid || typeof token !== 'string' || !token) { fail(); return; }
      // Validate the exact token that will be attached to the lazy RPC builder, not merely cached session.user.
      const pinned = await supabase.auth.getUser(token);
      if (!current()) return;
      if (pinned.error || pinned.data.user?.id !== uid) { fail(); return; }
      // Profile reads fence stale shells; the RPC independently proves the club in the same statement as its summary.
      const readClub = () => supabase.from('users').select('id, club_id, is_admin').eq('id', uid)
        .setHeader('Authorization', `Bearer ${token}`).abortSignal(request.signal).maybeSingle();
      const profile = await readClub();
      if (!current()) return;
      if (profile.error || profile.data?.id !== uid || profile.data.club_id !== expectedClubId || profile.data.is_admin !== true) { fail(); return; }
      const r = await supabase.rpc('booking_weekend_preview', { p_club: expectedClubId })
        .setHeader('Authorization', `Bearer ${token}`).abortSignal(request.signal);
      if (!current()) return;
      const after = await supabase.auth.getUser();
      if (!current()) return;
      if (after.error || after.data.user?.id !== uid) { fail(); return; }
      if (r.error?.code === 'PGRST202') {
        setError(tr('Предпросмотр мест пока недоступен. Попробуйте позже.'));
        return;
      }
      if (r.error) throw new Error(r.error.message);
      const profileAfter = await readClub();
      if (!current()) return;
      if (profileAfter.error || profileAfter.data?.id !== uid || profileAfter.data.club_id !== expectedClubId || profileAfter.data.is_admin !== true) { fail(); return; }
      const next = parse(r.data, expectedClubId);
      if (!next) { fail(); return; }
      setData(next);
    } catch (e) {
      if (current()) setError(e instanceof Error ? coachError(e.message) : tr('Не удалось загрузить данные'));
    } finally { if (current()) { active.current = null; setBusy(false); } }
  };
  return <section>
    <h2>{tr('Свободные места на выходных')}</h2>
    <p className="muted">{tr('Предпросмотр индивидуальных и вратарских занятий. Сообщения не отправляются.')}</p>
    <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void check()}>
      {busy ? tr('Загрузка…') : tr('Проверить свободные места')}
    </button>
    {error && <p className="error" role="alert">{error}</p>}
    {data && <div aria-live="polite">
      <h3>{fmtDate(data.weekend_start)} – {fmtDate(data.weekend_end)}</h3>
      {data.slots.length ? <ul>{data.slots.map((s,i) => <li key={i}>
        {s.direction === 'goalkeeper' ? tr('Вратарская') : tr('Индивидуальная')} · {fmtDate(s.starts_at.slice(0,10))} {s.starts_at.slice(11,16)} · {tr('Свободных мест: {n}', { n:s.free })}
      </li>)}</ul> : <p>{tr('Нет мест для общей рассылки.')}</p>}
      {!data.notify_enabled ? <p>{tr('Уведомления о записи выключены в клубе.')}</p> : data.slots.length > 0 && <>
        <p>{tr('Родителей с включенной настройкой: {n}', { n:data.enabled_count })}</p>
        <p>{tr('Родителей без сохраненного выбора: {n}', { n:data.unset_only_count })}</p>
        <small>{tr('Родитель учитывается один раз. Отсутствие выбора не означает подписку.')}</small>
      </>}
    </div>}
  </section>;
}
