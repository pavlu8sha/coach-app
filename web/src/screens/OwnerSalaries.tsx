import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { TRANSFER } from '../lib/paymentMethods';
import { useEffect, useRef, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { Loading } from './Message';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { monthIso, monthName } from '../lib/monthFormat';
import { tbilisiToday } from './OwnerExpenses';
import { ownerRequestKey, clearOwnerRequestKey } from '../lib/ownerRequestKey';
import { lang, tr } from '../i18n';
import OwnerEventRates from './OwnerEventRates';

/** Месяц внутри фразы: по-русски со строчной, по-английски как есть («Close December»). */
const monthInText = (m: string) => (lang() === 'en' ? monthName(m) : monthName(m).toLowerCase());

// Экран владельца клуба (#269, шаг 2, этап 2а): зарплаты. Начислено, выплачено, остаток по сотруднику и месяцу.
// Условия: docs/acceptance/owner-finance-269-salaries-2026-12-05.md. Данные и право доступа дает сервер (owner_salary_*; 0257).
interface Row { staff: string; accrued: number; paid: number; balance: number }
interface Sum { rows: Row[]; totals: { accrued: number; paid: number; balance: number } }
interface Acc { id: string; period: string; kind: string; amount: number; basis: string; voided: boolean; void_reason: string | null }
interface Pay { id: string; paid_on: string; amount: number; method: string; period: string | null; comment: string | null; voided: boolean; void_reason: string | null }
interface Detail { staff: string; accrued: number; paid: number; balance: number; accruals: Acc[]; payments: Pay[] }
interface AccForm { staff: string; period: string; kind: string; amount: string; basis: string }
interface PayForm { staff: string; paid_on: string; amount: string; method: string; period: string; comment: string }
interface ClosePrev { total: number; unaccrued_count: number; closed: boolean; rows: { staff: string; count: number; accrued: number }[] }
type VoidTarget = { kind: 'acc' | 'pay'; id: string };
interface CalcRow { staff: string; trainings: number; matches: number; amount: number; done: number }
interface CalcExc { source: 'training' | 'match'; work_date: string; staff: string; title: string; reason: string }
interface Calc { rows: CalcRow[]; totals: { trainings: number; matches: number; amount: number; done: number }; exceptions: CalcExc[] }

const KINDS: [string, string][] = [
  ['fixed', tr('Фиксированная оплата')], ['training', tr('За тренировки')], ['match', tr('За матчи')], ['initiative', tr('Инициатива')],
  ['bonus', tr('Премия')], ['compensation', tr('Компенсация за отмененное занятие')], ['correction', tr('Корректировка')],
];
const kindName = (k: string) => KINDS.find(([v]) => v === k)?.[1] ?? k;
const ERR: [string, string][] = [
  ['bad staff', tr('Укажите имя сотрудника (до 80 символов).')],
  ['bad period', tr('Месяц указан неверно.')],
  ['bad kind', tr('Выберите вид начисления из списка.')],
  ['bad amount', tr('Сумма: не ноль и не больше 10 000 000 (минус только у корректировки; выплата больше нуля).')],
  ['bad basis', tr('Основание обязательно (до 500 символов).')],
  ['bad date', tr('Дата выплаты указана неверно.')],
  ['bad method', tr('Способ выплаты: наличные или перевод.')],
  ['bad comment', tr('Комментарий не длиннее 500 символов.')],
  ['bad reason', tr('Укажите причину отмены (до 500 символов).')],
  ['period closed', tr('Месяц закрыт: исправляйте корректировкой в открытом месяце.')],
  ['already closed', tr('Месяц уже закрыт: обновите экран.')],
  ['unaccrued facts', tr('Есть проведенные занятия без начисления: подтвердите закрытие галочкой или сначала сделайте расчет.')],
  ['already voided', tr('Запись уже отменена: обновите экран.')],
  ['not found', tr('Запись не найдена: обновите экран.')],
  ['ambiguous club', tr('У владельца несколько клубов: раздел пока не поддерживает такой случай.')],
  ['request id reused', tr('Данные изменились после неудачной попытки. Проверьте журнал и повторите.')],
  ['request id required', tr('Нужна свежая версия приложения: закройте и откройте его заново.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
const salErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');
const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const monthsBack = () => {
  const out: string[] = [];
  const [y, m] = tbilisiToday().split('-').map(Number); // месяцы по календарю клуба, как и сервер
  for (let i = 0; i < 13; i++) out.push(monthIso(new Date(y, m - 1 - i, 1)));
  return out;
};
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const balanceText = (b: number) => (b > 0 ? tr('К выплате {x}', { x: gel(b) }) : b < 0 ? tr('Переплачено {x}', { x: gel(-b) }) : tr('Остаток 0 ₾'));

export default function OwnerSalaries() {
  const [month, setMonth] = useNavState('os.month', tbilisiToday().slice(0, 8) + '01');
  const [sel, setSel] = useNavState('os.staff', '');
  const [sum, setSum] = useState<Sum | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [bump, setBump] = useState(0);
  const [acc, setAcc] = useState<AccForm | null>(null);
  const [pay, setPay] = useState<PayForm | null>(null);
  const [voidT, setVoidT] = useState<VoidTarget | null>(null);
  const [reason, setReason] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [calc, setCalc] = useState<Calc | null>(null);
  const [calcBusy, setCalcBusy] = useState(false);
  const [calcErr, setCalcErr] = useState<string | null>(null);
  const [calcMsg, setCalcMsg] = useState<string | null>(null);
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const [closedBy, setClosedBy] = useState<string | null>(null);
  const [cl, setCl] = useState<ClosePrev | null>(null);
  const [clAck, setClAck] = useState(false);
  const [clBusy, setClBusy] = useState(false);
  const [clErr, setClErr] = useState<string | null>(null);
  const clToken = useRef(0);
  const cToken = useRef(0);
  const token = useRef(0);
  const dToken = useRef(0);
  const m1 = month.slice(0, 8) + '01';
  const reload = () => setBump(b => b + 1);

  useEffect(() => {
    const my = ++token.current; // ответ на прежний месяц не затирает свежий
    setErr(null); setDenied(false); setSum(null); setClosedAt(null); setClosedBy(null);
    void (async () => {
      try {
        const [s, n, c] = await Promise.all([
          supabase.rpc('owner_salary_summary', { p_from: m1, p_to: m1 }),
          Promise.resolve(supabase.rpc('owner_salary_staff')).catch(() => ({ data: null, error: { message: 'network' } })),
          Promise.resolve(supabase.rpc('owner_salary_closes')).catch(() => ({ data: null, error: { message: 'network' } })),
        ]);
        if (my !== token.current) return;
        if (s.error) { if (isForbidden(s.error)) setDenied(true); else setErr(salErr(s.error.message)); return; }
        setSum(s.data as Sum); setNames(n.error ? [] : ((n.data as string[] | null) ?? []));
        // сбой списка закрытий не прячет экран: сервер все равно не даст изменить закрытый месяц
        const hit = c.error ? undefined : ((c.data as { period: string; closed_at: string; closed_by_name?: string }[] | null) ?? []).find(x => x.period === m1);
        setClosedAt(hit?.closed_at ?? null); setClosedBy(hit?.closed_by_name ?? null);
      } catch {
        if (my === token.current) setErr(salErr('network'));
      }
    })();
  }, [m1, bump]);

  useEffect(() => {
    const my = ++dToken.current; // ответ по прежнему сотруднику или месяцу не затирает свежий
    setDetail(null);
    if (!sel) return;
    void (async () => {
      try {
        const d = await supabase.rpc('owner_salary_detail', { p_staff: sel, p_from: m1, p_to: m1 });
        if (my !== dToken.current) return;
        if (d.error) { if (!isForbidden(d.error)) setErr(salErr(d.error.message)); return; }
        setDetail(d.data as Detail);
      } catch {
        if (my === dToken.current) setErr(salErr('network'));
      }
    })();
  }, [m1, sel, bump]);

  const call = async (name: string, args: Record<string, unknown>, ok: () => void) => {
    setBusy(true);
    try {
      const r = await supabase.rpc(name, args);
      if (r.error) setFormErr(salErr(r.error.message)); else { ok(); reload(); }
    } catch { setFormErr(salErr('network')); } finally { setBusy(false); }
  };
  const loadCalc = async (msg: string | null) => {
    const my = ++cToken.current; // ответ на прежний месяц не затирает свежий
    setCalcBusy(true); setCalcErr(null); setCalcMsg(msg);
    try {
      const r = await supabase.rpc('owner_salary_calc_preview', { p_month: m1 });
      if (my !== cToken.current) return;
      if (r.error) { setCalc(null); setCalcErr(salErr(r.error.message)); } else setCalc(r.data as Calc);
    } catch { if (my === cToken.current) { setCalc(null); setCalcErr(salErr('network')); } } finally { if (my === cToken.current) setCalcBusy(false); }
  };
  const applyCalc = async () => {
    if (!calc || calcBusy) return;
    const my = ++cToken.current;
    setCalcBusy(true); setCalcErr(null);
    try {
      const r = await supabase.rpc('owner_salary_calc_apply', { p_month: m1 });
      if (my !== cToken.current) return;
      if (r.error) { setCalcErr(salErr(r.error.message)); setCalcBusy(false); return; }
      const d = r.data as { created: number; amount: number };
      setCalcBusy(false); reload();
      void loadCalc(tr('Создано начислений: {created} на {x}.', { created: d.created, x: gel(d.amount) }));
    } catch { if (my === cToken.current) { setCalcErr(salErr('network')); setCalcBusy(false); } }
  };
  const resetClose = () => { clToken.current++; setCl(null); setClAck(false); setClBusy(false); setClErr(null); };
  const openClose = async () => {
    setAcc(null); setPay(null); setVoidT(null); setFormErr(null); setCalc(null); setCalcErr(null); setCalcMsg(null);
    const my = ++clToken.current;
    setCl(null); setClAck(false); setClErr(null); setClBusy(true);
    try {
      const r = await supabase.rpc('owner_salary_close_preview', { p_month: m1 });
      if (my !== clToken.current) return;
      if (r.error) setClErr(salErr(r.error.message)); else setCl(r.data as ClosePrev);
    } catch { if (my === clToken.current) setClErr(salErr('network')); } finally { if (my === clToken.current) setClBusy(false); }
  };
  const doClose = async () => {
    if (!cl || clBusy) return;
    const my = ++clToken.current;
    setClBusy(true); setClErr(null);
    try {
      const r = await supabase.rpc('owner_salary_close', { p_month: m1, p_ack: clAck });
      if (my !== clToken.current) return;
      if (r.error) { setClErr(salErr(r.error.message)); setClBusy(false); return; }
      setClBusy(false); setCl(null); setClAck(false);
      setClosedAt((r.data as { closed_at: string }).closed_at); setClosedBy((r.data as { closed_by_name?: string }).closed_by_name ?? null); reload();
    } catch { if (my === clToken.current) { setClErr(salErr('network')); setClBusy(false); } }
  };
  const openCalc = () => { resetClose(); setAcc(null); setPay(null); setVoidT(null); setFormErr(null); void loadCalc(null); };
  const openAcc = () => { setFormErr(null); setPay(null); setVoidT(null); setAcc({ staff: sel, period: m1, kind: 'fixed', amount: '', basis: '' }); };
  const openPay = () => { setFormErr(null); setAcc(null); setVoidT(null); setPay({ staff: sel, paid_on: tbilisiToday(), amount: '', method: TRANSFER, period: m1, comment: '' }); };
  const saveAcc = () => {
    if (!acc || busy) return;
    const amount = num(acc.amount);
    if (!acc.staff.trim() || !Number.isFinite(amount) || amount === 0 || !acc.basis.trim()) return;
    const a = { p_staff: acc.staff, p_period: acc.period, p_kind: acc.kind, p_amount: amount, p_basis: acc.basis.trim() };
    void call('owner_salary_accrual_add', { ...a, p_request: ownerRequestKey('salary_accrual', a) }, () => { clearOwnerRequestKey('salary_accrual'); setSel(acc.staff.trim().replace(/\s+/g, ' ')); setAcc(null); setFormErr(null); });
  };
  const savePay = () => {
    if (!pay || busy) return;
    const amount = num(pay.amount);
    if (!pay.staff.trim() || !(amount > 0)) return;
    const y = { p_staff: pay.staff, p_paid_on: pay.paid_on, p_amount: amount, p_method: pay.method, p_period: pay.period || null, p_comment: pay.comment.trim() || null };
    void call('owner_salary_payment_add', { ...y, p_request: ownerRequestKey('salary_payment', y) }, () => { clearOwnerRequestKey('salary_payment'); setSel(pay.staff.trim().replace(/\s+/g, ' ')); setPay(null); setFormErr(null); });
  };
  const doVoid = () => {
    if (!voidT || !reason.trim() || busy) return;
    void call(voidT.kind === 'acc' ? 'owner_salary_accrual_void' : 'owner_salary_payment_void', { p_id: voidT.id, p_reason: reason.trim() }, () => { setVoidT(null); setReason(''); setFormErr(null); });
  };
  const months = [...new Set([...monthsBack(), m1])].sort().reverse();
  const listId = 'os-staff-names';

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>{tr('Зарплаты')}</h1>
      <label className="field">{tr('Месяц')}
        <select value={m1} onChange={e => { setMonth(e.target.value); setSel(''); resetClose(); cToken.current++; setCalc(null); setCalcErr(null); setCalcMsg(null); setCalcBusy(false); }}>
          {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      </label>

      {denied && <p role="alert" className="ks-muted">{tr('Нет доступа к этому разделу.')}</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {!denied && !err && !sum && <Loading />}

      {sum && !denied && (
        <>
          <div className="ks-btns" style={{ marginTop: 8 }}>
            {!closedAt && <button type="button" className="ks-btn" onClick={openAcc}>{tr('Начислить')}</button>}
            <button type="button" className="ks-btn" onClick={openPay}>{tr('Выплатить')}</button>
            {!closedAt && <button type="button" className="ks-btn secondary" onClick={openCalc}>{tr('Расчет за месяц')}</button>}
            {!closedAt && m1 < tbilisiToday().slice(0, 8) + '01' && <button type="button" className="ks-btn secondary" onClick={() => void openClose()}>{tr('Закрыть месяц')}</button>}
          </div>
          {closedAt && <p role="status" className="ks-muted" style={{ margin: '8px 0' }}>{tr('Месяц закрыт {x}{x2}. Начисления зафиксированы: исправляйте ошибки корректировкой в открытом месяце. Выплаты можно записывать.', { x: fmtDate(closedAt.slice(0, 10)), x2: closedBy ? tr(', закрыл(а): {closedBy}', { closedBy }) : '' })}</p>}
          {(cl || clErr || clBusy) && (
            <>
              <h2 className="ks-list-head"><span>{tr('Закрыть {month}', { month: monthInText(m1) })}</span></h2>
              {clBusy && !cl && <Loading />}
              {clErr && <p role="alert" className="ks-muted">{clErr}</p>}
              {cl && (
                <>
                  <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('После закрытия начислять, отменять начисления и считать за этот месяц больше нельзя. Закрытие не отменяется из приложения.')}</p>
                  {cl.rows.map(r => <ListRow key={r.staff} title={r.staff} sub={[tr('Начислений {count}', { count: r.count })]} end={<Pill tone="neutral">{gel(r.accrued)}</Pill>} />)}
                  <p role="status" style={{ margin: '4px 0' }}>{tr('Итого начислено {x}', { x: gel(cl.total) })}</p>
                  {cl.unaccrued_count > 0 && (
                    <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', margin: '8px 0' }}>
                      <input type="checkbox" checked={clAck} style={{ width: 22, height: 22, flex: 'none', margin: 0 }} onChange={e => setClAck(e.target.checked)} />
                      <span>{tr('Проведенных занятий без начисления: {unaccrued_count}. Закрыть, оставив их без начисления.', { unaccrued_count: cl.unaccrued_count })}</span>
                    </label>
                  )}
                  <div className="ks-btns">
                    <button type="button" className="ks-btn" disabled={clBusy || (cl.unaccrued_count > 0 && !clAck)} onClick={() => void doClose()}>{clBusy ? tr('Закрываю…') : tr('Закрыть месяц')}</button>
                    <button type="button" className="ks-btn secondary" onClick={resetClose}>{tr('Отмена')}</button>
                  </div>
                </>
              )}
            </>
          )}
          <datalist id={listId}>{names.map(n => <option key={n} value={n} />)}</datalist>
          <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('«Начислить» — сколько клуб должен сотруднику за работу. «Выплатить» — записать деньги, которые уже отданы (зарплата или аванс); сама кнопка деньги не переводит. Остаток — накопленная разница между всеми начислениями и выплатами по конец выбранного месяца.')}</p>

          {(calc || calcErr || calcBusy || calcMsg) && (
            <>
              <h2 className="ks-list-head"><span>{tr('Расчет за {month}', { month: monthInText(m1) })}</span></h2>
              {calcBusy && !calc && <Loading />}
              {calcErr && <p role="alert" className="ks-muted">{calcErr}</p>}
              {calcMsg && <p role="status" className="ks-muted">{calcMsg}</p>}
              {calc && (
                <>
                  <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('Считаются проведенные тренировки и матчи из журнала по ставке на дату самой работы. Уже начисленное (в том числе отмененное) повторно не создается.')}</p>
                  {calc.rows.filter(r => r.trainings + r.matches > 0).map(r => (
                    <ListRow key={r.staff} title={r.staff} sub={[tr('Тренировок {trainings} · матчей {matches}{x}', { trainings: r.trainings, matches: r.matches, x: r.done ? tr(' · уже начислено {done}', { done: r.done }) : '' })]} end={<Pill tone="neutral">{gel(r.amount)}</Pill>} />
                  ))}
                  {calc.totals.trainings + calc.totals.matches === 0 && <p className="ks-muted" role="note">{tr('Новых начислений нет.')}</p>}
                  {calc.exceptions.length > 0 && (
                    <>
                      <h2 className="ks-list-head"><span>{tr('Не начислено')}</span><span>{calc.exceptions.length}</span></h2>
                      {calc.exceptions.map((e, i) => (
                        <ListRow key={`${e.source}${e.work_date}${e.staff}${i}`} title={e.staff}
                          sub={[`${e.reason === 'no_rate' ? tr('Нет ставки на дату') : tr('Некорректное имя в журнале')} ${fmtDate(e.work_date)}`, e.source === 'match' ? e.title : tr('Тренировка: {title}', { title: e.title })]} />
                      ))}
                    </>
                  )}
                  <OwnerEventRates month={m1} onChanged={msg => { reload(); void loadCalc(msg); }} />
                  <div className="ks-btns">
                    <button type="button" className="ks-btn" disabled={calcBusy || calc.totals.trainings + calc.totals.matches === 0} onClick={() => void applyCalc()}>{calcBusy ? tr('Считаю…') : tr('Создать начисления на {x}', { x: gel(calc.totals.amount) })}</button>
                    <button type="button" className="ks-btn secondary" onClick={() => { cToken.current++; setCalc(null); setCalcErr(null); setCalcMsg(null); setCalcBusy(false); }}>{tr('Закрыть')}</button>
                  </div>
                </>
              )}
            </>
          )}

          {acc && (
            <>
              <h2 className="ks-list-head"><span>{tr('Новое начисление')}</span></h2>
              <label className="field">{tr('Сотрудник')}
                <input list={listId} value={acc.staff} maxLength={80} onChange={e => setAcc({ ...acc, staff: e.target.value })} />
              </label>
              <label className="field">{tr('За месяц')}
                <select value={acc.period} onChange={e => setAcc({ ...acc, period: e.target.value })}>
                  {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
                </select>
              </label>
              <label className="field">{tr('Вид')}
                <select value={acc.kind} onChange={e => setAcc({ ...acc, kind: e.target.value })}>
                  {KINDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </select>
              </label>
              <label className="field">{tr('Сумма, ₾')}
                <input inputMode="decimal" value={acc.amount} onChange={e => setAcc({ ...acc, amount: e.target.value })} />
              </label>
              <label className="field">{tr('Основание')}
                <input value={acc.basis} maxLength={500} onChange={e => setAcc({ ...acc, basis: e.target.value })} />
              </label>
              {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
              <div className="ks-btns">
                <button type="button" className="ks-btn" disabled={busy || !acc.staff.trim() || !Number.isFinite(num(acc.amount)) || num(acc.amount) === 0 || !acc.basis.trim()} onClick={saveAcc}>{busy ? tr('Сохраняю…') : tr('Сохранить начисление')}</button>
                <button type="button" className="ks-btn secondary" onClick={() => { setAcc(null); setFormErr(null); }}>{tr('Закрыть')}</button>
              </div>
            </>
          )}

          {pay && (
            <>
              <h2 className="ks-list-head"><span>{tr('Новая выплата')}</span></h2>
              <label className="field">{tr('Сотрудник')}
                <input list={listId} value={pay.staff} maxLength={80} onChange={e => setPay({ ...pay, staff: e.target.value })} />
              </label>
              <label className="field">{tr('Сумма, ₾')}
                <input inputMode="decimal" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} />
              </label>
              <label className="field">{tr('Дата выплаты')}
                <input type="date" value={pay.paid_on} onChange={e => setPay({ ...pay, paid_on: e.target.value })} />
              </label>
              <label className="field">{tr('Способ')}
                <select value={pay.method} onChange={e => setPay({ ...pay, method: e.target.value })}>
                  <PaymentMethodOptions />
                </select>
              </label>
              <label className="field">{tr('За месяц')}
                <select value={pay.period} onChange={e => setPay({ ...pay, period: e.target.value })}>
                  <option value="">{tr('Без привязки (аванс)')}</option>
                  {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
                </select>
              </label>
              <label className="field">{tr('Комментарий')}
                <input value={pay.comment} maxLength={500} onChange={e => setPay({ ...pay, comment: e.target.value })} />
              </label>
              {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
              {(!pay.staff.trim() || !(num(pay.amount) > 0)) && <p className="ks-muted" role="note">{tr('Чтобы сохранить выплату, укажите сотрудника и сумму больше нуля.')}</p>}
              <div className="ks-btns">
                <button type="button" className="ks-btn" disabled={busy || !pay.staff.trim() || !(num(pay.amount) > 0)} onClick={savePay}>{busy ? tr('Сохраняю…') : tr('Сохранить выплату')}</button>
                <button type="button" className="ks-btn secondary" onClick={() => { setPay(null); setFormErr(null); }}>{tr('Закрыть')}</button>
              </div>
            </>
          )}

          {voidT && (
            <>
              <h2 className="ks-list-head"><span>{voidT.kind === 'acc' ? tr('Отмена начисления') : tr('Отмена выплаты')}</span></h2>
              <label className="field">{tr('Причина отмены')}
                <input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} />
              </label>
              {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
              <div className="ks-btns">
                <button type="button" className="ks-btn danger" disabled={busy || !reason.trim()} onClick={doVoid}>{tr('Подтвердить отмену')}</button>
                <button type="button" className="ks-btn secondary" onClick={() => { setVoidT(null); setReason(''); setFormErr(null); }}>{tr('Не отменять')}</button>
              </div>
            </>
          )}

          <h2 className="ks-list-head"><span>{monthName(m1)}</span></h2>
          <div className="ks-tiles">
            <div className="ks-tile"><b>{tr('Начислено')}</b>{gel(sum.totals.accrued)}</div>
            <div className="ks-tile"><b>{tr('Выплачено')}</b>{gel(sum.totals.paid)}</div>
            <div className="ks-tile"><b>{tr('Остаток')}</b>{gel(sum.totals.balance)}</div>
          </div>
          <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('Начислено — за выбранный месяц работы, выплачено — по дате выплаты в этом месяце, остаток — накопленный на конец месяца. Валюта в данных не хранится: суммы в лари.')}</p>

          <h2 className="ks-list-head"><span>{tr('Сотрудники')}</span><span>{sum.rows.length}</span></h2>
          {sum.rows.length === 0 && <EmptyState icon="box" title={tr('Начислений и выплат нет')} />}
          {sum.rows.map(r => (
            <div key={r.staff}>
              <ListRow title={r.staff} selected={sel === r.staff}
                sub={[tr('Начислено {x} · выплачено {x2}', { x: gel(r.accrued), x2: gel(r.paid) })]}
                end={<Pill tone="neutral">{balanceText(r.balance)}</Pill>}
                onClick={() => setSel(sel === r.staff ? '' : r.staff)} />
              {sel === r.staff && !detail && <Loading />}
              {sel === r.staff && detail && (
                <>
                  <h2 className="ks-list-head"><span>{tr('Начисления')}</span><span>{gel(detail.accrued)}</span></h2>
                  {detail.accruals.length === 0 && <p className="ks-muted" role="note">{tr('Начислений за месяц нет.')}</p>}
                  {detail.accruals.map(a => (
                    <div key={a.id}>
                      <ListRow title={kindName(a.kind)}
                        sub={[[a.voided ? tr('Отменено') : null, a.basis].filter(Boolean).join(' · '), a.voided && a.void_reason ? tr('Причина: {void_reason}', { void_reason: a.void_reason }) : null].filter(Boolean) as string[]}
                        end={<Pill tone="neutral">{gel(a.amount)}</Pill>} />
                      {!a.voided && !closedAt && (
                        <div className="ks-btns">
                          <button type="button" className="ks-btn secondary sm" aria-label={tr('Отменить начисление {x} {x2}', { x: kindName(a.kind), x2: gel(a.amount) })} onClick={() => { setAcc(null); setPay(null); setFormErr(null); setReason(''); setVoidT({ kind: 'acc', id: a.id }); }}>{tr('Отменить начисление')}</button>
                        </div>
                      )}
                    </div>
                  ))}
                  <h2 className="ks-list-head"><span>{tr('Выплаты')}</span><span>{gel(detail.paid)}</span></h2>
                  {detail.payments.length === 0 && <p className="ks-muted" role="note">{tr('Выплат за месяц нет.')}</p>}
                  {detail.payments.map(p => (
                    <div key={p.id}>
                      <ListRow title={fmtDate(p.paid_on)}
                        sub={[[p.voided ? tr('Отменено') : null, p.method && tr(p.method), p.period ? tr('за {month}', { month: monthInText(p.period) }) : tr('аванс'), p.comment].filter(Boolean).join(' · '), p.voided && p.void_reason ? tr('Причина: {void_reason}', { void_reason: p.void_reason }) : null].filter(Boolean) as string[]}
                        end={<Pill tone="neutral">{gel(p.amount)}</Pill>} />
                      {!p.voided && (
                        <div className="ks-btns">
                          <button type="button" className="ks-btn secondary sm" aria-label={tr('Отменить выплату {x} {x2}', { x: fmtDate(p.paid_on), x2: gel(p.amount) })} onClick={() => { setAcc(null); setPay(null); setFormErr(null); setReason(''); setVoidT({ kind: 'pay', id: p.id }); }}>{tr('Отменить выплату')}</button>
                        </div>
                      )}
                    </div>
                  ))}
                  <p className="ks-muted" role="note">{tr('{x} на конец месяца', { x: balanceText(detail.balance) })}</p>
                </>
              )}
            </div>
          ))}
        </>
      )}
    </main>
  );
}
