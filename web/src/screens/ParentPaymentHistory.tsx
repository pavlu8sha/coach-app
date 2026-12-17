import { useEffect, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { Pill, SkeletonRows } from '../ui/components';
import { locale, tr } from '../i18n';
import { gel } from './MonthPayments';

interface Entry { kind: string; purpose: string | null; subscription_month: string | null; paid_on: string | null; amount: number | string; method: string | null }
interface HistoryPage { rows: Entry[]; snapshot: string; changed: boolean }
const PAGE_SIZE = 30;
const LABEL: Record<string, string> = {
  subscription: 'Абонемент', camp: 'Сбор', match: 'Взнос за матч', tournament: 'Взнос за турнир',
  equipment: 'Экипировка', individual: 'Индивидуальная тренировка', goalkeeper: 'Вратарская тренировка',
  extra: 'Дополнительная тренировка', visit: 'Доп. посещение', own_visit: 'Оплата за визит', event: 'Мероприятие',
  unverified_service: 'Запись требует сверки',
};

const GROUPS = [
  ['subscription', 'Абонементы'], ['individual', 'Индивидуальные тренировки'],
  ['goalkeeper', 'Вратарские тренировки'], ['extra', 'Дополнительные тренировки'],
  ['match', 'Матчи'], ['tournament', 'Турниры'], ['camp', 'Сборы'], ['event', 'Мероприятия'],
  ['equipment', 'Экипировка'], ['visit', 'Доп. посещения'], ['own_visit', 'Оплата за визит'],
  ['unverified_service', 'Записи требуют сверки'], ['other', 'Другие платежи'],
] as const;
const groupKind = (kind: string) => GROUPS.some(([key]) => key === kind) ? kind : 'other';

export default function ParentPaymentHistory({ player, name }: { player: string; name: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="ks-btn secondary" aria-expanded={open} aria-label={tr('История платежей: {x}', { x: name })}
      onClick={() => setOpen(v => !v)}>{tr('История платежей')}</button>
    {open && <History key={player} player={player} name={name} />}
  </>;
}

function History({ player, name }: { player: string; name: string }) {
  const [rows, setRows] = useState<Entry[]>([]);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [stableSnapshot, setStableSnapshot] = useState<string | null>(null);
  const [requestSnapshot, setRequestSnapshot] = useState<string | null>(null);
  const [restarted, setRestarted] = useState(false);
  useEffect(() => {
    let live = true;
    let restarting = false;
    void (async () => {
      try {
        const r = await supabase.rpc('parent_payment_history', {
          p_player: player, p_limit: PAGE_SIZE + 1, p_offset: offset, p_snapshot: requestSnapshot,
        });
        const page = r.data as HistoryPage | null;
        if (r.error || !Array.isArray(page?.rows) || typeof page?.snapshot !== 'string') throw new Error('history unavailable');
        if (!live) return;
        if (page.changed) {
          if (offset === 0) throw new Error('history snapshot unavailable');
          restarting = true;
          setRows([]);
          setHasMore(false);
          setRequestSnapshot(null);
          setOffset(0);
          setRestarted(true);
          return;
        }
        setStableSnapshot(page.snapshot);
        setRows(prior => [...prior.slice(0, offset), ...page.rows.slice(0, PAGE_SIZE)]);
        setHasMore(page.rows.length > PAGE_SIZE);
      } catch {
        if (live) {
          setFailed(true);
          // Access may have been revoked between pages; never retain older rows after a failed check.
          setRows([]);
          setHasMore(false);
        }
      } finally {
        if (live && !restarting) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [player, offset, attempt, requestSnapshot]);

  return <section aria-label={tr('История платежей: {x}', { x: name })}>
    {restarted && !loading && !failed && <p role="status" className="ks-muted">{tr('История изменилась. Показаны актуальные платежи с начала списка.')}</p>}
    {GROUPS.map(([kind, title]) => {
      const entries = rows.filter(row => groupKind(row.kind) === kind);
      return entries.length ? <details key={kind}>
        <summary className="ks-slot ks-disclosure"><b className="ks-slot-main">{tr(title)}</b></summary>
        {entries.map((r, i) => {
      const amount = Number(r.amount);
      const purpose = r.subscription_month ? new Date(`${r.subscription_month}T12:00:00`).toLocaleDateString(locale(), { month: 'long', year: 'numeric' }) : r.purpose;
      return <div className="ks-slot" key={i}>
        <div className="ks-slot-main">
          <b>{tr(LABEL[r.kind] ?? 'Платеж')}{purpose ? ` · ${purpose}` : ''}</b>
          <small className="ks-muted">{tr('Дата платежа: {x}', { x: r.paid_on ? fmtDate(r.paid_on) : tr('Не указано') })}</small>
          <small className="ks-muted">{tr('Способ оплаты: {x}', { x: r.method ? tr(r.method) : tr('Не указано') })}</small>
        </div>
        <Pill tone={amount < 0 || r.kind === 'unverified_service' ? 'neutral' : 'success'}>{gel(amount)}</Pill>
      </div>;
        })}
      </details> : null;
    })}
    {loading && <div role="status" aria-label={tr('Загрузка')}><SkeletonRows count={2} /></div>}
    {failed && <>
      <p role="alert">{tr('Не удалось загрузить историю платежей.')}</p>
      <button type="button" className="ks-btn secondary" onClick={() => { setFailed(false); setLoading(true); setOffset(0); setRequestSnapshot(null); setAttempt(n => n + 1); }}>{tr('Повторить загрузку истории')}</button>
    </>}
    {!loading && !failed && !rows.length && <p className="ks-muted">{tr('Нет записей о платежах.')}</p>}
    {!failed && hasMore && <button type="button" className="ks-btn secondary" disabled={loading} onClick={() => { setLoading(true); setRequestSnapshot(stableSnapshot); setOffset(rows.length); }}>{tr('Показать еще')}</button>}
  </section>;
}
