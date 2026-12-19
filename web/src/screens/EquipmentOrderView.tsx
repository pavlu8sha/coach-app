import { useEffect, useRef, useState } from 'react';
import { fmtDate, today, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { Pill, SwitchRow } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { allKitsIssued, isCancelled, lastStatusDate, nextStatus, orderStatusLabel, prevStatus } from '../lib/equipment';
import { tr } from '../i18n';
import { Order, Line, ORDER_COLS, gel, num, errText, useNumberNote } from './equipmentOrder';
import { useCatalog } from './EquipmentCatalog';

interface Pay { id: string; amount: number | string; paid_on: string; method: string | null; op: string; note: string | null; cancels: string | null }
// Предпросмотр расчета скидки (eq_bundle_preview / eq_restore_preview): суммы заказов игрока до и после, переплата.
interface BundlePreview { fingerprint?: string; state?: string; changed?: boolean; overpaid?: number | string; orders?: { order_id: string; frozen?: boolean; total_before: number | string; total_after: number | string; paid?: number | string }[] }
const bundleAsk = (title: string, who: string, pv: BundlePreview, confirmLabel: string, intro?: string) => {
  const rows = (pv.orders ?? []).filter(x => !x.frozen && Number(x.total_before) !== Number(x.total_after));
  const over = Number(pv.overpaid ?? 0);
  const lines: [string, string][] = [[tr('Игрок'), who], ...rows.map((x, i): [string, string] => [tr('Заказ {x}', { x: i + 1 }), `${gel(Number(x.total_before))} → ${gel(Number(x.total_after))}`])];
  const note = [intro, rows.length > 0 ? tr('Суммы заказов изменятся по скидке на комплект.') : tr('Суммы заказов не изменятся.'), over > 0 ? tr('Переплата {x} останется на заказе, платежи не меняются.', { x: gel(over) }) : ''].filter(Boolean).join(' ');
  return { title, lines, note, confirmLabel };
};
// Строка заказа: размер и количество правятся отдельно по каждой вещи (0125).
function LineEditor({ line, locked, last, busy, onSave, onRemove }: { line: Line; locked: boolean; last: boolean; busy: boolean; onSave: (size: string, qty: number) => void; onRemove: () => void }) {
  const [size, setSize] = useState(line.size ?? '');
  const [qty, setQty] = useState(line.quantity);
  const dirty = size.trim() !== (line.size ?? '') || qty !== line.quantity;
  return (
    <div>
      <label className="field">{tr('Размер')}<input aria-label={tr('Размер: {kit}', { kit: line.kit })} placeholder={tr('Например, 140')} value={size} maxLength={40} onChange={e => setSize(e.target.value)} /></label>
      <label className="field">{tr('Количество')}<input aria-label={tr('Количество: {kit}', { kit: line.kit })} type="number" inputMode="numeric" min={1} max={10} value={qty} disabled={locked} onChange={e => setQty(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} /></label>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button type="button" className="ks-btn" style={{ flex: 1 }} disabled={busy || !dirty} onClick={() => onSave(size, qty)}>{tr('Сохранить')}</button>
        {!locked && !last && <button type="button" className="ks-btn secondary" style={{ flex: 1 }} disabled={busy} onClick={onRemove}>{tr('Убрать')}</button>}
      </div>
    </div>
  );
}

export function OrderView({ order, knownNumber, onBack, onChanged }: { order: Order; knownNumber?: string; onBack: () => void; onChanged: (o: Order) => void }) {
  const [o, setO] = useState(order);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [payDate, setPayDate] = useState(today());
  const [payDateErr, setPayDateErr] = useState<string | null>(null);
  const [insc, setInsc] = useState(order.inscription ?? '');
  const [number, setNumber] = useState(order.number ?? '');
  const numberNote = useNumberNote(order.player_id ?? undefined, number);
  const [loc, setLoc] = useState(order.location ?? '');
  const [inst, setInst] = useState(order.installment);
  const [total, setTotal] = useState(String(order.total));
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { ask, dialog: confirmDialog } = useConfirm();
  const msgRef = useRef<HTMLParagraphElement>(null);
  const orderRequest = useRef(false);
  const totalUnverified = useRef(false);
  // A transport failure does not prove that the write rolled back. Keep the exact confirmed preview
  // until a new fingerprint under the server's player lock, or an acknowledged replay, proves the outcome.
  type Reprice = { playerId: string; acknowledged?: boolean; preview: BundlePreview & { fingerprint: string } };
  const pendingReprice = useRef<Reprice | null>(null);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [gone, setGone] = useState(false);
  const { kits: catalog } = useCatalog();
  const [addKit, setAddKit] = useState('');
  const [addSize, setAddSize] = useState('');
  const [orderedOn, setOrderedOn] = useState(order.ordered_on ?? '');
  const [cancelReason, setCancelReason] = useState('');
  // Журнал оплат заказа (#471, 0188): отмена оплаты и возврат. Ключ идемпотентности живет, пока операция не прошла: повторное нажатие после обрыва связи не задвоит запись.
  const [pays, setPays] = useState<Pay[]>([]);
  const [reason, setReason] = useState('');
  const [refundAmt, setRefundAmt] = useState('');
  const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);
  const payKey = useRef(newKey());
  const refundKey = useRef(newKey());
  // Кнопки внизу экрана, сообщение вверху: показываем его, чтобы ошибка сохранения не оставалась за кадром.
  useEffect(() => { msg && msgRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); }, [msg]);
  useEffect(() => { if (gone) onBack(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = async (expectedTotal?: number): Promise<Order | null> => {
    const r = await supabase.from('equipment_orders').select(`${ORDER_COLS}, players(full_name)`).eq('id', order.id).maybeSingle();
    if (!r.error && r.data) {
      const d = r.data as unknown as Order;
      const fresh = { ...d, total: Number(d.total), paid: Number(d.paid) };
      if (!Number.isFinite(fresh.total) || (expectedTotal !== undefined && fresh.total !== expectedTotal)) return null;
      // После пересчета скидки или правки состава не отправляем старую сумму при сохранении номера.
      if (fresh.total !== o.total) setTotal(String(fresh.total));
      setO(fresh);
      onChanged(fresh); // «Назад» через стек навигации список не перезагружает: без этого заказ открывается по старой копии
      return fresh;
    }
    return null;
  };
  // Скидка на комплект считается в базе (0208) при создании, правке, отмене и восстановлении заказа. Кнопка «Пересчитать» нужна после
  // исправления настроек или для проверки: показываем предпросмотр сервера и применяем его же расчет после подтверждения.
  const offerBundle = async (fresh: Order) => {
    if (!fresh.player_id) return setMsg({ ok: true, text: tr('Скидку посчитать нельзя: у заказа нет игрока.') });
    const r = await supabase.rpc('eq_bundle_preview', { p: fresh.player_id });
    if (r.error) return setMsg({ ok: false, text: errText(r.error.message) });
    const pv = (r.data ?? {}) as BundlePreview;
    if (pv.state === 'unchecked') return setMsg({ ok: false, text: tr('Скидка не рассчитана: исправьте настройки скидки в «Настройках клуба».') });
    if (!pv.changed) return setMsg({ ok: true, text: tr('Суммы заказов игрока уже верные.') });
    if (!pv.fingerprint) return setMsg({ ok: false, text: errText('confirm required') });
    await confirmReprice({ playerId: fresh.player_id, preview: { ...pv, fingerprint: pv.fingerprint } });
  };
  const confirmReprice = async (intent: Reprice) => {
    if (orderRequest.current) return;
    const yes = await ask(bundleAsk(tr('Пересчитать суммы по скидке на комплект?'), o.players?.full_name ?? tr('Игрок'), intent.preview, tr('Применить')));
    if (yes) await run('reprice', () => supabase.rpc('eq_bundle_recalc', { p: intent.playerId, mode: 'manual', expect: intent.preview.fingerprint }), tr('Суммы пересчитаны.'), intent);
  };
  const setUnverified = (unverified: boolean) => {
    totalUnverified.current = unverified;
    setRefreshRequired(unverified);
  };
  const reconcile = async (verifyVersion = false) => {
    let fresh: Order | null = null;
    try {
      const intent = pendingReprice.current;
      if (intent?.acknowledged && !verifyVersion) {
        const row = intent.preview.orders?.find(x => x.order_id === order.id);
        // Acknowledgement validates the original preview. A stale replica/cache must not replace it.
        if (row && row.total_after != null && Number.isFinite(Number(row.total_after))) fresh = await refresh(Number(row.total_after));
      } else if (intent) {
        // A plain order SELECT can still see the old committed row while the first write is in flight.
        // eq_bundle_preview locks the same player as apply. If its fingerprint is still the original,
        // the first request might not have reached that lock yet. This retry must stay read-only.
        const r = await supabase.rpc('eq_bundle_preview', { p: intent.playerId });
        const pv = r.data as BundlePreview | null;
        const row = pv?.orders?.find(x => x.order_id === order.id);
        const original = intent.preview.orders?.find(x => x.order_id === order.id);
        const expected = original?.total_after;
        const liveTotal = row?.total_before;
        const changed = (intent.preview.orders ?? []).filter(x => !x.frozen && x.total_before != null &&
          x.total_after != null && Number(x.total_before) !== Number(x.total_after));
        // A fingerprint is not a version counter: an unrelated payment can change it temporarily.
        // An unknown outcome needs the originally confirmed effects, possibly on a sibling order
        // when this order was not meant to change. An acknowledged request is already terminal.
        const effectsVisible = expected != null && liveTotal != null && Number(expected) === Number(liveTotal) &&
          changed.length > 0 && changed.every(x => {
            const observed = pv?.orders?.find(y => y.order_id === x.order_id)?.total_before;
            return observed != null && Number(observed) === Number(x.total_after);
          });
        if (!r.error && pv?.fingerprint && pv.fingerprint !== intent.preview.fingerprint &&
            liveTotal != null && Number.isFinite(Number(liveTotal)) && (intent.acknowledged || effectsVisible)) {
          fresh = await refresh(Number(liveTotal));
        }
      } else {
        fresh = await refresh();
      }
    } catch { /* A failed read cannot confirm the total. */ }
    if (fresh) pendingReprice.current = null;
    setUnverified(!fresh);
    return fresh !== null;
  };
  const retryRefresh = async () => {
    if (orderRequest.current) return;
    orderRequest.current = true;
    setBusy('refresh');
    try { await reconcile(true); } finally { orderRequest.current = false; setBusy(null); }
  };
  const run = async (key: string, f: () => PromiseLike<{ error: { message: string; code?: string } | null; status?: number }>, ok?: string, intent?: Reprice) => {
    if (orderRequest.current || (key === 'edit' && totalUnverified.current) ||
        (pendingReprice.current && intent !== pendingReprice.current)) return false;
    orderRequest.current = true;
    setBusy(key);
    setMsg(null);
    try {
      const r = await f();
      if (r.error) {
        // postgrest-js normally *resolves* network failures with status=0 and no SQLSTATE.
        // Only an actual database rejection is evidence this RPC did not commit.
        if (intent && (r.status === 0 || !/^[0-9A-Z]{5}$/.test(r.error.code ?? ''))) {
          pendingReprice.current = intent;
          setUnverified(true);
        } else if (key !== 'del') await reconcile();
        setMsg({ ok: false, text: errText(r.error.message) });
        return false;
      }
      if (intent) pendingReprice.current = { ...intent, acknowledged: true };
      // A successful write stays successful even if its follow-up read fails.
      // This preserves the existing payment/request-key lifecycle.
      if (key !== 'del') await reconcile();
      if (ok) setMsg({ ok: true, text: ok });
      void loadPays();
      return true;
    } catch (e) {
      if (key !== 'del') {
        if (intent) pendingReprice.current = intent;
        setUnverified(true);
      }
      setMsg({ ok: false, text: errText(errMsg(e)) });
      return false;
    } finally {
      orderRequest.current = false;
      setBusy(null);
    }
  };
  const loadPays = async () => {
    const r = await supabase.from('service_payments').select('id, amount, paid_on, method, op, note, cancels').eq('kind', 'equipment').eq('ref_id', order.id).order('paid_on', { ascending: true });
    if (!r.error) setPays((r.data ?? []) as unknown as Pay[]);
  };
  useEffect(() => { void loadPays(); }, [order.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (gone) return null;
  const hist = o.equipment_order_status_history ?? [];
  const issued = new Map(o.equipment_issues.map(i => [i.kit, i]));
  const kitsInOrder = [...new Set(o.equipment_order_lines.map(l => l.kit))];

  // Шаг назад только для администратора (проверяет база). Спрашиваем подтверждение: запись попадет в историю.
  const stepBack = async () => {
    const prev = prevStatus(o.status);
    if (!prev) return;
    if (!(await ask({ title: tr('Вернуть статус?'), lines: [[tr('Игрок'), o.players?.full_name ?? tr('Игрок')], [tr('Сейчас'), orderStatusLabel(o.status)], [tr('Будет'), orderStatusLabel(prev)]], note: tr('Возврат попадет в историю статусов.'), confirmLabel: tr('Вернуть') }))) return;
    await run('status', () => supabase.rpc('eq_set_order_status', { o: o.id, st: prev }), tr('Статус возвращен.'));
  };
  const removeLine = async (l: Line) => {
    if (!l.id) return;
    if (!(await ask({ title: tr('Убрать вещь из заказа?'), lines: [[tr('Игрок'), o.players?.full_name ?? tr('Игрок')], [tr('Вещь'), `${l.kit}${l.size ? ` (${l.size})` : ''} × ${l.quantity}`]], note: tr('Сумма заказа уменьшится на стоимость вещи.'), confirmLabel: tr('Убрать'), danger: true }))) return;
    await run(`rm-${l.id}`, () => supabase.rpc('eq_delete_line', { l: l.id }), tr('Вещь убрана.'));
  };
  // Отмена и восстановление (#471, 0185): только администратор; платежи и суммы не меняются.
  const cancelOrder = async () => {
    const why = cancelReason.trim();
    if (!why) return setMsg({ ok: false, text: tr('Укажите причину отмены.') });
    if (!(await ask({ title: tr('Отменить заказ?'), lines: [[tr('Игрок'), o.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(o.total)], [tr('Оплачено'), gel(o.paid)], [tr('Причина'), why]], note: o.paid > 0 ? tr('Оплата останется на заказе. Возврат денег решает администратор отдельно.') : tr('Заказ можно будет восстановить.'), confirmLabel: tr('Отменить заказ'), danger: true }))) return;
    if (await run('cancel', () => supabase.rpc('eq_cancel_order', { o: o.id, reason: why }), tr('Заказ отменен.'))) setCancelReason('');
  };
  // Восстановление меняет скидку на комплект: сначала предпросмотр сервера, подтверждение с суммами до и после, потом вызов с confirm = true.
  const restoreOrder = async () => {
    const r = await supabase.rpc('eq_restore_preview', { o: o.id });
    if (r.error) return setMsg({ ok: false, text: errText(r.error.message) });
    const pv = (r.data ?? {}) as BundlePreview;
    const yes = await ask(bundleAsk(tr('Восстановить заказ?'), o.players?.full_name ?? tr('Игрок'), pv, tr('Восстановить'), tr('Заказ вернется в статус, который был до отмены.')));
    if (!yes) return;
    await run('restore', () => supabase.rpc('eq_restore_order', { o: o.id, note: null, expect: pv.fingerprint ?? null }), tr('Заказ восстановлен.'));
  };
  // Отмена оплаты и возврат денег (#471, 0188): только администратор, причина обязательна.
  const reversePayment = async (p: Pay) => {
    if (!(await ask({ title: tr('Отменить оплату?'), lines: [[tr('Игрок'), o.players?.full_name ?? tr('Игрок')], [tr('Оплата'), `${fmtDate(p.paid_on)} · ${gel(Number(p.amount))}`], [tr('Причина'), reason.trim()]], note: tr('Появится запись с минусом на ту же сумму. Саму оплату удалить нельзя.'), confirmLabel: tr('Отменить'), danger: true }))) return;
    if (await run(`rev-${p.id}`, () => supabase.rpc('eq_reverse_payment', { pid: p.id, note: reason.trim(), req: newKey() }), tr('Оплата отменена.'))) setReason('');
  };
  const refund = async () => {
    const amt = num(refundAmt);
    if (!(await ask({ title: tr('Записать возврат?'), lines: [[tr('Игрок'), o.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(amt)], [tr('Способ'), tr(method)], [tr('Причина'), reason.trim()]], note: tr('Появится запись возврата с минусом. Деньги возвращаются вручную, итог заказа не меняется.'), confirmLabel: tr('Записать возврат'), danger: true }))) return;
    if (await run('refund', () => supabase.rpc('eq_refund', { o: o.id, amt, d: null, mth: method, note: reason.trim(), req: refundKey.current }), tr('Возврат записан.'))) { setRefundAmt(''); setReason(''); refundKey.current = newKey(); }
  };
  const deleteOrder = async () => {
    if (!(await ask({ title: tr('Удалить заказ?'), lines: [[tr('Игрок'), o.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(o.total)]], note: tr('Заказ будет удален. Отменить нельзя.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    if (await run('del', () => supabase.rpc('eq_delete_order', { o: o.id }))) setGone(true);
  };
  const repriceUnresolved = pendingReprice.current !== null;
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1 style={{ overflowWrap: 'anywhere' }}>{o.players?.full_name ?? tr('Заказ')}</h1>
      <p className="muted">{o.ordered_on ? fmtDate(o.ordered_on) : tr('Дата не указана')} · {tr('оплачено {x} из {x2}', { x: gel(o.paid), x2: gel(o.total) })}{o.installment ? tr(' · рассрочка') : ''}</p>
      {msg && <p ref={msgRef} role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}
      {refreshRequired && <div className="ks-card">
        <p role="alert">{tr('Не удалось обновить сумму заказа. Обновите заказ перед сохранением.')}</p>
        <button type="button" className="ks-btn secondary" disabled={busy !== null} onClick={() => void retryRefresh()}>
          {tr('Обновить заказ')}
        </button>
        {pendingReprice.current && !pendingReprice.current.acknowledged && <>
          <p className="muted">{tr('Результат пересчета пока не подтвержден. Можно проверить заказ или повторить тот же пересчет с подтверждением.')}</p>
          <button type="button" className="ks-btn secondary" disabled={busy !== null} onClick={() => { const intent = pendingReprice.current; if (intent) void confirmReprice(intent); }}>
            {tr('Повторить пересчет')}
          </button>
        </>}
      </div>}

      {isCancelled(o) ? (
        <>
          <h3>{tr('Заказ отменен')}</h3>
          <div className="ks-card">
            <div className="ks-line"><b>{tr('Отменен')}</b>{o.cancelled_at && <span className="muted">{fmtDate(o.cancelled_at.slice(0, 10))}</span>}</div>
            {o.cancel_reason && <p className="muted" style={{ marginTop: 8, overflowWrap: 'anywhere' }}>{tr('Причина: {cancel_reason}', { cancel_reason: o.cancel_reason })}</p>}
            <p className="muted" style={{ marginTop: 8 }}>{o.paid > 0 ? tr('Оплачено {x}: к возврату, решает администратор.', { x: gel(o.paid) }) : tr('Оплат по заказу нет.')} {tr('Вещи, оплату и данные отмененного заказа менять нельзя.')}</p>
            <div className="ks-muted" style={{ fontSize: 13, marginTop: 8 }}>
              {o.equipment_order_lines.map((l, i) => <div key={i}>{l.kit}{l.size ? ` (${l.size})` : ''} × {l.quantity}{issued.has(l.kit) ? tr(' · выдано') : ''}</div>)}
            </div>
            <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={repriceUnresolved || busy === 'restore'} onClick={() => void restoreOrder()}>{tr('Восстановить заказ')}</button>
          </div>
          {confirmDialog}
        </>
      ) : <>
      <h3>{tr('Статус заказа')}</h3>
      <div className="ks-card">
        <div className="ks-line"><b>{orderStatusLabel(o.status)}</b>{lastStatusDate(hist) && <span className="muted">{tr('с {x}', { x: fmtDate(lastStatusDate(hist) as string) })}</span>}</div>
        {nextStatus(o.status) === 'issued' && !allKitsIssued(o.equipment_order_lines, o.equipment_issues) && (
          <p className="muted" style={{ marginTop: 8 }}>{tr('Статус «Выдан» станет доступен, когда будут выданы все вещи заказа.')}</p>
        )}
        {nextStatus(o.status) && (
          <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={repriceUnresolved || busy === 'status' || (nextStatus(o.status) === 'issued' && !allKitsIssued(o.equipment_order_lines, o.equipment_issues))} onClick={() => void run('status', () => supabase.rpc('eq_set_order_status', { o: o.id, st: nextStatus(o.status) }), tr('Статус обновлен.'))}>
            {tr('Перевести: {x}', { x: orderStatusLabel(nextStatus(o.status)) })}
          </button>
        )}
        {prevStatus(o.status) && (
          <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={repriceUnresolved || busy === 'status'} onClick={() => void stepBack()}>
            {tr('Вернуть: {x}', { x: orderStatusLabel(prevStatus(o.status)) })}
          </button>
        )}
        {hist.length > 0 && (
          <div className="ks-muted" style={{ fontSize: 13, marginTop: 8 }}>
            {[...hist].sort((a, b) => b.changed_at.localeCompare(a.changed_at)).map((h, i) => (
              <div key={i}>{fmtDate(h.changed_at.slice(0, 10))} · {orderStatusLabel(h.status)}{h.changed_by_name ? ` · ${h.changed_by_name}` : ''}</div>
            ))}
          </div>
        )}
      </div>

      <h3>{tr('Вещи и выдача')}</h3>
      <label className="field">{tr('Кто выдает (для отметок)')}<input value={who} maxLength={40} onChange={e => setWho(e.target.value)} /></label>
      {kitsInOrder.map(k => {
        const lines = o.equipment_order_lines.filter(l => l.kit === k);
        const i = issued.get(k);
        return (
          <div className="ks-card" key={k}>
            <div className="ks-line"><b>{k}</b><Pill tone={i ? 'success' : 'neutral'} dot>{i ? tr('Выдано {x}', { x: fmtDate(i.issued_on) }) : tr('Не выдано')}</Pill></div>
            {i?.issued_by && <div className="ks-muted" style={{ fontSize: 13 }}>{tr('выдал: {issued_by}', { issued_by: i.issued_by })}</div>}
            {lines.map((l, n) => l.id
              ? <LineEditor key={`${l.id}-${l.size}-${l.quantity}`} line={l} locked={!!i} last={o.equipment_order_lines.length <= 1} busy={repriceUnresolved || busy === `ln-${l.id}` || busy === `rm-${l.id}`}
                  onSave={(size, qty) => void run(`ln-${l.id}`, () => supabase.rpc('eq_edit_line', { l: l.id, sz: size, qty }), tr('Сохранено.'))} onRemove={() => void removeLine(l)} />
              : <div key={n} className="ks-muted" style={{ fontSize: 13 }}>{l.size ?? tr('размер не указан')} × {l.quantity}</div>)}
            <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={repriceUnresolved || busy === k} onClick={() => void run(k, () => supabase.rpc('eq_set_issued', { o: o.id, k, on_: !i, who }))}>{i ? tr('Снять выдачу') : tr('Отметить выдачу')}</button>
          </div>
        );
      })}

      <h3>{tr('Добавить вещь')}</h3>
      <div className="ks-card">
        <label className="field">{tr('Вещь')}<select value={addKit} onChange={e => setAddKit(e.target.value)}><option value="">{tr('Выберите вещь')}</option>{(catalog ?? []).filter(k => !issued.has(k.kit)).map(k => <option key={k.kit} value={k.kit}>{k.kit} — {gel(k.price)}</option>)}</select></label>
        <label className="field">{tr('Размер новой вещи')}<input value={addSize} maxLength={40} onChange={e => setAddSize(e.target.value)} /></label>
        <button type="button" className="ks-btn secondary" disabled={repriceUnresolved || busy === 'add' || !addKit} onClick={() => void run('add', () => supabase.rpc('eq_add_line', { o: o.id, k: addKit, sz: addSize, qty: 1 }), tr('Вещь добавлена.')).then(ok => { if (ok) { setAddKit(''); setAddSize(''); } })}>{tr('Добавить в заказ')}</button>
      </div>

      <h3>{tr('Оплата')}</h3>
      <label className="field">{tr('Способ оплаты')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option><option value="Наличные">{tr('Наличные')}</option><option value="Перевод">{tr('Перевод')}</option></select></label>
      <label className="field">{tr('Сумма платежа, ₾')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field">{tr('Дата платежа')}<input type="date" max={today()} value={payDate} onChange={e => { setPayDate(e.target.value); setPayDateErr(null); }} /></label>
      {payDateErr && <p className="ks-callout" role="alert">{payDateErr}</p>}
      <button type="button" className="ks-btn" disabled={repriceUnresolved || busy === 'pay' || !method || !payDate || amount.trim() === '' || Number.isNaN(num(amount)) || num(amount) <= 0} onClick={() => {
        if (payDate > today()) return setPayDateErr(tr('Дата платежа не может быть в будущем.'));
        void run('pay', () => supabase.rpc('eq_add_payment', { o: o.id, amt: num(amount), d: payDate, mth: method, req: payKey.current }), tr('Платеж записан.')).then(ok => { if (ok) { setAmount(''); setPayDate(today()); payKey.current = newKey(); } });
      }}>{tr('Записать платеж')}</button>

      {pays.length > 0 && (
        <>
          <h3>{tr('Журнал оплат')}</h3>
          <div className="ks-card">
            {pays.map(p => {
              const reversed = pays.some(x => x.cancels === p.id);
              const kind = p.op === 'reversal' ? tr('Отмена оплаты') : p.op === 'refund' ? tr('Возврат') : p.op === 'opening_balance' ? tr('Внесено до начала учета') : reversed ? tr('Оплата отменена') : tr('Оплата');
              return (
                <div className="ks-line" key={p.id} style={{ alignItems: 'flex-start', marginBottom: 12 }}>
                  <span style={{ overflowWrap: 'anywhere' }}>{p.op === 'opening_balance' ? kind : `${fmtDate(p.paid_on)} · ${kind}${p.method ? ` · ${tr(p.method)}` : ''}${p.note ? ` · ${p.note}` : ''}`}</span>
                  <b>{gel(Number(p.amount))}</b>
                  {p.op === 'payment' && !reversed && (
                    <button type="button" className="ks-btn secondary" disabled={repriceUnresolved || busy === `rev-${p.id}` || !reason.trim()} onClick={() => void reversePayment(p)}>{tr('Отменить оплату')}</button>
                  )}
                </div>
              );
            })}
          </div>
          <label className="field">{tr('Причина (для отмены оплаты и возврата)')}<input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
          <label className="field">{tr('Сумма возврата, ₾')}<input inputMode="decimal" value={refundAmt} onChange={e => setRefundAmt(e.target.value)} /></label>
          <button type="button" className="ks-btn secondary" disabled={repriceUnresolved || busy === 'refund' || !method || !reason.trim() || refundAmt.trim() === '' || Number.isNaN(num(refundAmt)) || num(refundAmt) <= 0} onClick={() => void refund()}>{tr('Записать возврат')}</button>
        </>
      )}

      <h3>{tr('Данные заказа')}</h3>
      <label className="field">{tr('Надпись')}<input value={insc} maxLength={40} onChange={e => setInsc(e.target.value)} /></label>
      <label className="field">{tr('Номер')}<input value={number} maxLength={10} onChange={e => setNumber(e.target.value)} /></label>
      {numberNote && <p className="ks-callout" role="status">{numberNote}</p>}
      {!number.trim() && knownNumber && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={() => setNumber(knownNumber)}>{tr('Подставить номер {knownNumber} из другого заказа игрока', { knownNumber })}</button>}
      <label className="field">{tr('Дата заказа')}<input type="date" max={today()} value={orderedOn} onChange={e => setOrderedOn(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={repriceUnresolved || busy === 'date' || !orderedOn || orderedOn === (o.ordered_on ?? '')} onClick={() => void run('date', () => supabase.rpc('eq_set_order_date', { o: o.id, d: orderedOn }), tr('Дата сохранена.'))}>{tr('Сохранить дату')}</button>
      <label className="field">{tr('Локация')}<input value={loc} maxLength={40} onChange={e => setLoc(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy !== null || refreshRequired} onClick={() => void offerBundle(o)}>{tr('Пересчитать по скидке на комплект')}</button>
      <label className="field">{tr('Сумма заказа, ₾')}<input inputMode="decimal" value={total} onChange={e => setTotal(e.target.value)} /></label>
      <div style={{ marginTop: 12 }}><SwitchRow id="inst" label={tr('Рассрочка')} checked={inst} onChange={setInst} /></div>
      <button type="button" className="ks-btn" style={{ marginTop: 16 }} disabled={busy !== null || refreshRequired || Number.isNaN(num(total))} onClick={() => void run('edit', () => supabase.rpc('eq_edit_order', { o: o.id, insc, num: number, inst, loc, new_total: num(total) }), tr('Сохранено.'))}>{tr('Сохранить')}</button>
      <div style={{ height: 8 }} />
      <h3>{tr('Отмена заказа')}</h3>
      <label className="field">{tr('Причина отмены')}<input value={cancelReason} maxLength={200} onChange={e => setCancelReason(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={repriceUnresolved || busy === 'cancel' || !cancelReason.trim()} onClick={() => void cancelOrder()}>{tr('Отменить заказ')}</button>
      <div style={{ height: 8 }} />
      <button type="button" className="ks-btn secondary" disabled={repriceUnresolved || busy === 'del'} onClick={() => void deleteOrder()}>{tr('Удалить заказ')}</button>
      {confirmDialog}
      </>}
    </main>
  );
}
