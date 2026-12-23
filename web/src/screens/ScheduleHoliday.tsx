import { useEffect, useState } from 'react';
import { coachError, fmtShort } from '../lib/coach';
import { canonicalLocation } from '../lib/branches';
import { supabase } from '../lib/supabase';
import { useTodayMutations } from '../lib/todayMutationScope';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { Failure, Loading } from './Message';
import { tr, trn } from '../i18n';

// Каникулы: отмена групповых тренировок нескольких групп за период одной операцией (0396, docs/SCHEDULE_HOLIDAY_ACCEPTANCE.md).
// Режим экрана «Расписание» администратора: закрывается через BackNav. Права, даты и состав получателей решает база.
interface Group { id: string; name: string; location: string | null }
interface PreviewGroup { group_id: string; name: string; cancel: number; already: number; marked: number; multi: number; first: string | null; last: string | null; resume: string | null }
interface Preview { groups: PreviewGroup[]; families: number; children: number; notify_enabled: boolean; text: string | null }
interface Saved { cancelled: number; skipped_marked: number; skipped_already: number; queued: number }
interface Cleared { cleared: number; queued: number }

const fam = (n: number) => trn(n, ['семья', 'семьи', 'семей'], ['family', 'families'], 'ოჯახი');
// «оповестить 101 семью»: винительный падеж для кнопки
const famAcc = (n: number) => trn(n, ['семью', 'семьи', 'семей'], ['family', 'families'], 'ოჯახი');
const rpcError = (e: { message: string }) => coachError(e.message);

export default function ScheduleHoliday({ onBack, onSaved }: { onBack: () => void; onSaved: () => void }) {
  const { isCurrent, mutate } = useTodayMutations();
  const { ask, dialog: confirmDialog } = useConfirm();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [notify, setNotify] = useState(true);
  const [stage, setStage] = useState<'form' | 'preview'>('form');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    setLoadError(null);
    void (async () => {
      if (!isCurrent()) return;
      const r = await supabase.from('groups').select('id, name, location').order('name');
      if (off || !isCurrent()) return;
      if (r.error) return setLoadError(rpcError(r.error));
      setGroups((r.data ?? []) as Group[]);
    })();
    return () => { off = true; };
  }, [reload, isCurrent]);

  const byLocation = new Map<string, Group[]>();
  for (const g of groups ?? []) {
    const key = g.location ? canonicalLocation(g.location) : tr('Без филиала');
    byLocation.set(key, [...(byLocation.get(key) ?? []), g]);
  }
  const toggle = (id: string) => { setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id])); setError(null); };
  const pickLocation = (list: Group[]) => setPicked(p => {
    const ids = list.map(g => g.id);
    return ids.every(i => p.includes(i)) ? p.filter(i => !ids.includes(i)) : [...new Set([...p, ...ids])];
  });
  const args = () => ({ gids: picked, d_from: from, d_to: to, note: note.trim() || null });

  const check = () => {
    if (!isCurrent()) return;
    if (!picked.length) return setError(tr('Выберите хотя бы одну группу.'));
    if (!from || !to) return setError(tr('Укажите даты каникул.'));
    if (to < from) return setError(tr('Конец периода раньше начала.'));
    setBusy(true);
    setError(null);
    void (async () => {
      const r = await supabase.rpc('schedule_holiday_preview', args());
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
      const r = await mutate('schedule_holiday_set', { ...args(), notify: withNotify });
      if (!isCurrent()) return;
      setBusy(false);
      if (r.error) return setError(rpcError(r.error));
      const s = r.data as Saved;
      const skipped = s.skipped_marked > 0 ? ' ' + tr('Не отменены дни с уже поставленными отметками: {n}.', { n: s.skipped_marked }) : '';
      setDone(tr('Отменено тренировок: {n}.', { n: s.cancelled }) + (s.queued > 0 ? ' ' + tr('Сообщение поставлено в очередь: {queued} {x}.', { queued: s.queued, x: fam(s.queued) }) : ' ' + tr('Родителям сообщение не отправлялось.')) + skipped);
      onSaved();
    })();
  };

  const clear = async () => {
    if (!picked.length || !from || !to || to < from) return setError(tr('Выберите группы и даты, за которые снять каникулы.'));
    if (!(await ask({
      title: tr('Снять каникулы?'), lines: [[tr('Групп'), String(picked.length)], [tr('Период'), `${fmtShort(from)} – ${fmtShort(to)}`]],
      note: tr('Вернутся тренировки, отмененные как каникулы, и только будущие. Семьям, которых оповестили, уйдет сообщение «тренировки проходят как обычно» (если рассылка включена).'), confirmLabel: tr('Снять'),
    }))) return;
    if (!isCurrent()) return;
    setBusy(true);
    setError(null);
    const r = await mutate('schedule_holiday_clear', { gids: picked, d_from: from, d_to: to, notify: notify });
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) return setError(rpcError(r.error));
    const c = r.data as Cleared;
    setDone(tr('Возвращено тренировок: {n}.', { n: c.cleared }) + (c.queued > 0 ? ' ' + tr('Сообщение поставлено в очередь: {queued} {x}.', { queued: c.queued, x: fam(c.queued) }) : ''));
    onSaved();
  };

  const back = () => (stage === 'preview' && !done ? setStage('form') : onBack());
  if (loadError) return <><BackNav onBack={onBack} /><Failure title={tr('Не удалось загрузить группы')} text={loadError} onRetry={() => setReload(n => n + 1)} /></>;
  if (!groups) return <><BackNav onBack={onBack} /><Loading title={tr('Каникулы')} /></>;

  if (done) {
    return (
      <main className="page">
        <BackNav onBack={onBack} />
        <h1>{tr('Каникулы')}</h1>
        <p className="ks-ok" role="status">{done}</p>
        <button type="button" className="ks-btn" onClick={onBack}>{tr('Готово')}</button>
      </main>
    );
  }

  const total = preview ? preview.groups.reduce((n, g) => n + g.cancel, 0) : 0;
  const canNotify = !!preview && preview.notify_enabled && preview.families > 0;
  return (
    <main className="page">
      <BackNav onBack={back} />
      <h1>{tr('Каникулы')}</h1>
      {stage === 'form' && (
        <div className="ks-card">
          <p className="muted">{tr('Отменяет групповые тренировки выбранных групп за период. Родителям уйдет одно сообщение на семью.')}</p>
          {[...byLocation.entries()].map(([loc, list]) => (
            <fieldset key={loc} style={{ border: 0, padding: 0, margin: '0 0 8px' }}>
              <legend><b>{loc}</b></legend>
              <button type="button" className="ks-link" onClick={() => pickLocation(list)}>{list.every(g => picked.includes(g.id)) ? tr('Снять выбор: {loc}', { loc }) : tr('Выбрать все: {loc}', { loc })}</button>
              {list.map(g => (
                <label className="ks-check" key={g.id}>
                  <input type="checkbox" checked={picked.includes(g.id)} onChange={() => toggle(g.id)} />
                  <span>{g.name}</span>
                </label>
              ))}
            </fieldset>
          ))}
          <div className="two">
            <label className="field">
              {tr('С даты')}
              <input type="date" aria-label={tr('С даты')} value={from} onChange={e => { setFrom(e.target.value); setError(null); }} />
            </label>
            <label className="field">
              {tr('По дату')}
              <input type="date" aria-label={tr('По дату')} value={to} onChange={e => { setTo(e.target.value); setError(null); }} />
            </label>
          </div>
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
            <button type="button" className="ks-btn" disabled={busy} onClick={check}>{tr('Проверить')}</button>
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void clear()}>{tr('Снять каникулы')}</button>
          </div>
        </div>
      )}
      {stage === 'preview' && preview && (
        <div className="ks-card">
          <h2>{tr('Проверьте отмену')}</h2>
          {preview.groups.map(g => (
            <p key={g.group_id}>
              <b>{g.name}</b>{': '}
              {g.cancel > 0 ? tr('отменяется тренировок: {n}', { n: g.cancel }) : tr('нечего отменять')}
              {g.resume ? '. ' + tr('Возобновление: {d}', { d: fmtShort(g.resume) }) : ''}
              {g.already > 0 ? '. ' + tr('Уже отменено: {n}', { n: g.already }) : ''}
              {g.marked > 0 ? '. ' + tr('Не отменятся дни с отметками: {n}', { n: g.marked }) : ''}
              {g.multi > 0 ? '. ' + tr('В {n} днях две групповые тренировки, отменяется первая', { n: g.multi }) : ''}
            </p>
          ))}
          <p className="muted">
            {preview.families > 0 ? tr('Получат: {families} {x}, детей: {children}.', { families: preview.families, x: fam(preview.families), children: preview.children }) : tr('Получателей нет: нет детей с подтвержденной связью и включенными уведомлениями.')}
          </p>
          {preview.text && notify && (
            <>
              <h3>{tr('Сообщение родителям')}</h3>
              <p style={{ whiteSpace: 'pre-wrap' }}>{preview.text}</p>
              <p className="muted">{tr('Каждая семья увидит только строки групп своих детей и их имена.')}</p>
            </>
          )}
          {!preview.notify_enabled && <p className="muted" role="note">{tr('Рассылка по расписанию выключена в настройках клуба: отмена сохранится и будет видна в приложении, но сообщения не уйдут.')}</p>}
          {!notify && <p className="muted" role="note">{tr('Галочка «Оповестить родителей» снята: сообщение не отправится.')}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="ks-btns" style={{ display: 'grid', gap: 8 }}>
            {notify && canNotify ? (
              <>
                <button type="button" className="ks-btn" disabled={busy || total === 0} onClick={() => save(true)}>{tr('Отменить и оповестить {families} {x}', { families: preview.families, x: famAcc(preview.families) })}</button>
                <button type="button" className="ks-btn secondary" disabled={busy || total === 0} onClick={() => save(false)}>{tr('Отменить без оповещения')}</button>
              </>
            ) : (
              <button type="button" className="ks-btn" disabled={busy || total === 0} onClick={() => save(false)}>{tr('Отменить тренировки')}</button>
            )}
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setStage('form')}>{tr('Изменить')}</button>
          </div>
        </div>
      )}
      {confirmDialog}
    </main>
  );
}
