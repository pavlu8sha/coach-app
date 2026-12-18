import { finishDiscount } from '../../lib/cashOperations';
import { useEffect, useRef, useState } from 'react';
import { fmtDate, today, errMsg } from '../../lib/coach';
import { settledStorageWarning } from '../../lib/paymentRetry';
import { usePaymentIntakeBranch } from '../../ui/PaymentIntakeBranch';
import { paymentError } from '../../lib/paymentAdd';
import { newFeeKey } from '../../lib/feePay';
import { clubEventErr } from '../../lib/clubEvents';
import { useConfirm } from '../../ui/ConfirmSheet';
import { useClosure } from '../../ui/ClosureSheet';
import { campPaymentError } from '../../lib/campPay';
import { r2, type Due } from '../../lib/cashDues';
import { gel } from '../MonthPayments';
import { tr } from '../../i18n';
import { errText } from './cashError';
import { paymentFields } from './paymentFields';

export type PaymentProps = {
  due: Due;
  left: number;
  open: boolean;
  onPaid: (duplicate?: boolean) => void;
  onClosed?: (text: string) => void;
  sharedMethod?: string;
  who: string;
  playerId: string;
};

// Остаётся смонтированным при сворачивании, чтобы сохранить ввод и ключ повтора.
export function useCashPayment({ due, left, open, onPaid, onClosed, sharedMethod, who, playerId }: PaymentProps) {
  const intake = usePaymentIntakeBranch(open && due.kind === 'sub' ? playerId : null);
  const [amount, setAmount] = useState(String(left));
  const [ownMethod, setMethod] = useState('');
  const method = sharedMethod !== undefined ? sharedMethod : ownMethod;
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  // Блокируем повтор уже во время выбора филиала и подтверждения.
  const pending = useRef(false);
  const run = async (submit: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    try {
      await submit();
    } catch {
      setErr(tr('Ответ не получен. Перед повтором проверьте записи в кассе.'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const [err, setErr] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  const { askClosure, closureDialog } = useClosure();
  const [discOpen, setDiscOpen] = useState(false);
  const [discAmount, setDiscAmount] = useState('0');
  const [recoverableDiscount, setRecoverableDiscount] = useState(false);
  const { num, fixedAmount, recovering, canDiscount, sum } = paymentFields(due, amount, left, recoverableDiscount);
  useEffect(() => {
    setRecoverableDiscount(false);
    if (!open || !due.hasDiscountPayment || !method || !date || date > today() || !Number.isFinite(num) || r2(num) < left || r2(num) > r2(due.paid)) return;
    let active = true;
    void due.hasDiscountPayment({ player_id: playerId, amount: num, paid_on: date, for_month: due.month, method })
      .then(found => { if (active) setRecoverableDiscount(found); });
    return () => { active = false; };
  }, [open, due.hasDiscountPayment, method, date, num, left, due.paid, due.month, playerId]);
  // Ключ запроса (#471, 0188): одно действие кассира = один ключ. Повтор после обрыва связи с теми же данными не создает вторую оплату;
  // другие данные получают новый ключ. После успешной записи ключ сбрасывается.
  const reqRef = useRef<{ sig: string; key: string } | null>(null);
  const reqFor = (sig: string) => {
    if (!reqRef.current || reqRef.current.sig !== sig) reqRef.current = { sig, key: newFeeKey() };
    return reqRef.current.key;
  };
  // Скидка на доп. посещение: новая сумма к оплате, 0 закрывает посещение без оплаты; причина обязательна, автор и прежняя сумма пишутся в журнал (0221)
  const applyDiscount = async () => {
    if (!due.closeFree) return;
    const d = Number(discAmount.replace(',', '.'));
    if (discAmount.trim() === '' || !Number.isFinite(d) || d < 0 || d >= left) return setErr(tr('Введите сумму к оплате от 0 и меньше текущей.'));
    const free = d === 0;
    const a = await askClosure({
      title: free ? tr('Закрыть без оплаты') : tr('Скидка на посещение'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [tr('Было'), gel(left)], [tr('Станет'), free ? tr('без оплаты') : gel(d)]],
      reasonOnly: true,
      confirmLabel: free ? tr('Закрыть без оплаты') : tr('Применить скидку'),
    });
    if (!a) return;
    setBusy(true);
    setErr(null);
    const r = await due.closeFree(d, a.reason);
    if (r.error) return setErr(errText(r.error.message));
    onClosed?.(free ? tr('Посещение закрыто без оплаты.') : tr('Скидка применена.'));
  };
  const save = async () => {
    if (!method) return setErr(sharedMethod !== undefined ? tr('Выберите способ оплаты вверху экрана: «Наличные» или «Перевод».') : tr('Выберите способ оплаты.'));
    if (!fixedAmount && (!Number.isFinite(num) || num <= 0 || num > 100000)) return setErr(tr('Введите сумму больше нуля.'));
    if (date > today()) return setErr(tr('Дата платежа не может быть в будущем.'));
    const selected = due.kind === 'sub' ? await intake.resolve() : null;
    if (due.kind === 'sub' && !selected) return setErr(intake.problem);
    const ok = await ask({
      title: fixedAmount ? tr('Отметить занятие оплаченным?') : tr('Записать платеж?'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [tr('Сумма'), gel(sum)], [tr('Способ'), method], [tr('Дата'), fmtDate(date)], ...(selected ? [selected.detail] : [])],
      note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'),
      confirmLabel: tr('Записать'),
    });
    if (!ok) return;
    setBusy(true);
    setErr(null);
    const r = await due.pay(sum, method, date, reqFor(`${sum}|${method}|${date}`), undefined, selected?.branch);
    if (r.error) return setErr(due.kind === 'sub' ? paymentError(r.error) : due.kind === 'camp' ? campPaymentError(r.error.message, errText) : due.kind === 'club_event' ? tr(clubEventErr(r.error.message)) : errText(r.error.message));
    reqRef.current = null;
    if (r.warning && onClosed) return onClosed(r.warning);
    onPaid(r.duplicate);
  };
  // «Оплатить со скидкой»: то же, что внести меньшую сумму и затем применить скидку месяца, одним действием
  const payWithDiscount = async () => {
    if (!method) return setErr(sharedMethod !== undefined ? tr('Выберите способ оплаты вверху экрана: «Наличные» или «Перевод».') : tr('Выберите способ оплаты.'));
    if (!due.discount || !Number.isFinite(num) || r2(num) <= 0 || (recovering && !due.recoverDiscountPayment)) return setErr(tr('Введите сумму больше нуля и меньше остатка.'));
    if (date > today()) return setErr(tr('Дата платежа не может быть в будущем.'));
    const selected = recovering ? null : await intake.resolve();
    if (!recovering && !selected) return setErr(intake.problem);
    const ok = await ask({
      title: recovering ? tr('Завершить скидку без нового платежа?') : tr('Оплатить со скидкой?'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [recovering ? tr('Предыдущий платеж') : tr('Внесем'), gel(num)], [tr('Скидка'), tr('месяц закрывается, остаток не считается долгом')], [tr('Способ'), method], [tr('Дата'), fmtDate(date)], ...(selected ? [selected.detail] : [])],
      note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'),
      confirmLabel: recovering ? tr('Завершить скидку') : tr('Оплатить'),
    });
    if (!ok) return;
    setBusy(true);
    setErr(null);
    const p = recovering ? await due.recoverDiscountPayment!(num, method, date)
      : await due.pay(num, method, date, undefined, true, selected?.branch);
    if (p.error) return setErr(due.kind === 'sub' ? paymentError(p.error) : errText(p.error.message));
    const d = await finishDiscount(due.discount, p.settle);
    if (d.status === 'unknown') return setErr(tr('Платеж записан. Ответ по скидке не получен. Проверьте скидку в «Оплатах за месяц», платеж не повторяйте.'));
    if (d.status === 'failed') return setErr(tr('{x}, но скидку не применили ({x2}). Примените скидку в «Оплатах за месяц», платеж повторять не нужно.', { x: p.duplicate ? tr('Платеж уже был записан ранее, второй не создан') : tr('Платеж записан'), x2: errMsg(d.error) }));
    reqRef.current = null;
    if (!d.settled && onClosed) return onClosed(settledStorageWarning);
    onPaid(p.duplicate);
  };

  return {
    amount, setAmount, method, setMethod, date, setDate, fixedAmount, busy, err, setErr,
    discOpen, setDiscOpen, discAmount, setDiscAmount, canDiscount, recovering,
    intake, dialog, closureDialog,
    submit: () => void run(save),
    submitDiscount: () => void run(payWithDiscount),
    submitClosure: () => void run(applyDiscount),
  };
}
