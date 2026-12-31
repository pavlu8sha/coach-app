import { useEffect, useRef, useState } from 'react';
import { tr } from '../../i18n';
import { gel, moneyOk, parseMoney } from '../../lib/clubEvents';
import { tbilisiToday } from '../../lib/campAttention';
import { fmtDate } from '../../lib/coach';
import { checkEventRefund, eventRefundTicket, settleEventRefund, pendingEventRefund, refundFinalization, recordedRefundMatchesJournal } from '../../lib/eventRefundAttempt';
import { retryUnavailable, settledStorageWarning } from '../../lib/paymentRetry';
import { refundSnapshot, type Receipt, type Snapshot } from '../../lib/eventRefundSources';
import { useDirtyGuard } from '../../nav';
import { useConfirm } from '../../ui/ConfirmSheet';
import { ExpandableTextarea } from '../../ui/ExpandableTextarea';

type RPC = (name:string,args:Record<string,unknown>) => Promise<{data:unknown,error:{message:string;code?:string}|null}>;
type Props = { event:string; player:string; name:string; eventName:string; source:Receipt; snapshot:Snapshot; rpc:RPC; current:()=>boolean; onDone:(message:string)=>void };
type Status = 'checking' | 'ready' | 'retry' | 'unverified';

export default function EventRefund({ event, player, name, eventName, source, snapshot, rpc, current, onDone }: Props) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(tbilisiToday);
  const [reason, setReason] = useState('');
  const [attested, setAttested] = useState(false);
  const [status, setStatus] = useState<Status>('checking');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const {ask, dialog} = useConfirm();
  const method = source.method;
  const cash = method === 'Наличные';
  const retry = status === 'retry';
  useDirtyGuard(open && (amount!=='' || !!reason || attested));

  useEffect(() => {
    let live = true;
    setStatus('checking');
    checkEventRefund([event, player, source.payment_id]).then(result => { if (live) setStatus(result); },
      () => { if (live) setStatus('unverified'); });
    return () => { live = false; };
  }, [event, player, source.payment_id]);
  const maximum = source.available;
  const enabled = (status==='ready' || retry) && (cash || method==='Перевод') && (retry || maximum>0 && !source.blocked);
  async function fresh() {
    const response = await rpc('club_event_refund_sources',{p_event:event,p_player:player});
    if (response.error || !current()) return false;
    const snap = refundSnapshot(response.data);
    const row = snap?.payments.find(x=>x.payment_id===source.payment_id);
    return !!row && row.method===method && row.amount===source.amount && row.paid_on===source.paid_on &&
      (retry || snap!.participant_status===snapshot.participant_status && snap!.price===snapshot.price && snap!.counted===snapshot.counted && row.available===maximum && !row.blocked && row.remaining===source.remaining && row.refunded===source.refunded && actual<=row.available);
  }
  const actual = parseMoney(amount);
  const valid = enabled && /^\d+(?:[.,]\d{1,2})?$/.test(amount.trim()) && actual > 0 && moneyOk(actual) && (retry || actual <= maximum) && date >= source.paid_on && date <= tbilisiToday()
    && reason.trim().length >= 3 && reason.trim().length <= 200 && (!cash || attested);
  const unknown = () => {
    setStatus('unverified');
    setError(tr('Не удалось подтвердить результат. Проверьте журнал перед повтором.'));
  };
  const recover = async () => {
    if (lock.current || !current()) return;
    lock.current=true;setBusy(true);setError('');
    try {
      const scope=[event,player,source.payment_id] as const;
      const ticket=await pendingEventRefund(scope);
      if(!ticket || !current()) {unknown();return;}
      if(!(await ask({title:tr('Завершить прежнюю попытку возврата?'),
        lines:[[tr('Игрок'),name],[tr('Мероприятие'),eventName]],
        note:tr('Сервер проверит прежний ключ. Если возврат не записан, ключ будет закрыт навсегда. Это не выдача денег.'),
        confirmLabel:tr('Завершить попытку')})) || !current()) return;
      const r=await rpc('club_event_refund_finalize',{p_event:event,p_player:player,p_request:ticket.key});
      if(!current()) return;
      const result=!r.error && await refundFinalization(r.data,ticket,source.payment_id);
      if(!result){unknown();return;}
      const journal=await rpc('club_event_refund_sources',{p_event:event,p_player:player});
      if(!current()) return;
      const snap=!journal.error && refundSnapshot(journal.data);
      const receipt=snap && snap.payments.find(p=>p.payment_id===source.payment_id);
      if(!receipt){unknown();return;}
      // A recorded result must also be present in the refreshed authoritative journal.
      if(result==='recorded' && !recordedRefundMatchesJournal(r.data,receipt)){unknown();return;}
      // Never discard the local key before an authoritative terminal response and
      // a fresh, valid journal. In case of refresh failure the same finalize is safe.
      if(!(await settleEventRefund(ticket)) || !current()) {unknown();return;}
      setOpen(false);setAmount('');setReason('');setAttested(false);setStatus('checking');
      onDone(result==='recorded'
        ?tr('Возврат уже записан. Не выдавайте деньги повторно.')
        :tr('Прежний ключ закрыт. Журнал обновляется. Если деньги уже выданы, запишите фактическую выдачу новой операцией после проверки остатка.'));
    }catch{unknown();}
    finally{lock.current=false;setBusy(false);}
  };
  const save = async () => {
    if (!valid || lock.current || !method) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (!(await fresh())) { setError(tr('Не удалось подтвердить доступный остаток. Обновите журнал.')); return; }
      if (!(await ask({title: retry ? tr('Проверить прежнюю запись возврата?') : tr('Записать фактический возврат?'),
        lines:[[tr('Игрок'),name],[tr('Мероприятие'),eventName],[tr('Исходный платеж'),fmtDate(source.paid_on) + ' · ' + gel(source.amount)],
          [tr('Сумма возврата'),gel(actual)],[tr('Способ'),tr(method)],[tr('Дата возврата'),fmtDate(date)],[tr('Причина'),reason.trim()]],
        note: retry ? tr('Повтор использует прежний ключ. Не выдавайте деньги еще раз.') :
          tr('Подтвердите только если деньги уже переданы родителю. Приложение не переводит деньги.'),
        confirmLabel: retry ? tr('Повторить прежнюю запись') : tr('Записать возврат')}))) return;
      if (!(await fresh())) { setError(tr('Не удалось подтвердить доступный остаток. Обновите журнал.')); return; }
      let ticket;
      try { ticket = await eventRefundTicket([event,player,source.payment_id],[actual,method,date,reason.trim(),cash],retry); }
      catch { setError(retryUnavailable); setStatus('unverified'); return; }
      if (!ticket) { setError(tr('Попытка изменилась или введены другие данные. Обновите журнал перед продолжением.')); return; }
      if (!current()) return;
      const res = await rpc('club_event_record_refund', {p_event:event, p_player:player, p_payment:source.payment_id, p_amount:actual,
        p_method:method, p_date:date, p_reason:reason.trim(), p_request:ticket.key, p_cash_issued_by_me:cash && attested});
      if (!current()) return; // Ambiguous result after scope change: retain the original request key.
      if (res.error) {
        // Error alone is not a terminal reconciliation result. Keep the exact
        // ticket until the operator explicitly finalizes it through 0484.
        if (retry && ['22023','55000'].includes(res.error.code ?? '') && !res.error.message.includes('request id reused')) {
          setStatus('unverified');
          setError(tr('Повтор отклонен. Прежняя попытка не отменена. Обновите журнал. Если записи нет, обратитесь к администратору платформы. Не выдавайте деньги повторно и не создавайте новую операцию.'));
          return;
        }
        return unknown();
      }
      if (typeof res.data !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(res.data)) return unknown();
      const settled = await settleEventRefund(ticket);
      if (current()) onDone(!settled ? settledStorageWarning : cash ? tr('Возврат и источник наличных записаны. Повторно выдавать деньги не нужно.') : tr('Возврат записан.'));
    } catch { unknown(); }
    finally { lock.current = false; setBusy(false); }
  };
  if (!retry && maximum === 0 && status !== 'unverified') return null;
  if (!navigator.locks) return <p className="muted">{tr('Для безопасной записи возврата откройте KicksApp в обновленном браузере или Telegram.')}</p>;
  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setAmount(retry ? '' : String(maximum)); setError(''); setAttested(false); setOpen(true);
  };
  return <>
    {retry && <p className="muted">{tr('Прежняя попытка пока не найдена. Для повтора введите те же данные. Новый возврат пока недоступен. Если прежний повтор отклонен и записи нет, обратитесь к администратору платформы. Не выдавайте деньги повторно.')}</p>}
    {!open && error && <p role="alert" className="error">{error}</p>}
    {status === 'unverified' && !error && <p role="alert">{tr('Не удалось проверить незавершенную попытку. Обновите журнал.')}</p>}
    <button type="button" className="ks-btn secondary" disabled={busy || !enabled} aria-expanded={open}
      onClick={() => void toggle()}>
      {retry ? tr('Повторить незавершенный возврат') : tr('Оформить возврат')}</button>
    {dialog}
    {(retry || status==='unverified') && <section className="ks-card">
      <p>{tr('Если результат прежней попытки неизвестен, завершите ее через сервер перед новой записью. Не выдавайте деньги повторно.')}</p>
      <button type="button" className="ks-btn secondary" disabled={busy} onClick={()=>void recover()}>{tr('Проверить и завершить прежнюю попытку')}</button>
    </section>}
    {open && <section className="ks-card">
      <h3>{tr('Возврат по платежу')}</h3>
      <p>{tr('Доступно к возврату: {x}',{x:gel(maximum)})}</p>
      <label className="field">{tr('Сумма возврата')}<input disabled={busy} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)}/></label>
      {!retry && actual > maximum && <p className="error">{tr('Сумма больше доступного остатка. Обновите карточку.')}</p>}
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
