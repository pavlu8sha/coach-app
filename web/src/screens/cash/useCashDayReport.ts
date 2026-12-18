import { reversePayment, changePaymentMethod } from '../../lib/cashOperations';
import { useEffect, useRef, useState } from 'react';
import { fmtDate, today, errMsg } from '../../lib/coach';
import { useConfirm } from '../../ui/ConfirmSheet';
import { loadCashDay } from '../../lib/loadCashDay';
import type { CashDay } from '../../lib/cashDay';
import { type Pl } from '../../lib/cashDues';
import { gel } from '../MonthPayments';
import { useNavState } from '../../nav';
import { tr } from '../../i18n';
import { errText } from './cashError';

export function useCashDayReport(player: Pl | null) {
  const [day, setDay] = useNavState('cd.day', today());
  const [report, setReport] = useState<CashDay | null>(null);
  const todayRows = report?.rows;
  const todayFailed = report?.failed ?? [];
  const totals = report?.totals;
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const dayLoading = useRef(false); // загрузка дня идет: «Повторить» не запускает вторую (#691)
  const { ask, dialog } = useConfirm();
  useEffect(() => {
    let alive = true;
    dayLoading.current = true;
    setReport(null);
    void loadCashDay(day).then(result => {
      if (!alive) return;
      dayLoading.current = false;
      setReport(result);
    }, () => {
      if (!alive) return;
      dayLoading.current = false;
      setReport({ rows: [], totals: null, failed: [tr('данные дня')] });
    });
    return () => { alive = false; };
  }, [reload, player, day]);

  // Отмена оплаты абонемента — записью с минусом (журнал платежей только добавляется)
  // запись с минусом берет способ отменяемого платежа, чтобы итоги «Наличные» и «Перевод» за день сходились
  const cancelPay = async (x: { id: string; amount: number; player_id?: string; pay_month?: string | null; method?: string | null; players?: { full_name: string } | null }) => {
    if (!x.player_id || cancelling) return;
    const ok = await ask({
      title: tr('Отменить оплату?'),
      lines: [[tr('Игрок'), x.players?.full_name], [tr('Сумма'), gel(Number(x.amount))], [tr('Способ'), tr(x.method ?? 'Исправление')], [tr('Дата'), fmtDate(day)]],
      note: tr('Будет записана запись с минусом на ту же сумму. Саму оплату удалить нельзя.'),
      confirmLabel: tr('Отменить оплату'),
      danger: true,
    });
    if (!ok) return;
    setCancelling(x.id);
    setCancelErr(null);
    try {
      const { error } = await reversePayment({ ...x, player_id: x.player_id }, day);
      if (error) {
        // запись не сохранилась: не показываем отмену, которой нет в базе. Если платеж уже отменен (повтор или параллельный клик), обновляем список
        const already = (error as { code?: string }).code === '23505' || /cancels/.test(error.message);
        setCancelErr(already ? tr('Этот платеж уже отменен.') : tr('Отмена не записана: {x}', { x: errText(error.message) }));
      }
    } catch (e) {
      // сбой связи: запись могла дойти до сервера, а ответ потеряться, поэтому список перечитываем для сверки
      setCancelErr(tr('Отмена не записана: {x} Проверьте список: отмена могла примениться.', { x: errText(errMsg(e)) }));
    } finally {
      setCancelling(null);
      setReload(n => n + 1);
    }
  };
  // Исправление способа оплаты абонемента через payment_set_method (0216): у authenticated нет права UPDATE на payments (0004), запись идет функцией и попадает в audit_log
  const methodError = (m: string) =>
    /payment changed|payment cancelled|not a payment|payment not found/.test(m) ? tr('оплата уже изменена или отменена. Список обновлен.')
      : /forbidden/.test(m) ? tr('нет прав на это действие.')
      : /audit not installed|PGRST202|Could not find the function|does not exist/.test(m) ? tr('правка способа еще не установлена в базе (нужны миграции 0179 и 0216).')
      : errText(m);
  const changeMethod = async (x: { id: string; amount: number; method?: string | null; players?: { full_name: string } | null }) => {
    if (cancelling) return;
    if (x.method !== 'Наличные' && x.method !== 'Перевод') return; // неизвестный способ не подменяем
    const from = x.method;
    const to = from === 'Перевод' ? 'Наличные' : 'Перевод';
    const ok = await ask({
      title: tr('Изменить способ оплаты?'),
      lines: [[tr('Игрок'), x.players?.full_name], [tr('Сумма'), gel(Number(x.amount))], [tr('Был способ'), from], [tr('Станет'), to]],
      note: tr('Сумма и дата не меняются. Правка запишется в журнал.'),
      confirmLabel: tr('Изменить способ'),
    });
    if (!ok) return;
    setCancelling(x.id);
    setCancelErr(null);
    try {
      const { error } = await changePaymentMethod(x.id, from, to);
      if (error) setCancelErr(tr('Способ не изменен: {x}', { x: methodError(error.message) }));
    } catch (e) {
      // сбой связи: запрос мог дойти до сервера, а ответ потеряться, поэтому список перечитываем для сверки
      setCancelErr(tr('Способ не изменен: {x} Проверьте список: правка могла примениться.', { x: errText(errMsg(e)) }));
    } finally {
      setCancelling(null);
      setReload(n => n + 1);
    }
  };

  const retry = () => {
    if (dayLoading.current) return;
    dayLoading.current = true;
    setReload(n => n + 1);
  };
  return { day, setDay, todayRows, todayFailed, totals, retry, cancelErr, cancelPay, changeMethod, dialog };
}
