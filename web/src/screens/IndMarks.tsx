import AttendanceDraft from '../ui/AttendanceDraft';
import { DraftOwner } from '../lib/attendanceDraft';
import { useContext, useEffect, useRef, useState } from 'react';
import { coachError, DAYS, fmtShort, hm, isoDow } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useTodayMutations } from '../lib/todayMutationScope';
import { EmptyState } from '../ui/components';
import { BackNav, useMainButton } from '../ui/nav';
import { useDirtyGuard } from '../nav';
import { tr } from '../i18n';
import AttendanceMarkButtons from '../ui/AttendanceMarkButtons';

export interface IndSession { id: string; kind?: 'ind' | 'extra'; starts_at: string; topic: string | null; goalkeepers: boolean; individual_bookings: { player_id: string; attended: boolean | null; players: { full_name: string } | null }[] }
type Mark = 'present' | 'absent' | null;
type SnapshotRow = { player_id: string; full_name: string; attended: boolean | null; version: string | null };
type Change = { player_id: string; version: string | null; was: boolean | null };
type Pending = { changes: Change[]; conflict: boolean; reason?: string };
type Msg = { ok: boolean; text: string };

const sorted = (rows: SnapshotRow[]) => [...rows].sort((a, b) => a.full_name.localeCompare(b.full_name, 'ru'));
const rowMarks = (rows: SnapshotRow[]) => Object.fromEntries(rows.map(p => [p.player_id, toMark(p.attended)]));
const fromMark = (m: Mark): boolean | null => m === 'present' ? true : m === 'absent' ? false : null;


const toMark = (a: boolean | null): Mark => (a === true ? 'present' : a === false ? 'absent' : null);
export const indDay = (s: IndSession) => s.starts_at.slice(0, 10);
export const indTitle = (s: IndSession) =>
  s.kind === 'extra' ? tr('{x}, {x2} · Дополнительная', { x: tr(DAYS[isoDow(indDay(s))]), x2: fmtShort(indDay(s)) }) : tr('{x}, {x2} · {x3} · {x4}', { x: tr(DAYS[isoDow(indDay(s))]), x2: fmtShort(indDay(s)), x3: hm(s.starts_at.slice(11, 16)), x4: s.goalkeepers ? tr('Вратари') : tr('Индивидуальные') });

// Отметка посещения индивидуального или вратарского занятия: только записавшиеся на это занятие (не вся «группа»).
export default function IndMarks({ session, onBack, managed }: { session: IndSession; onBack: () => void; managed?: boolean }) {
  const { isCurrent, mutate } = useTodayMutations();
  const owner = useContext(DraftOwner);
  const kind = session.kind ?? 'ind';
  const sessionId = session.id;
  const [players, setPlayers] = useState<SnapshotRow[] | null>(null);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [review, setReview] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const inFlight = useRef(false);
  const token = useRef(0);

  const requestArgs = { p_kind: kind, p_session: sessionId };
  const observe = async () => {
    if (!isCurrent()) throw new Error('attendance scope changed');
    const r = await supabase.rpc('training_attendance_snapshot', requestArgs);
    if (!isCurrent() || r.error || !Array.isArray(r.data)) throw new Error('attendance snapshot unavailable');
    return r.data as SnapshotRow[];
  };

  const show = (rows: SnapshotRow[], draft: Change[] = []) => {
    setPlayers(sorted(rows));
    setMarks({ ...rowMarks(rows), ...Object.fromEntries(draft.map(c => [c.player_id, toMark(c.was)])) });
  };

  useEffect(() => {
    const run = ++token.current;
    setPlayers(null);
    setMarks({});
    setReview(new Set());
    setPending(null);
    setBusy(false);
    setMsg(null);
    inFlight.current = false;
    void observe().then(rows => { if (isCurrent() && token.current === run) show(rows); }).catch(() => {
      if (isCurrent() && token.current === run) setMsg({ ok: false, text: tr('Не удалось загрузить отметки.') });
    });
    return () => { token.current++; };
    // The snapshot scope changes only with the selected session or an explicit retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, sessionId, loadAttempt]);

  const set = (id: string, m: Mark) => {
    setMarks(s => ({ ...s, [id]: m }));
    setReview(previous => {
      if (!previous.has(id)) return previous;
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
    setMsg(null);
  };
  const changes = (players ?? []).filter(p => fromMark(marks[p.player_id] ?? null) !== p.attended)
    .map(p => ({ player_id: p.player_id, version: p.version, was: fromMark(marks[p.player_id] ?? null) }));

  const dirty = changes.length > 0 || pending !== null;
  useDirtyGuard(dirty, 'attendance-draft');
  const [offline, setOffline] = useState(!navigator.onLine);
  const needsCheck = useRef(offline);
  useEffect(() => {
    const disconnect = () => { needsCheck.current = true; setOffline(true); };
    const reconnect = () => setOffline(false);
    window.addEventListener('offline', disconnect);
    window.addEventListener('online', reconnect);
    return () => {
      window.removeEventListener('offline', disconnect);
      window.removeEventListener('online', reconnect);
    };
  }, []);

  const reconcile = async (op: Pending, run: number) => {
    try {
      const rows = await observe();
      if (!isCurrent() || token.current !== run) return;
      const byId = new Map(rows.map(r => [r.player_id, r]));
      setPending(null);
      if (op.changes.every(c => byId.get(c.player_id)?.attended === c.was)) {
        show(rows);
        setMsg({ ok: true, text: tr('Отметки совпадают с сохраненными на сервере.') });
      } else if (op.conflict || op.changes.some(c => byId.get(c.player_id)?.version !== c.version)) {
        show(rows);
        setMsg({ ok: false, text: tr('Отметки изменились. Загружены актуальные данные. Проверьте набор и сохраните снова.') });
      } else {
        show(rows, op.changes);
        setMsg({ ok: false, text: op.reason ?? tr('Сохранение не подтверждено. Проверены текущие отметки; можно повторить сохранение.') });
      }
    } catch {
      if (!isCurrent() || token.current !== run) return;
      setPending(op);
      setMsg({ ok: false, text: tr('Не удалось проверить сохранение. Сначала обновите отметки с сервера.') });
    }
  };

  const withLock = async (op: (run: number) => Promise<void>) => {
    if (!isCurrent() || inFlight.current) return;
    const run = token.current;
    inFlight.current = true;
    setBusy(true);
    setMsg(null);
    try { await op(run); } finally {
      if (isCurrent() && token.current === run) { inFlight.current = false; setBusy(false); }
    }
  };
  const save = async () => {
    if (!players || review.size || pending || !changes.length || players.some(p => marks[p.player_id] == null)) return;
    await withLock(async run => {
      // Connectivity is advisory. Only an explicit save can trigger a write.
      if (needsCheck.current) {
        let rows: SnapshotRow[];
        try { rows = await observe(); } catch {
          if (isCurrent() && token.current === run) setMsg({ ok: false, text: tr('Не удалось загрузить отметки.') });
          return;
        }
        if (!isCurrent() || token.current !== run) return;
        const fresh = new Map(rows.map(row => [row.player_id, row]));
        const unchanged = (p: SnapshotRow) => {
          const row = fresh.get(p.player_id);
          return row && row.version === p.version && row.attended === p.attended;
        };
        if (rows.length !== players.length || !players.every(unchanged)) {
          const safe = new Set(players.filter(unchanged).map(p => p.player_id));
          const retained = changes.filter(c => fresh.has(c.player_id));
          setReview(new Set(retained.filter(c => !safe.has(c.player_id) &&
            fresh.get(c.player_id)?.attended !== c.was).map(c => c.player_id)));
          show(rows, retained);
          setMsg({ ok: false, text: tr('Отметки изменились. Загружены актуальные данные. Проверьте набор и сохраните снова.') });
          return;
        }
      }
      let conflict = false;
      let reason: string | undefined;
      try {
        const r = await mutate('training_attendance_save_batch', { ...requestArgs, p_updates: changes });
        if (!isCurrent() || token.current !== run) return;
        if (!r.error && Array.isArray(r.data)) {
          show(r.data as SnapshotRow[]);
          setMsg({ ok: true, text: tr('Отметки сохранены.') });
          return;
        }
        conflict = r.error?.code === '40001';
        if (r.error) {
          const m = r.error.message;
          if (/^(date in the future|forbidden)$/.test(m)) reason = coachError(m);
        }
      } catch { /* The server may have committed. A read follows, never a blind retry. */ }
      if (isCurrent() && token.current === run) await reconcile({ changes, conflict, reason }, run);
    });
  };
  const count = (m: Mark) => (players ?? []).filter(p => marks[p.player_id] === m).length;
  const was = count('present'), absent = count('absent'), left = (players?.length ?? 0) - was - absent;
  const canSave = !review.size && changes.length > 0 && !pending && !busy && (players?.length ?? 0) > 0 && left === 0; // как в групповых: сохранить можно, когда отмечены все
  const native = useMainButton({ text: tr('Сохранить отметки'), visible: true, enabled: canSave, loading: busy, onClick: () => void save() });
  return (
    <main className="page has-bar">
      <BackNav onBack={onBack} managed={managed} />
      <h1>{indTitle(session)}</h1>
      {session.topic && <p className="muted">{session.topic}</p>}
      {!players ? (
        msg ? <EmptyState icon="alert" title={msg.text} action={{ label: tr('Повторить'), run: () => setLoadAttempt(n => n + 1) }} />
          : <p role="status">{tr('Загрузка')}</p>
      ) : players.length === 0 ? (
        <EmptyState icon="users" title={tr('На занятие никто не записан')} text={tr('Запись ведется у администратора: «Еще → Индивидуальные» или «Дополнительные».')} />
      ) : (
        <>
          {owner && <AttendanceDraft key={owner + kind + sessionId} kind={kind} session={sessionId}
            changes={changes.map(c => review.has(c.player_id) ? { ...c, version: 'review' } : c)} blocked={busy || !!pending}
            restore={previous => {
              if (!isCurrent() || inFlight.current) throw Error('scope');
              const current = new Map(players.map(p => [p.player_id, p]));
              const edits = previous.filter(c => current.has(c.player_id) && current.get(c.player_id)?.attended !== c.was);
              setReview(new Set(edits.filter(c => current.get(c.player_id)?.version !== c.version).map(c => c.player_id)));
              needsCheck.current = true;
              show(players, edits);
              setMsg({ ok: false, text: tr('Проверьте восстановленные отметки. Автоматической отправки нет.') });
            }} />}
          {offline && dirty && <p role="status">{tr('Нет сети. Отметки остаются на этом экране. После подключения проверьте их перед выходом.')}</p>}
          <div className="ks-progress" aria-hidden="true">{players.map(p => <span key={p.player_id} className={marks[p.player_id] ?? ''} />)}</div>
          <p className="ks-counts"><span><b>{was}</b> {tr('были')}</span><span><b>{absent}</b> {tr('не были')}</span><span><b>{left}</b> {tr('осталось')}</span></p>
          {players.map(p => (
            <div className="ks-mark ks-coach-attendance-mark" key={p.player_id} role="group" aria-label={tr('Посещаемость: {x}', { x: p.full_name })}>
              <b>{p.full_name || tr('Игрок')}
                {review.has(p.player_id) && <small className="ks-absence">
                  {tr('На сервере — {value}. Подтвердите выбор.', {
                    value: p.attended === null ? tr('Нет отметки') : p.attended ? tr('Был') : tr('Не был'),
                  })}
                </small>}
              </b>
              <AttendanceMarkButtons value={marks[p.player_id] ?? null} disabled={busy || Boolean(pending)} onSelect={m => set(p.player_id, !review.has(p.player_id) && marks[p.player_id] === m ? null : m)} />
            </div>
          ))}
          {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
          {pending && <button type="button" className="ks-btn secondary" disabled={busy}
            onClick={() => void withLock(run => reconcile(pending, run))}>{tr('Повторить проверку')}</button>}
          {!native && (
            <div className="ks-savebar">
              <span>{left > 0 ? <>{tr('Осталось отметить:')} <b>{left}</b></> : <>{tr('Отмечено:')} <b>{players.length}</b> {tr('из {playersN}', { playersN: players.length })}</>}</span>
              <button type="button" className="ks-btn" disabled={!canSave} onClick={() => void save()}>{tr('Сохранить отметки')}</button>
            </div>
          )}
        </>
      )}
    </main>
  );
}
