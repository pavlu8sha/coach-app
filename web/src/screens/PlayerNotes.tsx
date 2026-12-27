import { useCallback, useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useDirtyGuard } from '../nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';

type Note = { id: string; body: string; day: string; author: string | null };
const MAX = 500;
// #1577: до первого ответа место под форму занято карточкой той же высоты, чтобы блок и история ниже не прыгали.
const LOADING_HEIGHT = 200;

/** Заметки тренеров об игроке (0458). Кто их видит, решает база: действующие тренеры группы игрока. */
export default function PlayerNotes({ gid, playerId }: { gid: string; playerId: string }) {
  const { ask, dialog } = useConfirm();
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(true);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = useRef<{ body: string; id: string } | null>(null); // повтор того же текста идет с тем же ключом
  const alive = useRef(true);
  const body = text.trim();
  useDirtyGuard(body !== '');

  const load = useCallback(async () => {
    setReading(true);
    const r = await Promise.resolve(supabase.rpc('player_notes_list', { g: gid, p: playerId })).catch(() => null);
    if (!alive.current) return;
    setReading(false);
    if (r?.error?.code === 'PGRST202') return setMissing(true);
    const ok = r && !r.error && Array.isArray(r.data);
    setFailed(!ok);
    if (ok) setNotes(r.data as Note[]);
  }, [gid, playerId]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  const run = async (name: string, args: object, done: () => void) => {
    setBusy(true);
    setError(null);
    const r = await Promise.resolve(supabase.rpc(name, { g: gid, p: playerId, ...args })).catch(() => null);
    if (!alive.current) return;
    if (!r || r.error) {
      setError(r?.error?.message.includes('too many notes') ? tr('Заметок уже 100. Удалите ненужные.') : tr('Не удалось сохранить. Проверьте связь и повторите.'));
    } else {
      done();
      await load();
    }
    if (alive.current) setBusy(false);
  };
  const add = () => {
    if (!body || busy) return;
    if (draft.current?.body !== body) draft.current = { body, id: crypto.randomUUID() };
    void run('player_note_add', { p_id: draft.current.id, p_body: body }, () => { draft.current = null; setText(''); });
  };
  const remove = async (n: Note) => {
    if (!(await ask({ title: tr('Удалить заметку?'), lines: [[tr('Заметка'), n.body]], note: tr('Вернуть ее будет нельзя.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    void run('player_note_delete', { p_id: n.id }, () => undefined);
  };

  if (missing) return null;
  const retry = <button type="button" className="ks-back" disabled={reading} onClick={() => void load()}>{tr('Повторить')}</button>;
  // #1577: пока заметки не прочитаны, формы нет: при недоступном блоке она не мелькает, при медленном ответе ничего не сдвигается.
  if (!notes) return (
    <section aria-label={tr('Заметки тренеров')}>
      <h2 className="ks-sub">{tr('Заметки тренеров')}</h2>
      <div className="ks-card" style={{ minHeight: LOADING_HEIGHT }}>
        {failed ? <p className="muted" role="alert" style={{ margin: 0 }}>{tr('Не удалось загрузить заметки.')}{' '}{retry}</p>
          : <p className="muted" role="status" style={{ margin: 0 }}>{tr('Загрузка…')}</p>}
      </div>
    </section>
  );
  return (
    <section aria-label={tr('Заметки тренеров')}>
      <h2 className="ks-sub">{tr('Заметки тренеров')}</h2>
      <div className="ks-card">
        <ExpandableTextarea label={tr('Новая заметка')} rows={3} maxLength={MAX} value={text} readOnly={busy} onChange={setText} />
        <p className="ks-muted" style={{ margin: '6px 0 10px' }}>{tr('Видят только тренеры этой группы, родители не видят. Не пишите диагнозы и сведения о здоровье.')}</p>
        {error && <p role="alert" className="error">{error}</p>}
        <button type="button" className="ks-btn" disabled={busy || !body} onClick={add}>{busy ? tr('Сохраняю…') : tr('Добавить заметку')}</button>
      </div>
      {failed && <p className="muted" role="alert">{tr('Не удалось загрузить заметки.')}{' '}{retry}</p>}
      {notes.length === 0 ? <p className="muted">{tr('Заметок пока нет.')}</p>
        : notes.map(n => (
          <article className="ks-card" key={n.id}>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{n.body}</p>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 8 }}>
              <span className="ks-muted" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{[n.author, fmtDate(n.day)].filter(Boolean).join(' · ')}</span>
              <button type="button" className="ks-btn secondary sm" style={{ width: 'auto', flex: 'none' }} disabled={busy} onClick={() => void remove(n)}>{tr('Удалить')}</button>
            </div>
          </article>
        ))}
      {dialog}
    </section>
  );
}
