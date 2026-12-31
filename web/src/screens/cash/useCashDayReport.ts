import { useEffect, useRef, useState } from 'react';
import { fmtDate, errMsg } from '../../lib/coach';
import { isPaymentMethod, CASH, TRANSFER } from '../../lib/paymentMethods';
import { CashActorChanged, cashActorChangedText, useCashAuthorization } from '../../lib/cashMutationScope';
import { reversePayment, changePaymentMethod } from '../../lib/cashOperations';
import { loadCashDay } from '../../lib/loadCashDay';
import type { CashDay } from '../../lib/cashDay';
import type { Pl } from '../../lib/cashDues';
import { useConfirm } from '../../ui/ConfirmSheet';
import { formatGroupedClubAmount as gel } from '../../lib/currency';
import { tr } from '../../i18n';
import { errText, methodError } from './cashError';

export function useCashDayReport(day: string, player: Pl | null) {
  const { current: cashCurrent, start: cashStart, capture: cashCapture } = useCashAuthorization(day);
  const [reload, setReload] = useState(0);
  const [dayReport, setDayReport] = useState<{ day: string; reload: number; player: Pl | null; owner: typeof cashCapture; report: CashDay } | null>(null);
  // A report belongs to this actor, date, and read revision, even before passive cleanup.
  const reportCurrent = dayReport?.day === day && dayReport.reload === reload && dayReport.player === player && dayReport.owner === cashCapture;
  const cashDay = reportCurrent ? dayReport.report : null;
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const dayLoading = useRef(false); // загрузка дня идет: «Повторить» не запускает вторую (#691)
  const { ask, dialog } = useConfirm();

  // Daily report combines the same three read-only sources as before.
  useEffect(() => {
    setDayReport(null);
    let alive = true;
    const actorCurrent = cashCapture();
    const current = () => alive && actorCurrent();
    if (!current()) { dayLoading.current = false; return; }
    dayLoading.current = true;
    void loadCashDay(day, current).then(result => {
      if (!current()) return;
      dayLoading.current = false;
      setDayReport({ day, reload, player, owner: cashCapture, report: result });
    }).catch(e => {
      if (!current()) return;
      dayLoading.current = false;
      console.error('касса за день', errMsg(e));
      setDayReport({ day, reload, player, owner: cashCapture, report: { rows: [], failed: [tr('данные дня')], totals: null } });
    });
    return () => { alive = false; };
  }, [reload, player, day, cashCapture]);

  // Отмена оплаты абонемента — записью с минусом (журнал платежей только добавляется)
  // запись с минусом берет способ отменяемого платежа, чтобы итоги «Наличные» и «Перевод» за день сходились
  const cancelPay = async (x: { id: string; amount: number; player_id?: string; pay_month?: string | null; method?: string | null; players?: { full_name: string } | null }) => {
    if (!x.player_id || cancelling || !reportCurrent) return;
    const actionCurrent = cashCapture();
    if (!actionCurrent()) return setCancelErr(cashActorChangedText());
    const ok = await ask({
      title: tr('Отменить оплату?'),
      lines: [[tr('Игрок'), x.players?.full_name], [tr('Сумма'), gel(Number(x.amount))], [tr('Способ'), tr(x.method ?? 'Исправление')], [tr('Дата'), fmtDate(day)]],
      note: tr('Будет записана запись с минусом на ту же сумму. Саму оплату удалить нельзя.'),
      confirmLabel: tr('Отменить оплату'),
      danger: true,
    });
    if (!ok || !actionCurrent()) return;
    setCancelling(x.id);
    setCancelErr(null);
    try {
      const auth = await cashStart();
      const { error } = await reversePayment(auth, { ...x, player_id: x.player_id }, day);
      if (!actionCurrent()) return;
      if (error) {
        // запись не сохранилась: не показываем отмену, которой нет в базе. Если платеж уже отменен (повтор или параллельный клик), обновляем список
        const already = (error as { code?: string }).code === '23505' || /cancels/.test(error.message);
        setCancelErr(already ? tr('Этот платеж уже отменен.')
          : /payment changed/.test(error.message) ? tr('Отмена не записана: {x}', { x: tr('оплата уже изменена или отменена. Список обновлен.') })
          : tr('Отмена не записана: {x}', { x: errText(error.message) }));
      }
    } catch (e) {
      if (!actionCurrent()) return;
      if (e instanceof CashActorChanged) { setCancelErr(cashActorChangedText()); return; }
      // сбой связи: запись могла дойти до сервера, а ответ потеряться, поэтому список перечитываем для сверки
      setCancelErr(tr('Отмена не записана: {x} Проверьте список: отмена могла примениться.', { x: errText(errMsg(e)) }));
    } finally {
      if (cashCurrent()) { setCancelling(null); setReload(n => n + 1); }
    }
  };
  // Исправление способа оплаты: абонемент через payment_set_method (0216), остальные виды через payment_method_change (0442).
  // Прямой правки журналов у приложения нет, запись идет функцией и попадает в audit_log
  const changeMethod = async (x: CashDay['rows'][number]) => {
    if (cancelling || !reportCurrent) return;
    const actionCurrent = cashCapture();
    if (!actionCurrent()) return setCancelErr(cashActorChangedText());
    if (!isPaymentMethod(x.method) || !x.source) return; // неизвестный способ и вид не подменяем
    const from = x.method;
    const source = x.source;
    const to = from === TRANSFER ? CASH : TRANSFER;
    const ok = await ask({
      title: tr('Изменить способ оплаты?'),
      lines: [[tr('Игрок'), x.players?.full_name], ...(source === 'payments' ? [] : [[tr('За что'), x.detail ? `${tr(x.what)}: ${x.detail}` : tr(x.what)] as [string, string]]), [tr('Сумма'), gel(Number(x.amount))], [tr('Был способ'), tr(from)], [tr('Станет'), tr(to)]],
      note: tr('Сумма и дата не меняются. Правка запишется в журнал.'),
      confirmLabel: tr('Изменить способ'),
    });
    if (!ok || !actionCurrent()) return;
    setCancelling(x.id);
    setCancelErr(null);
    try {
      const auth = await cashStart();
      const { error } = await changePaymentMethod(auth, x.id, from, to, source);
      if (!actionCurrent()) return;
      if (error) setCancelErr(tr('Способ не изменен: {x}', { x: methodError(error.message) }));
    } catch (e) {
      if (!actionCurrent()) return;
      if (e instanceof CashActorChanged) { setCancelErr(cashActorChangedText()); return; }
      // сбой связи: запрос мог дойти до сервера, а ответ потеряться, поэтому список перечитываем для сверки
      setCancelErr(tr('Способ не изменен: {x} Проверьте список: правка могла примениться.', { x: errText(errMsg(e)) }));
    } finally {
      if (cashCurrent()) { setCancelling(null); setReload(n => n + 1); }
    }
  };
  const refresh = () => setReload(n => n + 1);
  const retry = () => { if (dayLoading.current) return; dayLoading.current = true; setReload(n => n + 1); };
  return { cashDay, cancelErr, dialog, refresh, retry, cancelPay, changeMethod };
}
