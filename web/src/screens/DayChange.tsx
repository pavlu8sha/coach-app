import { useEffect, useState, type ReactNode } from 'react';
import { coachError, fmtShort, hm, isoDow } from '../lib/coach';
import { canonicalLocation } from '../lib/branches';
import { supabase } from '../lib/supabase';
import { useTodayMutations } from '../lib/todayMutationScope';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { Failure, Loading } from './Message';
import { tr, trn } from '../i18n';

// Изменение времени или отмена групповой тренировки на один день (0280, docs/SCHEDULE_DAY_CHANGE_ACCEPTANCE.md, ДС-15, ДС-16).
// Режим экрана (не отдельная страница): закрывается через BackNav. Права и проверки даты и слота делает база.
export interface DayChangeSlot { id?: string; weekday: number; starts_at: string; ends_at?: string | null; location?: string | null; kind: string }
interface Change { id: string; slot_id: string; orig_starts: string; new_starts: string | null; new_ends: string | null; new_location: string | null; cancelled: boolean; note: string | null; notified_at: string | null }
interface Preview { families: number; children: number; notify_enabled: boolean; text: string }
interface Saved { queued: number; notify_enabled: boolean; changed: boolean }

const DAYS = ['', tr('пн'), tr('вт'), tr('ср'), tr('чт'), tr('пт'), tr('сб'), tr('вс')];
const fam = (n: number) => trn(n, ['семья', 'семьи', 'семей'], ['family', 'families'], 'ოჯახი');
// «оповестить 101 семью»: винительный падеж для кнопки
const famAcc = (n: number) => trn(n, ['семью', 'семьи', 'семей'], ['family', 'families'], 'ოჯახი');
const rpcError = (e: { message: string }) => coachError(e.message);

export default function DayChange({ groupId, groupName, date: initialDate, slots, onBack, onSaved }: {
  groupId: string; groupName: string; date: string; slots: DayChangeSlot[]; onBack: () => void; onSaved: () => void;
}) {
  const { isCurrent, mutate } = useTodayMutations();
  const { ask, dialog: confirmDialog } = useConfirm();
  const [date, setDate] = useState(initialDate);
  const [stage, setStage] = useState<'form' | 'preview'>('form');
  const [existing, setExisting] = useState<Change | null | undefined>(undefined); // undefined: грузится
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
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
  // Сессия дня одна на группу (ключ ATT|дата, open_session берет самый ранний групповой слот): на один день меняется только он, сервер держит то же правило.
  const allDaySlots = slots.filter(s => s.kind === 'Групповая' && s.weekday === dow && s.id).sort((a, b) => a.starts_at.localeCompare(b.starts_at) || (a.id ?? '').localeCompare(b.id ?? ''));
  const daySlots = allDaySlots.slice(0, 1);
  const slot = daySlots[0];

  // Уже сохраненное изменение на дату (таблица закрыта, читаем функцией). Поля формы заполняются в том же обновлении, что и найденное изменение:
  // форма не показывается пустой на один кадр.
  useEffect(() => {
    let off = false;
    setExisting(undefined);
    setLoadError(null);
    void (async () => {
      if (!isCurrent()) return;
      const r = await supabase.rpc('schedule_day_changes_list', { g: groupId, d_from: date, d_to: date });
      if (off || !isCurrent()) return;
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
  }, [groupId, date, slot?.id, reload, isCurrent]);

  const args = () => ({
    g: groupId, d: date, slot: slot?.id, starts: cancelled ? null : starts || null, ends: cancelled ? null : ends || null,
    loc: cancelled ? null : place.trim() || null, cancel: cancelled, note: note.trim() || null,
  });

  const check = () => {
    if (!isCurrent()) return;
    if (!slot) return setError(tr('В этот день недели у группы нет групповой тренировки по расписанию.'));
    if (!cancelled && !starts) return setError(tr('Укажите новое время начала или отмените тренировку.'));
    if (!cancelled && ends && ends <= starts) return setError(tr('Окончание должно быть позже начала.'));
    setBusy(true);
    setError(null);
    void (async () => {
      const r = await supabase.rpc('schedule_day_change_preview', args());
      if (!isCurrent()) return;
      setBusy(false);
      if (r.error) return setError(rpcError(r.error));
      setPreview(r.data as Preview);
      setStage('preview');
    })();
  };

  const save = (withNotify: boolean) => {
    if (!isCurrent()) return;
    setBusy(true);
    setError(null);
    void (async () => {
      const r = await mutate('schedule_day_change_set', { ...args(), notify: withNotify });
      if (!isCurrent()) return;
      setBusy(false);
      if (r.error) return setError(rpcError(r.error));
      const s = r.data as Saved;
      setDone(!s.changed ? tr('Ничего не изменилось: такое время уже сохранено.') : s.queued > 0 ? tr('Сохранено. Сообщение поставлено в очередь: {queued} {x}.', { queued: s.queued, x: fam(s.queued) }) : tr('Сохранено. Родителям сообщение не отправлялось.'));
      onSaved();
    })();
  };

  const reset = async () => {
    if (!existing || !slot) return;
    const told = existing.notified_at !== null;
    if (!(await ask({
      title: tr('Вернуть обычное время?'), lines: [[tr('Группа'), groupName], [tr('День'), `${DAYS[dow]} ${fmtShort(date)}`], [tr('Обычное время'), hm(slot.starts_at)]],
      note: told ? tr('Родителям, которых уже оповестили, уйдет сообщение «снова в обычное время» (если рассылка включена).') : tr('Родителям сообщение не отправлялось, поэтому и теперь не уйдет.'), confirmLabel: tr('Вернуть'),
    }))) return;
    if (!isCurrent()) return;
    setBusy(true);
    setError(null);
    const r = await mutate('schedule_day_change_clear', { g: groupId, d: date, slot: slot.id, notify: told });
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) return setError(rpcError(r.error));
    setDone(tr('Обычное время возвращено.'));
    onSaved();
  };

  // «Назад» из предпросмотра возвращает к форме, из формы закрывает режим
  const back = () => (stage === 'preview' && !done ? setStage('form') : onBack());

  if (loadError) return <><BackNav onBack={onBack} /><Failure title={tr('Не удалось загрузить изменения дня')} text={loadError} onRetry={() => setReload(n => n + 1)} /></>;
  if (existing === undefined) return <><BackNav onBack={onBack} /><Loading title={tr('Время на один день')} /></>;

  if (done) {
    return (
      <main className="page">
        <BackNav onBack={onBack} />
        <h1>{tr('Время на один день')}</h1>
        <p className="ks-ok" role="status">{done}</p>
        <button type="button" className="ks-btn" onClick={onBack}>{tr('Готово')}</button>
      </main>
    );
  }

  const canNotify = !!preview && preview.notify_enabled && preview.families > 0;
  return (
    <main className="page">
      <BackNav onBack={back} />
      <h1>{tr('Время на один день')}</h1>
      <p className="muted">{groupName}</p>

      {stage === 'form' && (
        <div className="ks-card">
          <label className="field">
            {tr('Дата')}
            <input type="date" aria-label={tr('Дата')} value={date} onChange={e => e.target.value && setDate(e.target.value)} />
          </label>
          {!slot ? (
            <p className="muted">{tr('В этот день недели у группы нет групповой тренировки по расписанию.')}</p>
          ) : (
            <>
              {allDaySlots.length > 1 && <p className="muted">{tr('В этот день у группы несколько групповых тренировок: на один день меняется только первая.')}</p>}
              <p className="muted">{tr('Обычно: {day} {time}', { day: DAYS[dow], time: hm(slot.starts_at) })}{slot.ends_at ? `–${hm(slot.ends_at)}` : ''}{slot.location ? ` · ${canonicalLocation(slot.location)}` : ''}</p>
              <label className="ks-check">
                <input type="checkbox" checked={cancelled} onChange={e => setCancelled(e.target.checked)} />
                <span>{tr('Отменить тренировку в этот день')}</span>
              </label>
              {!cancelled && (
                <>
                  <div className="two">
                    <label className="field">
                      {tr('Начало')}
                      <input type="time" aria-label={tr('Начало')} value={starts} onChange={e => setStarts(e.target.value)} />
                    </label>
                    <label className="field">
                      {tr('Конец')}
                      <input type="time" aria-label={tr('Конец')} value={ends} onChange={e => setEnds(e.target.value)} />
                    </label>
                  </div>
                  <label className="field">
                    {tr('Место (если изменилось)')}
                    <input aria-label={tr('Место')} value={place} onChange={e => setPlace(e.target.value)} />
                  </label>
                </>
              )}
              <label className="field">
                {tr('Комментарий родителям (необязательно)')}
                <input aria-label={tr('Комментарий')} value={note} maxLength={200} onChange={e => setNote(e.target.value)} />
              </label>
              <label className="ks-check">
                <input type="checkbox" checked={notify} onChange={e => setNotify(e.target.checked)} />
                <span>{tr('Оповестить родителей')}</span>
              </label>
              {error && <p className="error" role="alert">{error}</p>}
              <div className="ks-btns">
                <button type="button" className="ks-btn" disabled={busy} onClick={check}>{tr('Проверить сообщение')}</button>
                {existing && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void reset()}>{tr('Вернуть обычное время')}</button>}
              </div>
            </>
          )}
        </div>
      )}

      {stage === 'preview' && preview && (
        <div className="ks-card">
          <h2>{tr('Проверьте сообщение')}</h2>
          <p style={{ whiteSpace: 'pre-wrap' }}>{preview.text}</p>
          <p className="muted">
            {preview.families > 0 ? tr('Получат: {families} {x}, детей: {children}.', { families: preview.families, x: fam(preview.families), children: preview.children }) : tr('Получателей нет: в группе нет детей с подтвержденной связью и включенными уведомлениями.')}
          </p>
          {!preview.notify_enabled && <p className="muted" role="note">{tr('Рассылка по расписанию выключена в настройках клуба: изменение сохранится и будет видно в приложении, но сообщения не уйдут.')}</p>}
          {!notify && <p className="muted" role="note">{tr('Галочка «Оповестить родителей» снята: сообщение не отправится.')}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="ks-btns" style={{ display: 'grid', gap: 8 }}>
            {notify && canNotify ? (
              <>
                <button type="button" className="ks-btn" disabled={busy} onClick={() => save(true)}>{tr('Сохранить и оповестить {families} {x}', { families: preview.families, x: famAcc(preview.families) })}</button>
                <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => save(false)}>{tr('Сохранить без оповещения')}</button>
              </>
            ) : (
              <button type="button" className="ks-btn" disabled={busy} onClick={() => save(false)}>{tr('Сохранить')}</button>
            )}
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setStage('form')}>{tr('Изменить')}</button>
          </div>
        </div>
      )}
      {confirmDialog}
    </main>
  );
}

// Полоса над «Отметками»: время дня изменено или тренировка отменена; кнопка «Изменить время на этот день».
// Пока тренировка отменена, отметки (children) не показываются: база их все равно не откроет. Сбой загрузки отметкам не мешает.
export function DayChangeGate({ gid, date, canChange, onOpen, children }: { gid: string; date: string; canChange: boolean; onOpen: () => void; children: ReactNode }) {
  const { isCurrent } = useTodayMutations();
  const [changes, setChanges] = useState<Pick<Change, 'orig_starts' | 'new_starts' | 'new_ends' | 'cancelled'>[] | null>(null);
  useEffect(() => {
    let off = false;
    void (async () => {
      if (!isCurrent()) return;
      const r = await supabase.rpc('schedule_day_changes_list', { g: gid, d_from: date, d_to: date });
      if (!off && isCurrent()) setChanges(r.error || !Array.isArray(r.data) ? [] : (r.data as Change[]));
    })();
    return () => { off = true; };
  }, [gid, date, isCurrent]);
  const c = changes?.[0];
  return (
    <>
      {c ? (
        <div className="ks-card" role="note" aria-label={tr('Изменение на день')} style={{ marginBottom: 12 }}>
          <b>{c.cancelled ? tr('Тренировка в этот день отменена') : tr('Время изменено: {from} вместо {orig}', { from: `${hm(c.new_starts)}${c.new_ends ? `–${hm(c.new_ends)}` : ''}`, orig: hm(c.orig_starts) })}</b>
          {c.cancelled && <p className="muted" style={{ margin: '4px 0 0' }}>{tr('Отметки не открываются, пока тренировка отменена.')}</p>}
          {canChange && <div className="ks-btns" style={{ marginTop: 8 }}><button type="button" className="ks-btn secondary sm" onClick={onOpen}>{tr('Изменить')}</button></div>}
        </div>
      ) : (
        canChange && <button type="button" className="ks-link" style={{ marginBottom: 12 }} onClick={onOpen}>{tr('Изменить время на этот день')}</button>
      )}
      {!c?.cancelled && children}
    </>
  );
}
