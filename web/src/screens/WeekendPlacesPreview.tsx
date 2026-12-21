import { useRef, useState } from 'react';
import { tr } from '../i18n';
import { fmtDate, coachError } from '../lib/coach';
import { supabase } from '../lib/supabase';

interface Preview {
  weekend_start: string; weekend_end: string; notify_enabled: boolean;
  enabled_count: number; unset_only_count: number;
  slots: { direction: 'ind_sat' | 'ind_sun' | 'goalkeeper'; starts_at: string; free: number }[];
}

export default function WeekendPlacesPreview() {
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const check = async () => {
    if (active.current) return;
    active.current = true; setBusy(true); setError(null); setData(null);
    try {
      const r = await supabase.rpc('booking_weekend_preview');
      if (r.error?.code === 'PGRST202') {
        setError(tr('Предпросмотр мест пока недоступен. Попробуйте позже.'));
        return;
      }
      if (r.error) throw new Error(r.error.message);
      if (!r.data || !Array.isArray(r.data.slots)) throw new Error('invalid response');
      setData(r.data as Preview);
    } catch (e) {
      setError(e instanceof Error ? coachError(e.message) : tr('Не удалось загрузить данные'));
    } finally { active.current = false; setBusy(false); }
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
