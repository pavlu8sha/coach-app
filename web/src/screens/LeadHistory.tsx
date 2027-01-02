import { intlZone } from '../lib/clubTime';
import { useCallback, useEffect, useRef, useState } from 'react';
import { genericKnown, userError } from '../lib/userError';
import { supabase } from '../lib/supabase';
import { lang, tr } from '../i18n';

interface Entry { at: string; action: string; by_family: boolean; actor_name: string | null; starts_at: string | null; group_name: string | null; reason: string | null }

const ACTIONS: Record<string, string> = {
  contact: tr('Связались с семьей'),
  invite: tr('Приглашение на пробную'),
  confirm: tr('Семья подтвердила время'),
  reschedule: tr('Семья попросила другое время'),
  cancel: tr('Клуб отменил пробную'),
  present: tr('Был на пробной'),
  absent: tr('Не пришел на пробную'),
  accept: tr('Клуб пригласил вступить'),
  apply: tr('Семья отправила анкету'),
  correct: tr('Анкета возвращена на исправление'),
  enroll: tr('Зачислен в группу'),
  reject: tr('Отказ клуба'),
  withdraw: tr('Отозвала семья'),
  reopen: tr('Заявка открыта снова'),
};
const when = (iso: string) => new Date(iso).toLocaleString(lang(), { timeZone: intlZone(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export type HistoryScope = { uid: string | null; clubId: string | null; current: () => boolean; signal: AbortSignal };
type HistoryProps = { id: string; trialClubId?: string | null; scope?: HistoryScope };

// The containing queue was read under the admin+club RLS (0319, 0363).
// Old single-club accounts can have a null users.club_id: the exact row
// returned by that queue and the server's trial_history restriction still
// apply. No inferred access when a known club disagrees or the row is absent.
function allowed(scope: HistoryScope | undefined, trialClubId: string | null | undefined): scope is HistoryScope {
  return Boolean(scope?.uid && trialClubId && (scope.clubId === null || scope.clubId === trialClubId)
    && !scope.signal.aborted && scope.current());
}

/** #1621: every disclosure is a new server-authorized read; closing it
 * discards its result, including if the same history is reopened immediately. */
export default function LeadHistory({ id, trialClubId, scope }: HistoryProps) {
  const disclosure = useRef({ open: false, generation: 0 });
  const [view, setView] = useState(disclosure.current);
  const setOpen = (open: boolean) => {
    if (disclosure.current.open === open) return;
    disclosure.current = { open, generation: disclosure.current.generation + 1 };
    setView(disclosure.current);
  };
  const generation = view.generation;
  const isOpen = useCallback(() => disclosure.current.open && disclosure.current.generation === generation, [generation]);

  return <details open={view.open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="ks-disclosure" onClick={e => {
      // Native summary click (including keyboard activation) must invalidate
      // the generation immediately, not wait for a coalesced toggle event.
      e.preventDefault();
      setOpen(!disclosure.current.open);
    }}>{tr('История')}</summary>
    {view.open && (allowed(scope, trialClubId)
      ? <HistoryRows key={JSON.stringify([id, trialClubId, scope.uid, scope.clubId, generation])}
          id={id} trialClubId={trialClubId!} scope={scope} isOpen={isOpen} />
      : <p role="alert">{tr('Нет прав на это действие.')}</p>)}
  </details>;
}

type ReadResult = { attempt: number; signal: AbortSignal; current: () => boolean } & ({ rows: Entry[] } | { error: string });

function HistoryRows({ id, trialClubId, scope, isOpen }: { id: string; trialClubId: string; scope: HistoryScope; isOpen: () => boolean }) {
  const { uid, clubId, signal, current } = scope;
  const [result, setResult] = useState<ReadResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const attemptRef = useRef(0);
  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    const active = () => live && isOpen() && attemptRef.current === attempt && !controller.signal.aborted
      && allowed({ uid, clubId, current, signal }, trialClubId);
    const abort = () => {
      controller.abort();
      if (live) setResult(null);
    };
    if (!active()) return;
    signal.addEventListener('abort', abort, { once: true });
    const save = (next: { rows: Entry[] } | { error: string }) => {
      if (active()) setResult({ ...next, attempt, signal, current });
    };
    void (async () => {
      try {
        const r = await supabase.rpc('trial_history', { p_trial: id }).abortSignal(controller.signal);
        if (r.error?.code === 'PGRST202') {
          save({ error: tr('История появится после обновления базы (миграция 0481).') });
        } else if (r.error) {
          throw r.error;
        } else if (!Array.isArray(r.data)) {
          throw new Error('trial_history');
        } else {
          save({ rows: r.data as Entry[] });
        }
      } catch (e) {
        save({ error: userError(e, genericKnown) });
      }
    })();
    return () => {
      live = false;
      signal.removeEventListener('abort', abort);
      controller.abort();
    };
  }, [id, trialClubId, uid, clubId, current, signal, isOpen, attempt]);

  if (!isOpen() || !allowed(scope, trialClubId)) return <p role="alert">{tr('Нет прав на это действие.')}</p>;
  const loaded = result?.attempt === attempt && result.signal === signal && result.current === current ? result : null;
  if (!loaded) return <p className="ks-muted">{tr('Загрузка…')}</p>;
  if ('error' in loaded) return <p role="alert">{loaded.error}{' '}
    <button type="button" className="link-btn" onClick={() => {
      if (!isOpen() || !allowed(scope, trialClubId) || attemptRef.current !== attempt) return;
      attemptRef.current += 1;
      setResult(null);
      setAttempt(attemptRef.current);
    }}>{tr('Повторить')}</button>
  </p>;
  const rows = loaded.rows;
  if (!rows.length) return <p className="ks-muted">{tr('Записей пока нет. История ведется с момента обновления.')}</p>;
  return <ol className="lead-history">{rows.map((e, i) => <li key={e.at + i}>
    <b>{ACTIONS[e.action] ?? e.action}</b>
    {(e.group_name || e.starts_at) && <div>{[e.group_name, e.starts_at && when(e.starts_at)].filter(Boolean).join(' · ')}</div>}
    {e.reason && <div>{tr('Причина: {reason}', { reason: e.reason })}</div>}
    <div className="ks-muted">{[when(e.at), e.by_family ? tr('семья') : e.actor_name].filter(Boolean).join(' · ')}</div>
  </li>)}</ol>;
}
