import { r2, type Due } from '../../lib/cashDues';
import { formatGroupedClubAmount as gel } from '../../lib/currency';
import { tr } from '../../i18n';
import type { useCashPayment } from './useCashPayment';
import { PaymentFields } from './paymentFields';
import { PaymentIncomeBranch } from '../../ui/PaymentIncomeBranch';

export function CashPaymentForm({ playerId, due, discounts, sharedMethod, payment }: { playerId: string; due: Due; discounts: boolean; sharedMethod?: string; payment: ReturnType<typeof useCashPayment> }) {
  const { left, amount, setAmount, date, setDate, method, setMethod, busy, err, setErr, discOpen, setDiscOpen, discAmount, setDiscAmount, fixedAmount, num, recoverableDiscount, run, save, payWithDiscount, applyDiscount, intake } = payment;
  return (
        <div style={{ marginTop: 8 }}>
          {!fixedAmount && <label className="field">{tr('Сумма, ₾ (меньше остатка — частичный платеж, останется долг)')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>}
          <PaymentFields due={due} date={date} setDate={setDate} method={method} setMethod={setMethod} sharedMethod={sharedMethod} />
          {intake.field}
          {due.incomeTarget && <PaymentIncomeBranch playerId={playerId} kind={due.kind} target={due.incomeTarget} paidOn={date} />}
          {err && <p className="error">{err}</p>}
          <button type="button" className="ks-btn" disabled={busy} onClick={() => void run(save)}>{fixedAmount ? tr('Отметить оплаченным ({x})', { x: gel(left) }) : tr('Записать платеж')}</button>
          {discounts && !fixedAmount && due.discount && Number.isFinite(num) && r2(num) > 0 && (r2(num) < left || recoverableDiscount) && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} onClick={() => void run(payWithDiscount)}>{r2(num) < left ? tr('Оплатить со скидкой') : tr('Завершить скидку')}</button>}
          {discounts && due.closeFree && (
            <>
              <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} aria-expanded={discOpen} onClick={() => { setDiscOpen(v => !v); setErr(null); }}>{tr('Скидка или закрыть без оплаты')}</button>
              {discOpen && (
                <div style={{ marginTop: 8 }}>
                  <label className="field">{tr('Сумма к оплате после скидки, ₾ (0 — закрыть без оплаты)')}<input inputMode="decimal" value={discAmount} onChange={e => setDiscAmount(e.target.value.replace(/[^\d.,]/g, '').slice(0, 7))} /></label>
                  <button type="button" className="ks-btn" disabled={busy} onClick={() => void run(applyDiscount)}>{tr('Применить')}</button>
                </div>
              )}
            </>
          )}
        </div>
  );
}
