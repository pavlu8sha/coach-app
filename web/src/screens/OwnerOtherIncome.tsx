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
import { lastDay } from './OwnerIncome';
import { ownerRequestKey, clearOwnerRequestKey } from '../lib/ownerRequestKey';
import { tr } from '../i18n';

// Экран владельца клуба (#269, шаг 4б): «Прочие поступления» (спонсоры и т.п., внесены вручную). Условия: docs/acceptance/owner-finance-269-other-income-2026-12-11.md.
// Запись не правится и не удаляется, только отмена с причиной. Платежи участников повторно не вносятся. Привязка к мероприятию или сбору делается в их карточке «Бюджет».
interface Item { id: string; received_on: string; amount: number; source: string; method: string | null; comment: string | null; target_name: string | null; voided: boolean; void_reason: string | null }
interface List { total_sum: number; items: Item[] }

const ERR: [string, string][] = [
  ['bad amount', tr('Сумма должна быть больше нуля и не больше 10 000 000.')],
  ['bad date', tr('Дата не может быть в будущем или старше пяти лет.')],
  ['bad source', tr('Источник: от 1 до 120 символов.')],
  ['bad method', tr('Способ: наличные или перевод.')],
  ['reason required', tr('Укажите причину отмены (до 300 символов).')],
  ['voided', tr('Поступление уже отменено: обновите экран.')],
  ['not found', tr('Поступление не найдено: обновите экран.')],
  ['request id reused', tr('Данные изменились после неудачной попытки. Проверьте список за месяц и повторите.')],
  ['request id required', tr('Нужна свежая версия приложения: закройте и откройте его заново.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
// #1023: ключ операции (0278) живет, пока нет подтвержденного ответа; повтор тех же данных после потери связи не создает вторую запись
const KEY_SCOPE = 'other_income';
const withKey = (a: Record<string, unknown>) => ({ ...a, p_request: ownerRequestKey(KEY_SCOPE, a) });
const incErr = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');
const isForbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const monthsBack = () => {
  const out: string[] = [];
  const [y, m] = tbilisiToday().split('-').map(Number);
  for (let i = 0; i < 13; i++) out.push(monthIso(new Date(y, m - 1 - i, 1)));
  return out;
};

export default function OwnerOtherIncome() {
  const [from, setFrom] = useNavState('ooi.from', tbilisiToday().slice(0, 8) + '01');
  const [data, setData] = useState<List | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [bump, setBump] = useState(0);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [voidId, setVoidId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [source, setSource] = useState('');
  const [date, setDate] = useState(tbilisiToday());
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<string>(TRANSFER);
  const [comment, setComment] = useState('');
  const token = useRef(0);
  const lock = useRef(false); // синхронная защита от двойного нажатия: state busy обновляется только при следующей отрисовке

  useEffect(() => {
    const my = ++token.current;
    setErr(null); setDenied(false); setData(null);
    void (async () => {
      try {
        const r = await supabase.rpc('owner_other_income_list', { p_from: from, p_to: lastDay(from), p_include_voided: true });
        if (my !== token.current) return;
        if (r.error) { if (isForbidden(r.error)) setDenied(true); else setErr(incErr(r.error.message)); return; }
        setData(r.data as List);
      } catch { if (my === token.current) setErr(incErr('network')); }
    })();
  }, [from, bump]);

  const run = async (call: () => PromiseLike<{ error: { message: string } | null }>, done: () => void) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setFormErr(null);
    try {
      const r = await call();
      if (r.error) setFormErr(incErr(r.error.message)); else { done(); setBump(b => b + 1); }
    } catch { setFormErr(incErr('network')); } finally { lock.current = false; setBusy(false); }
  };
  const openAdd = () => { setSource(''); setDate(tbilisiToday()); setAmount(''); setMethod(TRANSFER); setComment(''); setFormErr(null); setVoidId(null); setAdding(true); };

  const months = [...new Set([...monthsBack(), from])].sort().reverse();
  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>{tr('Прочие поступления')}</h1>
      <label className="field">{tr('Месяц')}
        <select value={from} onChange={e => setFrom(e.target.value)}>
          {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      </label>
      <p className="ks-muted" role="note">{tr('Деньги клубу не от родителей, например спонсоры. Платежи участников сюда не вносятся: они уже в отчетах. Передача собранных наличных владельцу доходом не считается.')}</p>
      {denied && <p role="alert" className="ks-muted">{tr('Нет доступа к этому разделу.')}</p>}
      {err && <p role="alert" className="ks-muted">{err}</p>}
      {!denied && !err && !data && <Loading />}

      {data && !denied && (
        <>
          <ListRow title={tr('Итого за месяц')} sub={[tr('Без отмененных')]} end={<Pill tone="neutral">{gel(data.total_sum)}</Pill>} />
          {data.items.length === 0 && <EmptyState icon="box" title={tr('За месяц поступлений нет')} />}
          {data.items.map(i => (
            <ListRow key={i.id} title={i.source}
              sub={[[fmtDate(i.received_on), i.method && tr(i.method), i.target_name, i.comment].filter(Boolean).join(' · '), i.voided ? tr('Отменено: {x}', { x: i.void_reason ?? '' }) : null].filter((x): x is string => !!x)}
              end={i.voided ? <Pill tone="neutral">{tr('Отменено')}</Pill> : <span className="ks-btns"><Pill tone="neutral">{gel(i.amount)}</Pill><button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setVoidId(i.id); setReason(''); setFormErr(null); setAdding(false); }}>{tr('Отменить')}</button></span>} />
          ))}
        </>
      )}

      {voidId && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Причина отмены')}<input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} /></label>
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy} onClick={() => void run(() => supabase.rpc('owner_other_income_void', { p_id: voidId, p_reason: reason }), () => setVoidId(null))}>{tr('Отменить поступление')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => setVoidId(null)}>{tr('Назад')}</button>
          </div>
        </div>
      )}

      {adding && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Источник')}<input value={source} maxLength={120} placeholder={tr('Кто заплатил')} onChange={e => setSource(e.target.value)} /></label>
          <label className="field">{tr('Дата')}<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
          <label className="field">{tr('Сумма, ₾')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <label className="field">{tr('Способ')}
            <select value={method} onChange={e => setMethod(e.target.value)}><PaymentMethodOptions /></select>
          </label>
          <label className="field">{tr('Комментарий')}<input value={comment} maxLength={500} onChange={e => setComment(e.target.value)} /></label>
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !source.trim()} onClick={() => void run(() => supabase.rpc('owner_other_income_add', withKey({ p_received_on: date, p_amount: num(amount), p_source: source.trim(), p_method: method, p_comment: comment.trim() || null, p_kind: null, p_target: null, p_line: null })), () => { clearOwnerRequestKey(KEY_SCOPE); setAdding(false); })}>{tr('Внести поступление')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => setAdding(false)}>{tr('Отмена')}</button>
          </div>
        </div>
      )}
      {!adding && !voidId && <div className="ks-btns" style={{ marginTop: 8 }}><button type="button" className="ks-btn" onClick={openAdd}>{tr('Внести поступление')}</button></div>}
    </main>
  );
}
