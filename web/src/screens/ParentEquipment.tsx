import { clubDay, fromClubLocal } from '../lib/clubTime';
import { currencySign } from '../lib/currency';
import { useCallback, useEffect, useState } from 'react';
import { BackNav } from '../ui/nav';
import { EmptyState, Pill, SkeletonRows, type Tone } from '../ui/components';
import { supabase } from '../lib/supabase';
import { errMsg, fmtDate } from '../lib/coach';
import { canonicalLocation } from '../lib/branches';
import { orderStatusLabel } from '../lib/equipment';
import { Failure, Loading } from './Message';
import NoChildEmpty, { loadNoChildLink, type NoChildLink } from './NoChildEmpty';
import ParentOrderForm, { parentOrderError } from './ParentOrderForm';
import { ONE_SIZE } from '../lib/equipmentSizes';
import { tr } from '../i18n';
import { useClubContent } from '../lib/clubProfile';
import OrderLinePhoto from './OrderLinePhoto';
import { equipmentPhotoKey } from '../lib/equipmentPhotoDefaults';
import { isFormerChild, loadMyChildren } from '../lib/myChildren';

// Экран родителя «Экипировка» (#652, этап 7, AC-20; docs/acceptance/eq-652-stage7-parent-orders-history-2026-12-05.md, Р11–Р12).
// Только читает безопасный вид eq_parent_orders (миграция 0254): права, состав ответа и признак can_edit решает база.
// Этап 7б (docs/acceptance/eq-652-stage7b-parent-order-forms-2026-12-05.md): создание, правка и отмена заказа родителем; кнопки видны только при enabled и can_edit (решает сервер).

interface Line { kit: string; size: string | null; quantity: number; unit_price: number }
interface StatusEv { status: string; at: string }
interface OrderEv { event: 'cancel' | 'restore' | 'edit'; at: string; by: 'parent' | 'club'; reason: string | null }
interface Pay { op: 'payment' | 'reversal' | 'refund'; amount: number; paid_on: string }
export interface ParentOrder {
  id: string; player_id: string; player_name: string; status: string; source: string; ordered_on: string | null; created_at: string | null;
  total: number; paid: number; due: number; bundle_adjustment: number; inscription: string | null; number: string | null; location: string | null;
  cancel_reason: string | null; can_edit: boolean; lines: Line[]; statuses: StatusEv[]; events: OrderEv[]; payments: Pay[];
}
interface Loaded { enabled: boolean; orders: ParentOrder[] }

const money = (n: number | string | null | undefined) => `${Math.round((Number(n) || 0) * 100) / 100}\u00a0${currencySign()}`;
const TONE: Record<string, Tone> = { new: 'neutral', accepted: 'primary', sewing: 'primary', ready: 'warning', issued: 'success', cancelled: 'danger' };
const orderDay = (iso: string) => clubDay(iso);
const when = (iso: string) => fmtDate(orderDay(iso));
// ordered_on в базе может быть пустым (импортные заказы, миграция 0006): дата не обязательна, иначе экран падает.
const orderTitle = (o: ParentOrder) => (o.ordered_on ? tr('Заказ от\u00a0{x}', { x: fmtDate(o.ordered_on) }) : tr('Заказ'));
const NBSP = ' ';

// Запомненный ответ между открытиями экрана: показывается в первом кадре и тихо обновляется (без пустого экрана и прыжка страницы).
let cache: Loaded | null = null;
let generation = 0; // номер «сессии» кэша: ответ, начатый до сброса, в кэш не попадает
let lastAuthUser: string | undefined;
export function resetParentEquipmentCache(): void { cache = null; generation++; lastAuthUser = undefined; }
/** Событие входа/выхода: при выходе и смене пользователя запомненные заказы забываются (чужие заказы и оплаты не показываются новому пользователю). */
export function parentEquipmentAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  const id = session?.user?.id;
  if (ev === 'SIGNED_OUT' || (id && lastAuthUser && id !== lastAuthUser)) { cache = null; generation++; }
  if (ev === 'SIGNED_OUT') lastAuthUser = undefined;
  else if (id) lastAuthUser = id;
}

// У импортных заказов дата создания условная (01.01.2000): такой год показываем без даты, это «давно, дата неизвестна».
const UNKNOWN_BEFORE = Date.parse('2001-01-01T00:00:00Z');
interface Item { key: string; ts: number; text: string }
// История заказа одним списком по времени: статусы, события и платежи без имен сотрудников.
export function orderTimeline(o: ParentOrder): Item[] {
  const items: Item[] = [];
  o.statuses.forEach((s, i) => {
    if (s.status === 'cancelled') return; // отмену показывает событие cancel
    items.push({ key: `s${i}`, ts: Date.parse(s.at), text: s.status === 'new' ? tr('Заказ создан') : orderStatusLabel(s.status) });
  });
  o.events.forEach((e, i) => {
    const who = e.by === 'parent' ? tr('родителем') : tr('клубом');
    const text = e.event === 'cancel' ? `${tr('Заказ отменен {who}', { who })}${e.reason ? `: ${e.reason}` : ''}` : e.event === 'restore' ? tr('Заказ восстановлен') : tr('Заказ изменен {who}', { who });
    items.push({ key: `e${i}`, ts: Date.parse(e.at), text });
  });
  o.payments.forEach((p, i) => {
    const amt = money(Math.abs(Number(p.amount)));
    items.push({ key: `p${i}`, ts: Date.parse(fromClubLocal(`${p.paid_on}T23:59:59`)), text: p.op === 'payment' ? tr('Оплата {amt}', { amt }) : p.op === 'refund' ? tr('Возврат {amt}', { amt }) : tr('Оплата отменена {amt}', { amt }) });
  });
  const hasCreated = items.some(i => i.text === tr('Заказ создан'));
  if (!hasCreated && o.created_at) items.push({ key: 'c', ts: Date.parse(o.created_at), text: tr('Заказ создан') });
  return items.filter(i => Number.isFinite(i.ts)).sort((a, b) => a.ts - b.ts || a.key.localeCompare(b.key));
}

function OrderCard({ o, enabled, onEdit, onDone, onStale }: { o: ParentOrder; enabled: boolean; onEdit: (o: ParentOrder) => void; onDone: (notice: string) => void; onStale: () => void }) {
  const ownProducts = useClubContent() === 'own';
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cancel = async () => {
    if (busy) return;
    setBusy(true); setErr(null);
    let r: any;
    try { r = await supabase.rpc('eq_parent_cancel_order', { o: o.id, reason }); } catch { r = { error: { message: 'network' } }; }
    setBusy(false);
    if (r?.error) { const e = parentOrderError(r.error.message, r.error.code); setErr(e.text); if (e.stale) onStale(); return; }
    onDone(tr('Заказ отменен'));
  };
  const cancelled = o.status === 'cancelled';
  const timeline = open ? orderTimeline(o) : [];
  const loc = o.location ? canonicalLocation(o.location) : null;
  return (
    <section className="ks-card" style={{ padding: 14, display: 'grid', gap: 8 }} aria-label={o.ordered_on ? tr('Заказ от {x}', { x: fmtDate(o.ordered_on) }) : tr('Заказ')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>{orderTitle(o)}</b>
        <Pill tone={TONE[o.status] ?? 'neutral'}>{orderStatusLabel(o.status)}</Pill>
      </div>
      {cancelled && o.cancel_reason && <div className="ks-muted">{tr('Причина отмены: {cancel_reason}', { cancel_reason: o.cancel_reason })}</div>}
      <ul className="ks-order-history-lines" role="list">
        {o.lines.map((l, i) => {
          const photoKey = ownProducts ? equipmentPhotoKey(l.kit) : undefined;
          return <li key={i}>
            <OrderLinePhoto key={photoKey ?? ''} photoKey={photoKey} />
            <span><b>{tr(l.kit)}</b>{l.size && l.size !== ONE_SIZE ? tr(', размер{NBSP}{size}', { NBSP, size: l.size }) : ''}{l.quantity > 1 ? tr(', {quantity}{NBSP}шт.', { quantity: l.quantity, NBSP }) : ''} — {money(Number(l.unit_price) * l.quantity)}</span>
          </li>;
        })}
      </ul>
      {(o.inscription || o.number) && <div className="ks-muted">{[o.inscription && tr('Надпись: {inscription}', { inscription: o.inscription }), o.number && tr('Номер: {number}', { number: o.number })].filter(Boolean).join(' · ')}</div>}
      {loc && <div className="ks-muted">{tr('Площадка: {loc}', { loc })}</div>}
      <div style={{ display: 'grid', gap: 2 }}>
        {Number(o.bundle_adjustment) < 0 && <div className="ks-muted">{tr('Скидка за комплект: {x}', { x: money(o.bundle_adjustment) })}</div>}
        <div>{tr('Итого:')} <b>{money(o.total)}</b></div>
        <div>{tr('Оплачено: {x}', { x: money(o.paid) })}</div>
        {!cancelled && Number(o.due) > 0 && <div>{tr('Остаток:')} <b>{money(o.due)}</b></div>}
      </div>
      <button type="button" className="ks-btn secondary" aria-expanded={open} onClick={() => setOpen(v => !v)}>{open ? tr('Скрыть историю') : tr('История заказа')}</button>
      {open && (
        <ol aria-label={tr('История заказа')} style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
          {timeline.map(t => <li key={t.key}>{t.ts < UNKNOWN_BEFORE ? t.text : `${when(new Date(t.ts).toISOString())}: ${t.text}`}</li>)}
        </ol>
      )}
      {enabled && o.can_edit && !asking && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="ks-btn secondary" onClick={() => onEdit(o)}>{tr('Изменить')}</button>
          <button type="button" className="ks-btn secondary" onClick={() => setAsking(true)}>{tr('Отменить заказ')}</button>
        </div>
      )}
      {enabled && o.can_edit && asking && (
        <div style={{ display: 'grid', gap: 8 }}>
          <b>{tr('Отменить заказ?')}</b>
          <label className="field">{tr('Причина (необязательно)')}<input aria-label={tr('Причина (необязательно)')} value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
          {err && <div role="alert">{err}</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="ks-btn" disabled={busy} onClick={() => void cancel()}>{tr('Да, отменить заказ')}</button>
            <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setAsking(false); setErr(null); }}>{tr('Не отменять')}</button>
          </div>
        </div>
      )}
    </section>
  );
}

/** linkCta — экран открыт в кабинете родителя (#1265): без привязанного ребенка вместо «Заказов пока нет» показываем, как его подключить. */
export default function ParentEquipment({ onBack, linkCta }: { onBack: () => void; linkCta?: boolean }) {
  const [data, setData] = useState<Loaded | null>(cache);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [kids, setKids] = useState<{ id: string; name: string }[]>([]);
  const [kidsState, setKidsState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [kidsReload, setKidsReload] = useState(0);
  const [link, setLink] = useState<NoChildLink | null>(null);
  const [mode, setMode] = useState<null | { type: 'create' } | { type: 'edit'; o: ParentOrder }>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async (): Promise<{ ok: true; v: Loaded } | { ok: false; e: string }> => {
    const r = await supabase.rpc('eq_parent_orders', { p: null });
    if (r.error) return { ok: false, e: errMsg(r.error) };
    const v = r.data as Loaded | null;
    if (!v || !Array.isArray(v.orders)) return { ok: false, e: tr('Пустой ответ сервера') };
    return { ok: true, v: { enabled: Boolean(v.enabled), orders: v.orders } };
  }, []);
  useEffect(() => {
    let alive = true;
    const gen = generation;
    void load().then(r => {
      if (!alive || gen !== generation) return; // экран закрыт или пользователь сменился: ответ не используется
      if (r.ok) { cache = r.v; setData(r.v); setError(null); } else if (!cache) setError(r.e);
    });
    return () => { alive = false; };
  }, [load, reload]);

  // Список детей (#1360): ошибка и сбой сети отличаются от успешного пустого ответа. При ошибке кнопка заказа не исчезает молча:
  // экран показывает, что оформить заказ сейчас нельзя, и дает «Повторить». Поздний ответ прежнего пользователя не используется.
  useEffect(() => {
    let alive = true;
    const gen = generation;
    setKidsState('loading');
    void loadMyChildren().then(async r => {
      if (!alive || gen !== generation) return;
      if (r.error || !r.kids) { setKids([]); setKidsState('error'); return; }
      const nextLink = linkCta && !r.kids.length ? await loadNoChildLink() : null;
      if (!alive || gen !== generation) return;
      setLink(nextLink);
      setKids(r.kids.filter(k => !isFormerChild(k)).map(k => ({ id: k.player_id, name: k.full_name }))); // бывшему новый заказ не оформляется (#707)
      setKidsState('ok');
    });
    return () => { alive = false; };
  }, [kidsReload, linkCta]);

  if (error && !data) return <Failure title={tr('Не удалось загрузить экипировку')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} back={<BackNav onBack={onBack} managed />} />;
  if (!data) return <><BackNav onBack={onBack} managed /><Loading title={tr('Экипировка')} rows={3} card /></>;

  const groups: string[] = [];
  for (const o of data.orders) if (!groups.includes(o.player_id)) groups.push(o.player_id);
  const done = (text: string) => { setMode(null); setNotice(text); setReload(n => n + 1); };
  const stale = () => setReload(n => n + 1);
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Экипировка')}</h1>
      {notice && <div className="ks-card" role="status" style={{ padding: 12 }}>{notice}</div>}
      {mode ? (
        <ParentOrderForm kids={kids} order={mode.type === 'edit' ? mode.o : undefined} onClose={() => setMode(null)} onDone={done} onStale={stale} />
      ) : (
        <>
          {data.enabled && kidsState === 'error' && (
            <div className="ks-card" role="alert" style={{ padding: 12, display: 'grid', gap: 8 }}>
              <div>{tr('Не удалось загрузить список детей, поэтому оформить заказ сейчас нельзя.')}</div>
              <button type="button" className="ks-btn secondary" onClick={() => setKidsReload(n => n + 1)}>{tr('Повторить')}</button>
            </div>
          )}
          {data.enabled && kids.length > 0 && <button type="button" className="ks-btn" onClick={() => { setNotice(null); setMode({ type: 'create' }); }}>{tr('Заказать экипировку')}</button>}
          {!data.enabled && <div className="ks-muted">{tr('Прием заказов сейчас закрыт. Историю уже оформленных заказов можно смотреть здесь.')}</div>}
          {data.orders.length === 0 && (linkCta && kidsState === 'loading'
            ? <div role="status" aria-label={tr('Загрузка')}><SkeletonRows count={2} card /></div>
            : link && kidsState === 'ok' ? <NoChildEmpty state={link} scope="equipment" />
            : <EmptyState icon="box" title={tr('Заказов пока нет')} text={tr('Здесь появятся заказы экипировки ваших детей и их история.')} />)}
          {groups.map(pid => {
            const orders = data.orders.filter(o => o.player_id === pid);
            return (
              <div key={pid} style={{ display: 'grid', gap: 8 }}>
                <p className="ks-label">{orders[0].player_name}</p>
                {orders.map(o => <OrderCard key={o.id} o={o} enabled={data.enabled} onEdit={x => { setNotice(null); setMode({ type: 'edit', o: x }); }} onDone={done} onStale={stale} />)}
              </div>
            );
          })}
        </>
      )}
    </main>
  );
}
