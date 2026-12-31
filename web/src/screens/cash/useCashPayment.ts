import { maxAmount } from '../../lib/currency';
import { useEffect, useRef, useState } from 'react';
import { fmtDate, today, errMsg } from '../../lib/coach';
import { CashActorChanged, cashActorChangedText, useCashAuthorization } from '../../lib/cashMutationScope';
import { finishDiscount } from '../../lib/cashOperations';
import { settledStorageWarning } from '../../lib/paymentRetry';
import { usePaymentIntakeBranch } from '../../ui/PaymentIntakeBranch';
import { paymentError } from '../../lib/paymentAdd';
import { newFeeKey } from '../../lib/feePay';
import { clubEventErr } from '../../lib/clubEvents';
import { useConfirm } from '../../ui/ConfirmSheet';
import { useClosure } from '../../ui/ClosureSheet';
import { campPaymentError } from '../../lib/campPay';
import { r2, type Due } from '../../lib/cashDues';
import { formatGroupedClubAmount as gel } from '../../lib/currency';
import { tr } from '../../i18n';
import { remoteCashError } from '../../lib/remoteCash';
import { errText } from './cashError';

export type DueCardProps = { due: Due; discounts: boolean; open: boolean; onOpen: () => void; onPaid: (duplicate?: boolean) => void; onClosed?: (text: string) => void; onStale?: (text: string) => void; sharedMethod?: string; who: string; playerId: string; retryKeys: Map<string, { sig: string; key: string }>; locked?: boolean; revision?: string };

export function useCashPayment({ due, open, onPaid, onClosed, onStale, sharedMethod, who, playerId, retryKeys, locked = false, revision = '' }: DueCardProps) {
  const { current: cashCurrent, start: cashStart, capture: cashCapture } = useCashAuthorization(JSON.stringify([playerId, due.key, due.due, due.paid, open, locked, revision]));
  const left = r2(due.due - due.paid);
  const intake = usePaymentIntakeBranch(open && due.kind === 'sub' ? playerId : null);
  const [amount, setAmount] = useState(String(left));
  const [ownMethod, setMethod] = useState('');
  const method = sharedMethod !== undefined ? sharedMethod : ownMethod;
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const run = async (submit: (actionCurrent: () => boolean) => Promise<void>) => {
    if (pending.current || locked) return;
    const actionCurrent = cashCapture();
    if (!actionCurrent()) return setErr(cashActorChangedText());
    pending.current = true;
    try { await submit(actionCurrent); }
    catch (e) { if (actionCurrent()) setErr(e instanceof CashActorChanged ? cashActorChangedText() : errText(errMsg(e))); }
    // Same mounted card may become current again after collapse/reopen; release
    // busy only after the old request is over, without applying its result.
    finally { pending.current = false; if (cashCurrent()) setBusy(false); }
  };
  const [err, setErr] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  const { askClosure, closureDialog } = useClosure();
  const [discOpen, setDiscOpen] = useState(false);
  const [discAmount, setDiscAmount] = useState('0');
  const fixedAmount = due.kind === 'ind' || due.kind === 'extra' || due.kind === 'visit' || due.kind === 'own_visit' || due.kind === 'remote'; // Эти RPC закрывают запись целиком, не принимают частичный платеж.
  const num = Number(amount.replace(',', '.'));
  const [recoverableDiscount, setRecoverableDiscount] = useState(false);
  useEffect(() => {
    setRecoverableDiscount(false);
    if (locked || !open || !due.hasDiscountPayment || !method || !date || date > today() || !Number.isFinite(num) || r2(num) < left || r2(num) > r2(due.paid)) return;
    let active = true;
    const actionCurrent = cashCapture();
    void cashStart().then(auth => due.hasDiscountPayment!(auth, { player_id: playerId, amount: num, paid_on: date, for_month: due.month, method }))
      .then(found => { if (active && actionCurrent()) setRecoverableDiscount(found); }, () => undefined);
    return () => { active = false; };
  }, [locked, open, due.hasDiscountPayment, method, date, num, left, due.paid, due.month, playerId, cashStart, cashCapture]);
  // Ключ запроса (#471, 0188): одно действие кассира = один ключ. Повтор после обрыва связи с теми же данными не создает вторую оплату;
  // другие данные получают новый ключ. После успешной записи ключ сбрасывается.
  const reqFor = (sig: string) => {
    const previous = retryKeys.get(due.key);
    if (previous?.sig === sig) return previous.key;
    const key = newFeeKey();
    retryKeys.set(due.key, { sig, key });
    return key;
  };
  // Скидка на доп. посещение: новая сумма к оплате, 0 закрывает посещение без оплаты; причина обязательна, автор и прежняя сумма пишутся в журнал (0221)
  const applyDiscount = async (actionCurrent: () => boolean) => {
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
    if (!a || !actionCurrent()) return;
    setBusy(true);
    setErr(null);
    const auth = await cashStart();
    const r = await due.closeFree(auth, d, a.reason);
    if (!actionCurrent()) return;
    if (r.error) return setErr(errText(r.error.message));
    onClosed?.(free ? tr('Посещение закрыто без оплаты.') : tr('Скидка применена.'));
  };
  const save = async (actionCurrent: () => boolean) => {
    if (!method) return setErr(sharedMethod !== undefined ? tr('Выберите способ оплаты вверху экрана: «Наличные» или «Перевод».') : tr('Выберите способ оплаты.'));
    const sum = fixedAmount ? left : num;
    if (!Number.isFinite(sum) || r2(sum) <= 0 || sum > maxAmount()) return setErr(tr('Введите сумму больше нуля.'));
    if (date > today()) return setErr(tr('Дата платежа не может быть в будущем.'));
    const selected = due.kind === 'sub' ? await intake.resolve() : null;
    if (!actionCurrent()) return;
    if (due.kind === 'sub' && !selected) return setErr(intake.problem);
    const ok = await ask({
      title: fixedAmount && due.kind !== 'remote' ? tr('Отметить занятие оплаченным?') : tr('Записать платеж?'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [tr('Сумма'), gel(sum)], [tr('Способ'), tr(method)], [tr('Дата'), fmtDate(date)], ...(selected ? [selected.detail] : [])],
      note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'),
      confirmLabel: tr('Записать'),
    });
    if (!ok || !actionCurrent()) return;
    setBusy(true);
    setErr(null);
    const auth = await cashStart();
    const r = await due.pay(auth, sum, method, date, reqFor(`${sum}|${method}|${date}`), undefined, selected?.branch);
    if (!actionCurrent()) return;
    if (r.error && due.kind === 'remote') {
      const { text, stale } = remoteCashError(r.error);
      return stale && onStale ? onStale(text) : setErr(text);
    }
    if (r.error) return setErr(due.kind === 'sub' ? paymentError(r.error) : due.kind === 'camp' ? campPaymentError(r.error.message, errText) : due.kind === 'club_event' ? tr(clubEventErr(r.error.message)) : errText(r.error.message));
    retryKeys.delete(due.key);
    if (r.warning && onClosed) return onClosed(r.warning);
    if (r.note && !r.duplicate && onClosed) return onClosed(r.note);
    onPaid(r.duplicate);
  };
  // «Оплатить со скидкой»: то же, что внести меньшую сумму и затем применить скидку месяца, одним действием
  const payWithDiscount = async (actionCurrent: () => boolean) => {
    if (!method) return setErr(sharedMethod !== undefined ? tr('Выберите способ оплаты вверху экрана: «Наличные» или «Перевод».') : tr('Выберите способ оплаты.'));
    const recovering = r2(num) >= left;
    if (!due.discount || !Number.isFinite(num) || r2(num) <= 0 || (recovering && !due.recoverDiscountPayment)) return setErr(tr('Введите сумму больше нуля и меньше остатка.'));
    if (date > today()) return setErr(tr('Дата платежа не может быть в будущем.'));
    const selected = recovering ? null : await intake.resolve();
    if (!actionCurrent()) return;
    if (!recovering && !selected) return setErr(intake.problem);
    const ok = await ask({
      title: recovering ? tr('Завершить скидку без нового платежа?') : tr('Оплатить со скидкой?'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [recovering ? tr('Предыдущий платеж') : tr('Внесем'), gel(num)], [tr('Скидка'), tr('месяц закрывается, остаток не считается долгом')], [tr('Способ'), tr(method)], [tr('Дата'), fmtDate(date)], ...(selected ? [selected.detail] : [])],
      note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'),
      confirmLabel: recovering ? tr('Завершить скидку') : tr('Оплатить'),
    });
    if (!ok || !actionCurrent()) return;
    setBusy(true);
    setErr(null);
    const auth = await cashStart();
    const p = recovering ? await due.recoverDiscountPayment!(auth, num, method, date)
      : await due.pay(auth, num, method, date, undefined, true, selected?.branch);
    if (!actionCurrent()) return; // A confirmed payment remains in A's recovery ticket.
    if (p.error) return setErr(due.kind === 'sub' ? paymentError(p.error) : errText(p.error.message));
    const d = await finishDiscount(auth, due.discount!);
    if (!actionCurrent()) return;
    // платеж уже записан: повторно его не отправляем, только сообщаем об ошибке скидки
    if (d.status === 'unknown') return setErr(tr('Платеж записан. Ответ по скидке не получен. Проверьте скидку в «Оплатах за месяц», платеж не повторяйте.'));
    if (d.status === 'failed') return setErr(tr('{x}, но скидку не применили ({x2}). Примените скидку в «Оплатах за месяц», платеж повторять не нужно.', { x: p.duplicate ? tr('Платеж уже был записан ранее, второй не создан') : tr('Платеж записан'), x2: errMsg(d.error) }));
    retryKeys.delete(due.key);
    if (p.settle?.() === false && onClosed) return onClosed(settledStorageWarning);
    onPaid(p.duplicate);
  };
  return { left, amount, setAmount, method, setMethod, date, setDate, busy, err, setErr, discOpen, setDiscOpen, discAmount, setDiscAmount, fixedAmount, num, recoverableDiscount, run, save, payWithDiscount, applyDiscount, intake, dialog, closureDialog };
}
