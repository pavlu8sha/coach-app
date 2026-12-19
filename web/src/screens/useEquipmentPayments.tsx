import { useEffect, useRef, useState } from 'react';
import { fmtDate, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useConfirm } from '../ui/ConfirmSheet';
import { tr } from '../i18n';
import { Order, gel, num } from './equipmentOrder';

interface Pay { id: string; amount: number | string; paid_on: string; method: string | null; op: string; note: string | null; cancels: string | null }

interface PaymentOptions {
  orderId: string;
  repriceUnresolved: boolean;
  o: Order;
  busy: string | null;
  ask: ReturnType<typeof useConfirm>['ask'];
  run: (key: string, f: () => PromiseLike<{ error: { message: string } | null }>, ok?: string) => Promise<boolean>;
}

export function useEquipmentPayments({ orderId, o, busy, repriceUnresolved, ask, run }: PaymentOptions) {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [payDate, setPayDate] = useState(today());
  const [payDateErr, setPayDateErr] = useState<string | null>(null);
  // Журнал оплат заказа (#471, 0188): отмена оплаты и возврат. Ключ идемпотентности живет, пока операция не прошла: повторное нажатие после обрыва связи не задвоит запись.
  const [pays, setPays] = useState<Pay[]>([]);
  const [reason, setReason] = useState('');
  const [refundAmt, setRefundAmt] = useState('');
  const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);
  const payKey = useRef(newKey());
  const refundKey = useRef(newKey());
  const loadPays = async () => {
    const r = await supabase.from('service_payments').select('id, amount, paid_on, method, op, note, cancels').eq('kind', 'equipment').eq('ref_id', orderId).order('paid_on', { ascending: true });
    if (!r.error) setPays((r.data ?? []) as unknown as Pay[]);
  };
  useEffect(() => { void loadPays(); }, [orderId]); // eslint-disable-line react-hooks/exhaustive-deps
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

  const payments = (
    <>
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
    </>
  );
  return { payments, loadPays };
}
