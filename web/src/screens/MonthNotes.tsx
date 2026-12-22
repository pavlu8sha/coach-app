import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { errMsg } from '../lib/coach';
import { NOTE_MAX } from '../lib/monthCard';
import { monthLabel, shiftMonth } from '../lib/pointsLedger';
import { supabase } from '../lib/supabase';
import { dirtyGuard, useDirtyGuard } from '../nav';
import { EmptyState, ListRow, Segmented } from '../ui/components';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';

// «Слово о месяце» (0392): тренер группы и администратор пишут родителю пару фраз о ребенке. Условия: docs/CHILD_MONTH_ACCEPTANCE.md.

interface Row { player_id: string; full_name: string; note: string | null }

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
/** До 20 числа по умолчанию подводим итоги прошлого месяца, потом текущего. */
export const defaultNoteMonth = (day: string) => (Number(day.slice(8, 10)) >= 20 ? day.slice(0, 7) : shiftMonth(day.slice(0, 7), -1));

function Editor({ row, month, onSaved, onClose }: { row: Row; month: string; onSaved: (note: string | null) => void; onClose: () => void }) {
  const [text, setText] = useState(row.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = text.trim() !== (row.note ?? '');
  useDirtyGuard(changed);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await supabase.rpc('month_note_set', { p: row.player_id, m: `${month}-01`, txt: text });
      if (r.error) return setError(errMsg(r.error));
      onSaved(text.replace(/\s+/g, ' ').trim() || null);
    } catch {
      setError(tr('Не удалось сохранить. Проверьте связь и повторите.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ks-card" aria-label={row.full_name}>
      <b aria-hidden="true" style={{ display: 'block', marginBottom: 8, overflowWrap: 'anywhere' }}>{row.full_name}</b>
      <ExpandableTextarea label={row.full_name} hideLabel rows={4} maxLength={NOTE_MAX} value={text} readOnly={busy} onChange={setText} placeholder={tr('Что получилось и над чем работаем дальше')} />
      <div className="ks-muted">{text.length} / {NOTE_MAX}</div>
      {error && <p role="alert" className="error">{error}</p>}
      <button type="button" className="ks-btn" disabled={busy || !changed} onClick={() => void save()}>{tr('Сохранить')}</button>
      <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => dirtyGuard.leave(onClose)}>{tr('Закрыть')}</button>
    </section>
  );
}

export default function MonthNotes({ gid, groupName, onBack }: { gid: string; groupName: string; onBack: () => void }) {
  const [now] = useState(today);
  const [month, setMonth] = useState(() => defaultNoteMonth(now));
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setRows(null);
    void (async () => {
      try {
        const r = await supabase.rpc('month_notes_list', { g: gid, m: `${month}-01` });
        if (!live) return;
        if (r.error) return setError(r.error.code === 'PGRST202' ? tr('итоги месяца еще не установлены в базе (миграция 0392)') : errMsg(r.error));
        setRows((r.data ?? []) as Row[]);
      } catch {
        if (live) setError(tr('Не удалось загрузить'));
      }
    })();
    return () => { live = false; };
  }, [gid, month, reload]);

  const back = <div style={{ marginBottom: 8 }}><BackNav onBack={onBack} managed /></div>;
  if (error) return <Failure back={back} title={tr('Не удалось загрузить список')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const cur = now.slice(0, 7);
  return (
    <main className="page">
      {back}
      <h1>{tr('Слово о месяце')}</h1>
      <p className="ks-muted" style={{ marginBottom: 12 }}>{tr('{x}. Пара фраз о ребенке, по желанию. Текст увидит его родитель, когда месяц закончится.', { x: groupName })}</p>
      <Segmented mode="filter" label={tr('Месяц')} value={month} onChange={m => dirtyGuard.leave(() => { setOpen(null); setMonth(m); })} items={[shiftMonth(cur, -1), cur].map(m => ({ value: m, label: monthLabel(m) }))} />
      {!rows ? <Loading /> : rows.length === 0 ? <EmptyState icon="users" title={tr('В группе нет игроков')} /> : (
        <>
          <p className="ks-label">{tr('Написано {n} из {total}', { n: rows.filter(r => r.note).length, total: rows.length })}</p>
          {rows.map(r => (r.player_id === open ? (
            <Editor key={r.player_id} row={r} month={month} onClose={() => setOpen(null)}
              onSaved={note => { setRows(list => list && list.map(x => (x.player_id === r.player_id ? { ...x, note } : x))); setOpen(null); }} />
          ) : (
            <ListRow key={r.player_id} avatar={r.full_name} title={r.full_name} sub={[r.note ?? tr('Пока не написано')]} onClick={() => dirtyGuard.leave(() => setOpen(r.player_id))} />
          )))}
        </>
      )}
    </main>
  );
}
