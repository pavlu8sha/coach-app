import { useEffect, useState, type ReactNode } from 'react';
import { coachError, fmtShort, hm, isoDow } from '../lib/coach';
import { canonicalLocation } from '../lib/branches';
import { supabase } from '../lib/supabase';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { Failure, Loading } from './Message';

// Изменение времени или отмена групповой тренировки на один день (0280, docs/SCHEDULE_DAY_CHANGE_ACCEPTANCE.md, ДС-15, ДС-16).
// Режим экрана (не отдельная страница): закрывается через BackNav. Права и проверки даты и слота делает база.
export interface DayChangeSlot { id?: string; weekday: number; starts_at: string; ends_at?: string | null; location?: string | null; kind: string }
interface Change { id: string; slot_id: string; orig_starts: string; new_starts: string | null; new_ends: string | null; new_location: string | null; cancelled: boolean; note: string | null; notified_at: string | null }
interface Preview { families: number; children: number; notify_enabled: boolean; text: string }
interface Saved { queued: number; notify_enabled: boolean; changed: boolean }

const DAYS = ['', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const fam = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'семья' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'семьи' : 'семей');
const rpcError = (e: { message: string }) => coachError(e.message);

export default function DayChange({ groupId, groupName, date: initialDate, slots, onBack, onSaved }: {
  groupId: string; groupName: string; date: string; slots: DayChangeSlot[]; onBack: () => void; onSaved: () => void;
}) {
  const { ask, dialog: confirmDialog } = useConfirm();
  const [date, setDate] = useState(initialDate);
  const [stage, setStage] = useState<'form' | 'preview'>('form');
  const [existing, setExisting] = useState<Change | null | undefined>(undefined); // undefined: грузится
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [slotId, setSlotId] = useState('');
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [place, setPlace] = useState('');
  const [cancelled, setCancelled] = useState(false);
  const [note, setNote] = useState('');
  const [notify, setNotify] = useState(true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const dow = isoDow(date);
  const daySlots = slots.filter(s => s.kind === 'Групповая' && s.weekday === dow && s.id);
  const slot = daySlots.find(s => s.id === slotId) ?? daySlots[0];

  // Уже сохранённое изменение на дату (таблица закрыта, читаем функцией). Поля формы заполняются в том же обновлении, что и найденное изменение:
  // форма не показывается пустой на один кадр.
  useEffect(() => {
    let off = false;
    setExisting(undefined);
    setLoadError(null);
    void (async () => {
      const r = await supabase.rpc('schedule_day_changes_list', { g: groupId, d_from: date, d_to: date });
      if (off) return;
      if (r.error) return setLoadError(rpcError(r.error));
      const c = ((r.data ?? []) as Change[]).find(x => !slot || x.slot_id === slot.id) ?? null;
      setCancelled(c?.cancelled ?? false);
      setStarts(hm(c?.new_starts ?? slot?.starts_at ?? null));
      setEnds(hm(c ? c.new_ends : slot?.ends_at ?? null));
      setPlace(c?.new_location ?? '');
      setNote(c?.note ?? '');
      setStage('form');
      setPreview(null);
      setError(null);
      setExisting(c);
    })();
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, date, slot?.id, reload]);

  const args = () => ({
    g: groupId, d: date, slot: slot?.id, starts: cancelled ? null : starts || null, ends: cancelled ? null : ends || null,
    loc: cancelled ? null : place.trim() || null, cancel: cancelled, note: note.trim() || null,
  });

  const check = () => {
    if (!slot) return setError('В этот день недели у группы нет групповой тренировки по расписанию.');
    if (!cancelled && !starts) return setError('Укажите новое время начала или отмените тренировку.');
    if (!cancelled && ends && ends <= starts) return setError('Окончание должно быть позже начала.');
    setBusy(true);
    setError(null);
    void (async () => {
      const r = await supabase.rpc('schedule_day_change_preview', args());
      setBusy(false);
      if (r.error) return setError(rpcError(r.error));
      setPreview(r.data as Preview);
      setStage('preview');
    })();
  };

  const save = (withNotify: boolean) => {
    setBusy(true);
    setError(null);
    void (async () => {
      const r = await supabase.rpc('schedule_day_change_set', { ...args(), notify: withNotify });
      setBusy(false);
      if (r.error) return setError(rpcError(r.error));
      const s = r.data as Saved;
      setDone(!s.changed ? 'Ничего не изменилось: такое время уже сохранено.' : s.queued > 0 ? `Сохранено. Сообщение поставлено в очередь: ${s.queued} ${fam(s.queued)}.` : 'Сохранено. Родителям сообщение не отправлялось.');
      onSaved();
    })();
  };

  const reset = async () => {
    if (!existing || !slot) return;
    const told = existing.notified_at !== null;
    if (!(await ask({
      title: 'Вернуть обычное время?', lines: [['Группа', groupName], ['День', `${DAYS[dow]} ${fmtShort(date)}`], ['Обычное время', hm(slot.starts_at)]],
      note: told ? 'Родителям, которых уже оповестили, уйдёт сообщение «снова в обычное время» (если рассылка включена).' : 'Родителям сообщение не отправлялось, поэтому и теперь не уйдёт.', confirmLabel: 'Вернуть',
    }))) return;
    setBusy(true);
    setError(null);
    const r = await supabase.rpc('schedule_day_change_clear', { g: groupId, d: date, slot: slot.id, notify: told });
    setBusy(false);
    if (r.error) return setError(rpcError(r.error));
    setDone('Обычное время возвращено.');
    onSaved();
  };

  // «Назад» из предпросмотра возвращает к форме, из формы закрывает режим
  const back = () => (stage === 'preview' && !done ? setStage('form') : onBack());

  if (loadError) return <><BackNav onBack={onBack} /><Failure title="Не удалось загрузить изменения дня" text={loadError} onRetry={() => setReload(n => n + 1)} /></>;
  if (existing === undefined) return <><BackNav onBack={onBack} /><Loading title="Время на один день" /></>;

  if (done) {
    return (
      <main className="page">
        <BackNav onBack={onBack} />
        <h1>Время на один день</h1>
        <p className="ks-ok" role="status">{done}</p>
        <button type="button" className="ks-btn" onClick={onBack}>Готово</button>
      </main>
    );
  }

  const canNotify = !!preview && preview.notify_enabled && preview.families > 0;
  return (
    <main className="page">
      <BackNav onBack={back} />
      <h1>Время на один день</h1>
      <p className="muted">{groupName}</p>

      {stage === 'form' && (
        <div className="ks-card">
          <label className="field">
            Дата
            <input type="date" aria-label="Дата" value={date} onChange={e => e.target.value && setDate(e.target.value)} />
          </label>
          {!slot ? (
            <p className="muted">В этот день недели у группы нет групповой тренировки по расписанию.</p>
          ) : (
            <>
              {daySlots.length > 1 && (
                <label className="field">
                  Тренировка
                  <select aria-label="Тренировка" value={slot.id} onChange={e => setSlotId(e.target.value)}>
                    {daySlots.map(s => <option key={s.id} value={s.id}>{hm(s.starts_at)}{s.ends_at ? `–${hm(s.ends_at)}` : ''}</option>)}
                  </select>
                </label>
              )}
              <p className="muted">Обычно: {DAYS[dow]} {hm(slot.starts_at)}{slot.ends_at ? `–${hm(slot.ends_at)}` : ''}{slot.location ? ` · ${canonicalLocation(slot.location)}` : ''}</p>
              <label className="ks-check">
                <input type="checkbox" checked={cancelled} onChange={e => setCancelled(e.target.checked)} />
                <span>Отменить тренировку в этот день</span>
              </label>
              {!cancelled && (
                <>
                  <div className="two">
                    <label className="field">
                      Начало
                      <input type="time" aria-label="Начало" value={starts} onChange={e => setStarts(e.target.value)} />
                    </label>
                    <label className="field">
                      Конец
                      <input type="time" aria-label="Конец" value={ends} onChange={e => setEnds(e.target.value)} />
                    </label>
                  </div>
                  <label className="field">
                    Место (если изменилось)
                    <input aria-label="Место" value={place} onChange={e => setPlace(e.target.value)} />
                  </label>
                </>
              )}
              <label className="field">
                Комментарий родителям (необязательно)
                <input aria-label="Комментарий" value={note} maxLength={200} onChange={e => setNote(e.target.value)} />
              </label>
              <label className="ks-check">
                <input type="checkbox" checked={notify} onChange={e => setNotify(e.target.checked)} />
                <span>Оповестить родителей</span>
              </label>
              {error && <p className="error" role="alert">{error}</p>}
              <div className="ks-btns">
                <button type="button" className="ks-btn" disabled={busy} onClick={check}>Проверить сообщение</button>
                {existing && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void reset()}>Вернуть обычное время</button>}
              </div>
            </>
          )}
        </div>
      )}

      {stage === 'preview' && preview && (
        <div className="ks-card">
          <h2>Проверьте сообщение</h2>
          <p style={{ whiteSpace: 'pre-wrap' }}>{preview.text}</p>
          <p className="muted">
            {preview.families > 0 ? `Получат: ${preview.families} ${fam(preview.families)}, детей: ${preview.children}.` : 'Получателей нет: в группе нет детей с подтверждённой связью и включёнными уведомлениями.'}
          </p>
          {!preview.notify_enabled && <p className="muted" role="note">Рассылка по расписанию выключена в настройках клуба: изменение сохранится и будет видно в приложении, но сообщения не уйдут.</p>}
          {!notify && <p className="muted" role="note">Галочка «Оповестить родителей» снята: сообщение не отправится.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="ks-btns" style={{ display: 'grid', gap: 8 }}>
            {notify && canNotify ? (
              <>
                <button type="button" className="ks-btn" disabled={busy} onClick={() => save(true)}>Сохранить и оповестить {preview.families} {fam(preview.families)}</button>
                <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => save(false)}>Сохранить без оповещения</button>
              </>
            ) : (
              <button type="button" className="ks-btn" disabled={busy} onClick={() => save(false)}>Сохранить</button>
            )}
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setStage('form')}>Изменить</button>
          </div>
        </div>
      )}
      {confirmDialog}
    </main>
  );
}

// Полоса над «Отметками»: время дня изменено или тренировка отменена; кнопка «Изменить время на этот день».
// Пока тренировка отменена, отметки (children) не показываются: база их всё равно не откроет. Сбой загрузки отметкам не мешает.
export function DayChangeGate({ gid, date, canChange, onOpen, children }: { gid: string; date: string; canChange: boolean; onOpen: () => void; children: ReactNode }) {
  const [changes, setChanges] = useState<Pick<Change, 'orig_starts' | 'new_starts' | 'new_ends' | 'cancelled'>[] | null>(null);
  useEffect(() => {
    let off = false;
    void (async () => {
      const r = await supabase.rpc('schedule_day_changes_list', { g: gid, d_from: date, d_to: date });
      if (!off) setChanges(r.error || !Array.isArray(r.data) ? [] : (r.data as Change[]));
    })();
    return () => { off = true; };
  }, [gid, date]);
  const c = changes?.[0];
  return (
    <>
      {c ? (
        <div className="ks-card" role="note" aria-label="Изменение на день" style={{ marginBottom: 12 }}>
          <b>{c.cancelled ? 'Тренировка в этот день отменена' : `Время изменено: ${hm(c.new_starts)}${c.new_ends ? `–${hm(c.new_ends)}` : ''} вместо ${hm(c.orig_starts)}`}</b>
          {c.cancelled && <p className="muted" style={{ margin: '4px 0 0' }}>Отметки не открываются, пока тренировка отменена.</p>}
          {canChange && <div className="ks-btns" style={{ marginTop: 8 }}><button type="button" className="ks-btn secondary sm" onClick={onOpen}>Изменить</button></div>}
        </div>
      ) : (
        canChange && <button type="button" className="ks-link" style={{ marginBottom: 12 }} onClick={onOpen}>Изменить время на этот день</button>
      )}
      {!c?.cancelled && children}
    </>
  );
}
