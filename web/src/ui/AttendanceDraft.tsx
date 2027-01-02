import { useContext, useEffect, useRef, useState } from 'react';
import { DraftOwner, draftSlot, type Delta } from '../lib/attendanceDraft';
import { tr } from '../i18n';

type Slot = Awaited<ReturnType<typeof draftSlot>>;
type Mode = 'loading' | 'off' | 'found' | 'working' | 'active' | 'error';

export default function AttendanceDraft({ kind, session, changes, blocked, restore }: {
  kind: string; session: string; changes: Delta[]; blocked: boolean;
  restore: (changes: Delta[]) => void;
}) {
  const owner = useContext(DraftOwner);
  const [mode, setMode] = useState<Mode>('loading');
  const [attempt, retry] = useState(0);
  const slot = useRef<Slot | null>(null);
  const queue = useRef(Promise.resolve());
  const [saved, setSaved] = useState('');
  const snapshot = JSON.stringify(changes);
  const latest = useRef({ snapshot, blocked });
  latest.current = { snapshot, blocked };
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let live = true;
    setMode('loading');
    queue.current = Promise.resolve();
    void draftSlot(owner, kind, session).then(value => {
      if (live) {
        slot.current = value;
        setMode(value.exists ? 'found' : 'off');
      }
    }).catch(() => { if (live) setMode('error'); });
    return () => { live = false; slot.current = null; window.clearTimeout(timer.current); };
  }, [owner, kind, session, attempt]);

  useEffect(() => {
    const value = slot.current;
    if (!value || mode !== 'active') return;
    queue.current = queue.current.then(() => value.write(JSON.parse(snapshot))).then(() => {
      if (slot.current === value) setSaved(snapshot);
    }).catch(() => { if (slot.current === value) setMode('error'); });
  }, [snapshot, mode]);

  const enable = async () => {
    const value = slot.current;
    if (!value || mode === 'working') return;
    setMode('working');
    try {
      const previous = await value.unlock();
      if (slot.current !== value) return;
      if (value.exists && (latest.current.snapshot !== '[]' || latest.current.blocked)) {
        setMode('found');
        return;
      }
      if (value.exists) restore(previous);
      setSaved('');
      setMode('active');
      timer.current = window.setTimeout(() => {
        if (slot.current === value) retry(n => n + 1);
      }, value.remaining());
    } catch { if (slot.current === value) setMode('error'); }
  };
  const remove = async () => {
    const value = slot.current;
    if (!value) return;
    setMode('working');
    try {
      await queue.current;
      await value.remove();
      if (slot.current === value) retry(n => n + 1);
    } catch { if (slot.current === value) setMode('error'); }
  };
  if (mode === 'loading') return null;
  if (mode === 'working') return <p role="status">{tr('Загрузка')}</p>;
  if (mode === 'error') return <p role="alert">{tr('Черновик недоступен. Не закрывайте экран.')}
    {' '}<button type="button" className="ks-link" onClick={() => retry(n => n + 1)}>{tr('Повторить')}</button>
    {slot.current && <button type="button" className="ks-link" onClick={remove}>{tr('Удалить черновик')}</button>}</p>;
  return <div className="muted">
    {mode === 'off' && <button type="button" className="ks-link" disabled={blocked} onClick={enable}>
      {tr('Личное устройство · хранить черновик до 12 часов')}
    </button>}
    {mode === 'found' && <button type="button" className="ks-link" disabled={blocked || !!changes.length} onClick={enable}>
      {tr('Восстановить черновик через интернет')}
    </button>}
    {mode === 'active' && <span role="status">{saved !== snapshot ? tr('Загрузка') :
      changes.length ? tr('Черновик на устройстве. Проверьте отметки и сохраните занятие.') : tr('Защита черновика включена')}</span>}
    {mode !== 'off' && <button type="button" className="ks-link" disabled={blocked} onClick={remove}>{tr('Удалить черновик')}</button>}
  </div>;
}
