import { useEffect, useState } from 'react';
import { lang } from '../i18n';
import { supabase } from '../lib/supabase';

export function GuestIntake({ cid, slug }: { cid: string; slug: string | null }) {
  const en = lang() === 'en';
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function change(value: boolean | null) {
    setBusy(true);
    setFailed(false);
    try {
      const r = await supabase.rpc('camp_guest_intake', { cid, enabled: value });
      if (r.error?.code === '42501') return setEnabled(undefined);
      if (r.error || typeof r.data !== 'boolean') throw new Error();
      setEnabled(r.data);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void change(null); }, [cid]);
  if (failed) return <p role="alert">{en ? 'Check the saved link and dates.' : 'Проверьте сохранённую ссылку и даты.'}
    <button type="button" disabled={busy} onClick={() => void change(null)}>{en ? 'Reload' : 'Перечитать настройки'}</button></p>;
  if (enabled === undefined) return null;
  return <section className="ks-card">
    <h3>{en ? 'Guest applications' : 'Гостевые заявки'}</h3>
    {slug && <a href={`/camp/${slug}`} target="_blank" rel="noreferrer">/camp/{slug}</a>}
    <p>{en ? 'Closing invalidates unused codes and pauses approvals.' : 'Закрытие аннулирует неиспользованные коды и приостанавливает одобрение.'}</p>
    <button type="button" className="ks-btn secondary" disabled={busy || (!enabled && !slug)} onClick={() => void change(!enabled)}>
      {enabled ? (en ? 'Close guest intake' : 'Закрыть приём гостей') : (en ? 'Open guest intake' : 'Открыть приём гостей')}
    </button>
  </section>;
}
