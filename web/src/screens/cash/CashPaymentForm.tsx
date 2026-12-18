import { today } from '../../lib/coach';
import { gel } from '../MonthPayments';
import { tr } from '../../i18n';
import { useCashPayment, type PaymentProps } from './useCashPayment';

const METHODS = ['Наличные', 'Перевод'];

export function CashPaymentForm(props: PaymentProps) {
  const { due, open, sharedMethod, left } = props;
  const {
    amount, setAmount, method, setMethod, date, setDate, fixedAmount, busy, err, setErr,
    discOpen, setDiscOpen, discAmount, setDiscAmount, canDiscount, recovering,
    intake, dialog, closureDialog, submit, submitDiscount, submitClosure,
  } = useCashPayment(props);
  const dateField = <label className="field">{tr('Дата')}<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></label>;
  const methodField = sharedMethod !== undefined ? null : <label className="field">{tr('Способ')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option>{METHODS.map(m => <option key={m} value={m}>{tr(m)}</option>)}</select></label>;
  return (
    <>
      {open && (
        <div style={{ marginTop: 8 }}>
          {!fixedAmount && <label className="field">{tr('Сумма, ₾ (меньше остатка — частичный платеж, останется долг)')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>}
          {methodField ? <div className="two pay-fields">{dateField}{methodField}</div> : dateField}
          {intake.field}
          {err && <p className="error">{err}</p>}
          <button type="button" className="ks-btn" disabled={busy} onClick={submit}>{fixedAmount ? tr('Отметить оплаченным ({x})', { x: gel(left) }) : tr('Записать платеж')}</button>
          {canDiscount && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} onClick={submitDiscount}>{!recovering ? tr('Оплатить со скидкой') : tr('Завершить скидку')}</button>}
          {due.closeFree && (
            <>
              <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} aria-expanded={discOpen} onClick={() => { setDiscOpen(v => !v); setErr(null); }}>{tr('Скидка или закрыть без оплаты')}</button>
              {discOpen && (
                <div style={{ marginTop: 8 }}>
                  <label className="field">{tr('Сумма к оплате после скидки, ₾ (0 — закрыть без оплаты)')}<input inputMode="decimal" value={discAmount} onChange={e => setDiscAmount(e.target.value.replace(/[^\d.,]/g, '').slice(0, 7))} /></label>
                  <button type="button" className="ks-btn" disabled={busy} onClick={submitClosure}>{tr('Применить')}</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {dialog}
      {closureDialog}
    </>
  );
}
