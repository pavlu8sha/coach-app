import { useEffect, useState } from 'react';
import { clubEventErr, deadlineText } from '../lib/clubEvents';
import { supabase } from '../lib/supabase';
import { SwitchRow } from '../ui/components';
import { tr } from '../i18n';

type Result = { data?: unknown; error?: { message: string; code?: string } | null };
interface Access { current: () => boolean; read: (build: () => any) => PromiseLike<Result>; rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<Result> }
interface Saved { parent_signup: boolean; cancel_deadline: string | null }

/** #1353: запись родителями у одного мероприятия. По умолчанию выключена; срок отмены необязателен (без него действует «Запись до»). */
export default function EventParentSignup({ eventId, signupDeadline, access }: { eventId: string; signupDeadline: string | null; access: Access }) {
  const { current, read, rpc } = access;
  const [saved, setSaved] = useState<Saved | null>(null);
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let active = true;
    void read(() => supabase.from('club_events').select('parent_signup, cancel_deadline').eq('id', eventId).maybeSingle()).then(r => {
      if (!active || !current()) return;
      const d = r.data as Saved | null | undefined;
      if (r.error || !d) {
        // до миграции 0438 колонок нет: раздел не показываем, остальное мероприятие работает как раньше
        if (r.error && r.error.code !== '42703') setMsg({ ok: false, text: tr('Не удалось загрузить настройку записи родителями.') });
        return;
      }
      if (typeof d.parent_signup !== 'boolean') return;
      setSaved(d);
      setUntil(d.cancel_deadline?.slice(0, 16) ?? '');
    });
    return () => { active = false; };
  }, [eventId, current, read]);

  const save = async (open: boolean, deadline: string) => {
    if (busy || !saved) return;
    setBusy(true);
    setMsg(null);
    const r = await rpc('club_event_signup_set', { p_id: eventId, p_open: open, p_cancel_deadline: deadline || null });
    if (!current()) return;
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: clubEventErr(r.error.message) });
    setSaved({ parent_signup: open, cancel_deadline: deadline || null });
    setMsg({ ok: true, text: open ? tr('Сохранено. Родители видят мероприятие и записывают своих детей.') : tr('Сохранено. Запись родителями закрыта, прежние записи остались.') });
  };

  if (!saved) return msg ? <p className="error" role="alert">{msg.text}</p> : null;
  const changed = until !== (saved.cancel_deadline?.slice(0, 16) ?? '');
  return (
    <section className="ks-card" aria-label={tr('Запись родителями')} style={{ margin: '12px 0' }}>
      <SwitchRow id={`parent-signup-${eventId}`} label={tr('Родители записывают детей сами')} checked={saved.parent_signup} disabled={busy} onChange={v => void save(v, saved.cancel_deadline?.slice(0, 16) ?? '')} />
      {saved.parent_signup && (
        <>
          <label className="field">{tr('Отмена родителем до')}<input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} /></label>
          <p className="muted" style={{ fontSize: 13, margin: '4px 0 0' }}>
            {signupDeadline ? tr('Пусто: до срока записи, {x}.', { x: deadlineText(signupDeadline) }) : tr('Пусто: до начала мероприятия.')}
          </p>
          {changed && <button type="button" className="ks-btn sm" disabled={busy} style={{ marginTop: 8 }} onClick={() => void save(true, until)}>{tr('Сохранить')}</button>}
        </>
      )}
      {msg && <p className={msg.ok ? 'ks-ok' : 'error'} role="status">{msg.text}</p>}
    </section>
  );
}
