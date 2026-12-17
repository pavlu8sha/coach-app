import { useCallback, useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { clubEventErr, gel, moneyOk, parseMoney } from '../lib/clubEvents';
import { tbilisiToday } from '../lib/campAttention';
import { fmtDate } from '../lib/coach';
import { checkEventRefund, eventRefundTicket, settleEventRefund } from '../lib/eventRefundAttempt';
import { retryUnavailable, settledStorageWarning } from '../lib/paymentRetry';
import { supabase } from '../lib/supabase';
import { useConfirm } from '../ui/ConfirmSheet';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';

export type EventOperation = { id: string; amount: number | string; paid_on: string; method: string | null; op: 'payment' | 'refund'; cancels: string | null };
type Props = { event: string; player: string; name: string; eventName: string; source: EventOperation; limit: number; cashReady: boolean | null; onDone: (text: string) => void };
type Status = 'checking' | 'ready' | 'found' | 'retry' | 'unverified';

export default function EventRefund({ event, player, name, eventName, source, limit, cashReady, onDone }: Props) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(tbilisiToday);
  const [reason, setReason] = useState('');
  const [attested, setAttested] = useState(false);
  const [cashLimit, setCashLimit] = useState<number | null>(null);
  const [cashChecking, setCashChecking] = useState(false);
  const cashVersion = useRef(0);
  const [status, setStatus] = useState<Status>('checking');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const {ask, dialog} = useConfirm();
  const method = source.method;
  const cash = method === 'Наличные';
  const retry = status === 'retry';

  useEffect(() => {
    let live = true;
    setStatus('checking');
    checkEventRefund([event, player, source.id]).then(result => { if (live) setStatus(result); },
      () => { if (live) setStatus('unverified'); });
    return () => { live = false; };
  }, [event, player, source.id]);
  const refreshCash = useCallback(async (): Promise<number | null> => {
    const version = ++cashVersion.current;
    setCashChecking(true);
    let available: number | null = null;
    try {
      const r = await supabase.rpc('club_event_refund_cash_limit', {p_payment:source.id});
      if (!r.error && ((typeof r.data === 'number' && Number.isFinite(r.data)) ||
          (typeof r.data === 'string' && /^\d+(?:\.\d+)?$/.test(r.data))) && Number(r.data) >= 0) {
        available = Math.min(limit, Number(r.data));
      }
    } catch { /* A failed read must never enable a cash payout. */ }
    if (version !== cashVersion.current) return null;
    setCashLimit(available); setCashChecking(false);
    return available;
  }, [source.id, limit]);
  useEffect(() => {
    setCashLimit(null);
    if (cash && cashReady) void refreshCash();
    return () => { cashVersion.current++; };
  }, [cash, cashReady, refreshCash]);

  const maximum = cash ? (cashLimit ?? 0) : limit;
  const enabled = cashReady !== null && (method === 'Перевод' || (cash && cashReady && maximum > 0 && !cashChecking))
    && (status === 'ready' || status === 'found' || retry);
  const actual = parseMoney(amount);
  const valid = enabled && actual > 0 && moneyOk(actual) && actual <= maximum && date >= source.paid_on && date <= tbilisiToday()
    && reason.trim().length >= 3 && reason.trim().length <= 200 && (!cash || attested);
  const unknown = () => {
    setStatus('unverified');
    setError(tr('Не удалось подтвердить результат. Проверьте журнал перед повтором.'));
  };
  const save = async () => {
    if (!valid || lock.current || !method) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (!(await ask({title: retry ? tr('Проверить прежнюю запись возврата?') : tr('Записать фактический возврат?'),
        lines:[[tr('Игрок'),name],[tr('Мероприятие'),eventName],[tr('Исходный платеж'),fmtDate(source.paid_on) + ' · ' + gel(source.amount)],
          [tr('Сумма возврата'),gel(actual)],[tr('Способ'),tr(method)],[tr('Дата возврата'),fmtDate(date)],[tr('Причина'),reason.trim()]],
        note: retry ? tr('Повтор использует прежний ключ. Не выдавайте деньги еще раз.') :
          tr('Подтвердите только если деньги уже переданы родителю. Приложение не переводит деньги.'),
        confirmLabel: retry ? tr('Повторить прежнюю запись') : tr('Записать возврат')}))) return;
      if (cash) {
        const available = await refreshCash();
        if (available === null || actual > available) {
          setError(tr('Доступный остаток изменился или не подтвержден. Деньги повторно не выдавайте; проверьте сумму.')); return;
        }
      }
      let ticket;
      try { ticket = await eventRefundTicket([event,player,source.id],[actual,method,date,reason.trim(),cash],retry); }
      catch { setError(retryUnavailable); setStatus('unverified'); return; }
      if (!ticket) { setError(tr('Попытка изменилась или введены другие данные. Обновите журнал перед продолжением.')); return; }
      const res = await supabase.rpc('club_event_record_refund', {p_event:event, p_player:player, p_payment:source.id, p_amount:actual,
        p_method:method, p_date:date, p_reason:reason.trim(), p_request:ticket.key, p_cash_issued_by_me:cash && attested});
      if (res.error) {
        // A known validation/permission rejection rolls back the transaction. A transport,
        // unknown or key-conflict response is *not* proof that no journal entry exists.
        if (['22023','42501','55000','P0002','25001'].includes(res.error.code ?? '') && !res.error.message.includes('request id reused')) {
          if (!(await settleEventRefund(ticket))) return unknown();
          setStatus('ready'); setError(tr(clubEventErr(res.error.message)));
          if (cash) await refreshCash();
          return;
        }
        return unknown();
      }
      if (typeof res.data !== 'string' || !res.data) return unknown();
      const settled = await settleEventRefund(ticket);
      onDone(!settled ? settledStorageWarning : cash ? tr('Возврат и источник наличных записаны. Повторно выдавать деньги не нужно.') : tr('Возврат записан.'));
    } catch { unknown(); }
    finally { lock.current = false; setBusy(false); }
  };
  if (limit <= 0) return <p className="muted">{tr('Возвращено полностью')}</p>;
  if (!navigator.locks) return <p className="muted">{tr('Для безопасной записи возврата откройте KicksApp в обновленном браузере или Telegram.')}</p>;
  const toggle = async () => {
    if (open) { setOpen(false); return; }
    const available = cash ? await refreshCash() : limit;
    if (available === null || available <= 0) return;
    setAmount(String(available)); setError(''); setAttested(false); setOpen(true);
  };
  return <>
    {status === 'found' && <p role="status">{tr('Предыдущий возврат найден в журнале. Новый возврат будет отдельной операцией.')}</p>}
    {retry && <p className="muted">{tr('Прежняя попытка пока не найдена. Для повтора введите те же данные. Новый возврат пока недоступен.')}</p>}
    {status === 'unverified' && !error && <p role="alert">{tr('Не удалось проверить незавершенную попытку. Обновите журнал.')}</p>}
    {cash && cashReady === false && <p className="muted">{tr('Возвраты по наличным пока недоступны: требуется обновление кассы.')}</p>}
    {cash && cashReady === true && <>
      {cashLimit === null && !cashChecking && <p className="muted">{tr('Не удалось проверить доступный остаток наличных.')}</p>}
      {cashLimit === 0 && <p className="muted">{tr('Этот наличный возврат недоступен с вашего аккаунта или доступного остатка нет.')}</p>}
      {cashLimit !== null && cashLimit > 0 && <p>{tr('Сейчас можно вернуть наличными: {x}',{x:gel(cashLimit)})}</p>}
      <p className="muted">{tr('Перед выдачей наличных сверьте доступный остаток. Записывайте только фактически выданную сумму.')}</p>
      <button type="button" className="ks-btn secondary" disabled={busy || cashChecking} onClick={() => void refreshCash()}>{tr('Обновить доступный остаток')}</button>
    </>}
    <button type="button" className="ks-btn secondary" disabled={busy || !enabled} aria-expanded={open}
      onClick={() => void toggle()}>
      {retry ? tr('Повторить незавершенный возврат') : tr('Оформить возврат')}</button>
    {dialog}
    {open && <section className="ks-card">
      <h3>{tr('Возврат по платежу')}</h3>
      <p>{tr('Доступно к возврату: {x}',{x:gel(maximum)})}</p>
      <label className="field">{tr('Сумма возврата')}<input disabled={busy} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)}/></label>
      {actual > maximum && <p className="error">{tr('Сумма больше доступного остатка. Обновите карточку.')}</p>}
      <p>{tr('Способ возврата')}: {method ? tr(method) : tr('не указан')}</p>
      <p className="muted">{tr('Возврат записывается тем же способом, что и исходный платеж.')}</p>
      <label className="field">{tr('Дата возврата')}<input disabled={busy} type="date" value={date} min={source.paid_on} max={tbilisiToday()} onChange={e => setDate(e.target.value)}/></label>
      <ExpandableTextarea label={tr('Причина возврата')} value={reason} readOnly={busy} maxLength={200} rows={2} onChange={setReason}/>
      {cash && <label><input type="checkbox" checked={attested} disabled={busy} onChange={e => setAttested(e.target.checked)}/>
        {tr('Я лично выдал эти деньги из наличных на моем учете. Подтверждаю возврат и его источник.')}</label>}
      <p className="muted">{tr('Запись фиксирует выдачу денег, но не выполняет перевод.')}</p>
      {error && <p role="alert" className="error">{error}</p>}
      <button type="button" className="ks-btn" disabled={!valid || busy} onClick={() => void save()}>{tr('Проверить возврат')}</button>
    </section>}
  </>;
}
