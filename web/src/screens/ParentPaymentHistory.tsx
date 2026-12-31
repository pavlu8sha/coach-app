import { useEffect, useId, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { Pill, SkeletonRows } from '../ui/components';
import { locale, tr } from '../i18n';
import { formatGroupedClubAmount as gel } from '../lib/currency';

interface Entry { kind: string; purpose: string | null; subscription_month: string | null; paid_on: string | null; amount: number | string; method: string | null }
interface HistoryPage { rows: Entry[]; snapshot: string; changed: boolean }
const PAGE_SIZE = 30;
const LABEL: Record<string, string> = {
  subscription: 'Абонемент', camp: 'Сбор', match: 'Взнос за матч', tournament: 'Взнос за турнир',
  equipment: 'Экипировка', individual: 'Индивидуальная тренировка', goalkeeper: 'Вратарская тренировка',
  extra: 'Дополнительная тренировка', visit: 'Доп. посещение', own_visit: 'Оплата за визит', event: 'Мероприятие',
  unverified_service: 'Запись требует сверки', opening_balance: 'Экипировка',
};

// Keep these names short for the native picker, including at large text sizes.
const GROUPS = [
  ['subscription', 'Абонементы'], ['individual', 'Инд. занятия'],
  ['goalkeeper', 'Вратарские'], ['extra', 'Доп. занятия'],
  ['match', 'Матчи'], ['tournament', 'Турниры'], ['camp', 'Сборы'], ['event', 'Мероприятия'],
  ['equipment', 'Экипировка'], ['visit', 'Доп. визиты'], ['own_visit', 'За визит'],
  ['unverified_service', 'К сверке'], ['other', 'Прочее'],
] as const;
type Category = typeof GROUPS[number][0] | 'all';
// Входящий остаток (0412) бывает только у экипировки: это не платеж, даты и способа у него нет (#1364).
const groupKind = (kind: string) => kind === 'opening_balance' ? 'equipment' : GROUPS.some(([key]) => key === kind) ? kind : 'other';

export default function ParentPaymentHistory({ player, name }: { player: string; name: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return <>
    <button type="button" className="ks-slot ks-disclosure ks-history-toggle" aria-expanded={open} aria-controls={panelId}
      aria-label={tr('История платежей: {x}', { x: name })} onClick={() => setOpen(v => !v)}>
      <b className="ks-slot-main">{tr('История платежей')}</b>
    </button>
    <div id={panelId} hidden={!open}>
      {open && <History key={player} player={player} name={name} />}
    </div>
  </>;
}

function History({ player, name }: { player: string; name: string }) {
  const [picked, setPicked] = useState<Category | null>(null); // null: родитель еще не выбирал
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

  // Пока загружена не вся история, список полный: отсутствие вида еще не проверено.
  const present = new Set<string>(rows.map(row => groupKind(row.kind)));
  const complete = !loading && !failed && !hasMore;
  const category = picked ?? (complete && !present.has('subscription') ? 'all' : 'subscription');
  const groups = complete ? GROUPS.filter(([kind]) => kind === category || present.has(kind)) : GROUPS;
  // The RPC returns a single newest-first snapshot. Keep its order and paginate
  // all operations, never derive the next offset from the filtered list.
  const visible = category === 'all' ? rows : rows.filter(row => groupKind(row.kind) === category);
  return <section className="ks-history-panel" aria-label={tr('История платежей: {x}', { x: name })}>
    <label className="ks-history-category">
      <span>{tr('Категория')}</span>
      <select className="ks-input" value={category} onChange={event => setPicked(event.currentTarget.value as Category)}>
        <option value="all">{tr('Все')}</option>
        {groups.map(([kind, title]) => <option key={kind} value={kind}>{tr(title)}</option>)}
      </select>
    </label>
    {restarted && !loading && !failed && <p role="status" className="ks-muted">{tr('История изменилась. Показаны актуальные платежи с начала списка.')}</p>}
    {visible.length > 0 && <ul className="ks-history-list" role="list">
      {visible.map((r, i) => {
        const amount = Number(r.amount);
        const purpose = r.subscription_month ? new Date(`${r.subscription_month}T12:00:00`).toLocaleDateString(locale(), { month: 'long', year: 'numeric' }) : r.purpose;
        return <li className="ks-slot" key={i}>
          <div className="ks-slot-main">
            <b>{tr(LABEL[r.kind] ?? 'Платеж')}{r.kind === 'event' && amount < 0 ? ' · ' + tr('Возврат') : ''}{purpose ? ` · ${purpose}` : ''}</b>
            {r.kind === 'opening_balance' ? <>
              <small className="ks-muted">{tr('Внесено до начала учета')}</small>
              <small className="ks-muted">{tr('Точная дата и способ оплаты не сохранились.')}</small>
            </> : <>
              <small className="ks-muted">{tr('Дата платежа: {x}', { x: r.paid_on ? fmtDate(r.paid_on) : tr('Не указано') })}</small>
              <small className="ks-muted">{tr('Способ оплаты: {x}', { x: r.method ? tr(r.method) : tr('Не указано') })}</small>
            </>}
          </div>
          <Pill tone={amount < 0 || r.kind === 'unverified_service' || r.kind === 'opening_balance' ? 'neutral' : 'success'}>{gel(amount)}</Pill>
        </li>;
      })}
    </ul>}
    {loading && <div role="status" aria-label={tr('Загрузка')}><SkeletonRows count={2} /></div>}
    {failed && <>
      <p role="alert">{tr('Не удалось загрузить историю платежей.')}</p>
      <button type="button" className="ks-btn secondary" onClick={() => { setFailed(false); setLoading(true); setOffset(0); setRequestSnapshot(null); setAttempt(n => n + 1); }}>{tr('Повторить загрузку истории')}</button>
    </>}
    {!loading && !failed && !visible.length && <p className="ks-muted" role="status">{
      hasMore ? tr('В загруженной части нет платежей этой категории. Можно проверить более ранние платежи.')
        : rows.length ? tr('В этой категории нет платежей.') : tr('Нет записей о платежах.')
    }</p>}
    {!failed && hasMore && <button type="button" className="ks-btn secondary" disabled={loading} onClick={() => { setLoading(true); setRequestSnapshot(stableSnapshot); setOffset(rows.length); }}>
      {tr('Загрузить более ранние платежи')}
    </button>}
  </section>;
}
