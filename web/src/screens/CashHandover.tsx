import { useEffect, useRef, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { payerName } from '../lib/payerName';
import { clearOwnerRequestKey, ownerRequestKey } from '../lib/ownerRequestKey';
import { BackNav } from '../ui/nav';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { Loading } from './Message';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { tr } from '../i18n';

// Передача собранных наличных владельцу (#719, этап 1). Условия: docs/acceptance/cash-handover-719-2026-12-12.md (Н1–Н14).
// Права решает сервер (0284): администратор видит свои платежи и передачи, владелец (Дима) подтверждает, отклоняет и назначает ответственного.
// Ошибка любого источника показывает ошибку и «Повторить», а не нулевой или неполный остаток (Н12).
interface BItem { type: string; id: string; player_name: string | null; guest?: boolean | null; kind: string | null; paid_on: string | null; amount: number; confirmed: number; reserved: number; available: number; disputed: boolean }
interface Balance { items: BItem[]; totals: { unhanded: number; reserved: number; available: number; disputed_count: number } }
interface HItem { id: string; type: string; source_id: string; declared: number; confirmed: number | null; player_name: string | null; guest?: boolean | null; paid_on: string | null; kind: string | null }
interface Handover { id: string; status: 'pending' | 'confirmed' | 'rejected' | 'cancelled'; comment: string | null; created_at: string | null; decided_at: string | null; decision_comment: string | null; sender_name: string | null; declared_total: number; confirmed_total: number; items: HItem[] }
interface Overview {
  holders: { user_id: string; name: string; unhanded: number; reserved: number; available: number; disputed_count: number }[];
  unattributed: { type: string; id: string; player_name: string | null; guest?: boolean | null; kind: string | null; paid_on: string | null; amount: number; location: string | null }[];
  locations: string[]; admins: { id: string; name: string }[];
}
type Data = { role: 'admin'; balance: Balance; list: Handover[] } | { role: 'owner'; overview: Overview; pending: Handover[]; all: Handover[] };

const STATUS: Record<Handover['status'], string> = { pending: tr('Ожидает подтверждения'), confirmed: tr('Подтверждена'), rejected: tr('Отклонена'), cancelled: tr('Отменена') };
const ERR: [string, string][] = [
  ['amount exceeds available', tr('Остаток изменился: обновите экран и выберите платежи заново.')],
  ['payment disputed', tr('По платежу есть возврат или отмена: его нельзя передать.')],
  ['not your payment', tr('Платеж не числится за вами: обновите экран.')],
  ['request id reused', tr('Данные изменились после неудачной попытки. Проверьте список передач и повторите.')],
  ['not pending', tr('Передача уже решена: обновите экран.')],
  ['actual exceeds declared', tr('Получено не может быть больше заявленного.')],
  ['zero confirmation', tr('Все суммы нулевые: отклоните передачу с комментарием.')],
  ['comment required', tr('Укажите комментарий.')],
  ['reason required', tr('Укажите основание (до 500 символов).')],
  ['already attributed', tr('У платежа уже есть автор записи: назначение не нужно.')],
  ['already assigned', tr('Ответственный уже назначен: обновите экран.')],
  ['bad holder', tr('Ответственным может быть администратор клуба.')],
  ['not found', tr('Запись не найдена: обновите экран.')],
  ['owner cannot hand over', tr('Владелец не создает передачи.')],
  ['forbidden', tr('Недостаточно прав для этого действия.')],
  ['amount exceeds unfunded', tr('Сумма больше невыданной части возврата: обновите экран.')],
  ['insufficient free balance', tr('Недостаточно свободных наличных для этой выдачи.')],
  ['return not supported', tr('Этот возврат нельзя выдать из наличных.')],
  ['already voided', tr('Выдача уже отменена: обновите экран.')],
  ['obligation settled', tr('Обязательство перед клубом уже погашено: отмена невозможна.')],
  ['bad amount', tr('Сумма: больше нуля, не больше свободного остатка.')],
  ['amount exceeds open', tr('Сумма больше текущего обязательства: обновите экран.')],
  ['nothing to repay', tr('Обязательство уже погашено.')],
  ['not a repayment', tr('Отменить можно только погашение.')],
  ['network', tr('Нет связи. Попробуйте еще раз.')],
];
const errText = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? tr('Не получилось. Попробуйте еще раз.');
const forbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const day = (x: string | null | undefined) => (x ? fmtDate(x.slice(0, 10)) : '—');
const KIND: Record<string, string> = { payments: tr('Абонемент'), camp_payments: tr('Сбор'), match_payments: tr('Матч'), tournament_payments: tr('Событие'), service_payments: tr('Услуга') };
/** Сортировка по дате платежа (14.12): новые сверху, без даты в конце; в один день по имени игрока. Сервер отдает платежи передачи по виду и номеру, вразброс по датам. */
export function byPaidOn<T extends { paid_on: string | null; player_name: string | null }>(list: T[]): T[] {
  return [...list].sort((a, b) => (b.paid_on ?? '').localeCompare(a.paid_on ?? '') || (a.player_name ?? '').localeCompare(b.player_name ?? '', 'ru'));
}
const KEY_SCOPE = 'cash_handover';
const DECIDE_SCOPE = 'cash_handover_decide';
const CANCEL_SCOPE = 'cash_handover_cancel';
const ISSUE_SCOPE = 'cash_refund_issue';
const VOID_SCOPE = 'cash_refund_void';
const REPAY_SCOPE = 'cash_settlement_repay';
const UNREPAY_SCOPE = 'cash_settlement_void';

class Denied extends Error { constructor(readonly denied: boolean) { super('cash'); } }

async function call<T>(p: PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<T> {
  const r = await p;
  if (r.error) throw new Denied(forbidden(r.error));
  return r.data as T;
}

interface RReturn { type: string; id: string; player_name: string | null; guest?: boolean | null; amount: number; funded: number; unfunded: number; class: string; reason: string | null; paid_on: string | null }
interface RFunding { id: string; refund_type: string; refund_id: string; holder_kind: 'admin' | 'receiver'; holder_name: string | null; amount: number; status: 'issued' | 'voided'; comment: string | null; issued_at: string | null; void_reason: string | null }
interface Registry { free: number; open_obligation: number | null; returns: RReturn[]; fundings: RFunding[] }

interface SEntry { id: string; kind: 'obligation' | 'void' | 'repayment' | 'repayment_void'; amount: number; comment: string | null; created_at: string | null; by: string | null; player_name: string | null; guest?: boolean | null; voided: boolean }
interface Settlement { open: number; obligations: number; repaid: number; entries: SEntry[] }
const SKIND: Record<SEntry['kind'], string> = { obligation: tr('Обязательство'), void: tr('Обязательство отменено'), repayment: tr('Погашение'), repayment_void: tr('Погашение отменено') };

// Расчеты Димы и клуба (этап 2б): только получатель. Погашение фиксирует только Дима; записи не правятся, ошибка исправляется отменой с причиной.
function SettlementBlock({ bump, onChanged }: { bump: number; onChanged: () => void }) {
  const [st, setSt] = useState<Settlement | null>(null);
  const [err, setErr] = useState(false);
  const [mode, setMode] = useState<'repay' | 'void' | null>(null);
  const [amount, setAmount] = useState('');
  const [com, setCom] = useState('');
  const [target, setTarget] = useState<SEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const lock = useRef(false);
  const token = useRef(0);
  const [local, setLocal] = useState(0);
  useEffect(() => {
    const my = ++token.current;
    setErr(false);
    void (async () => {
      try { const r = await call<Settlement>(supabase.rpc('cash_settlement_overview')); if (my === token.current) setSt(r); }
      catch { if (my === token.current) setErr(true); }
    })();
  }, [bump, local]);
  const act = async (fn: () => PromiseLike<{ error: { message: string } | null }>, done: () => void) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMsg(null);
    try {
      const r = await fn();
      if (r.error) setMsg(errText(r.error.message)); else { done(); setLocal(x => x + 1); onChanged(); }
    } catch { setMsg(errText('network')); } finally { lock.current = false; setBusy(false); }
  };
  if (err) return <><p role="alert" className="ks-muted">{tr('Не удалось загрузить расчеты с клубом.')}</p><div className="ks-btns"><button type="button" className="ks-btn secondary" onClick={() => setLocal(x => x + 1)}>{tr('Повторить')}</button></div></>;
  if (!st) return null;
  const amt = num(amount);
  const badAmt = !(amt > 0) || amt > st.open + 1e-9;
  const repay = () => {
    const a = { p_amount: Math.round(amt * 100) / 100, p_comment: com.trim() || null };
    void act(() => supabase.rpc('cash_settlement_repay', { ...a, p_request: ownerRequestKey(REPAY_SCOPE, a) }), () => { clearOwnerRequestKey(REPAY_SCOPE); setMode(null); setAmount(''); setCom(''); });
  };
  const unrepay = () => {
    if (!target) return;
    const a = { p_entry_id: target.id, p_reason: com.trim() };
    void act(() => supabase.rpc('cash_settlement_void', { ...a, p_request: ownerRequestKey(UNREPAY_SCOPE, a) }), () => { clearOwnerRequestKey(UNREPAY_SCOPE); setMode(null); setTarget(null); setCom(''); });
  };
  return (
    <>
      <h2>{tr('Расчеты с клубом')}</h2>
      <p className="ks-muted" role="note">{tr('Возвраты, выданные из ваших наличных, клуб вам компенсирует. Погашение записываете только вы.')}</p>
      <ListRow title={tr('Выдано из ваших наличных')} end={<Pill tone="neutral">{gel(st.obligations)}</Pill>} />
      <ListRow title={tr('Погашено клубом')} end={<Pill tone="neutral">{gel(st.repaid)}</Pill>} />
      <ListRow title={tr('Осталось погасить')} end={<Pill tone="neutral">{gel(st.open)}</Pill>} />
      {st.open > 0 && mode === null && <div className="ks-btns"><button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setMode('repay'); setAmount(String(st.open)); setCom(''); setMsg(null); }}>{tr('Записать погашение')}</button></div>}
      {mode === 'repay' && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Погашено, ₾')}
            <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
            {badAmt && <span className="ks-muted" role="alert">{tr('Сумма: больше нуля и не больше {x}', { x: gel(st.open) })}</span>}
          </label>
          <label className="field">{tr('Комментарий')}<input value={com} maxLength={500} onChange={e => setCom(e.target.value)} /></label>
          {msg && <p role="alert" className="ks-muted">{msg}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || badAmt} onClick={repay}>{tr('Подтвердить погашение')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => setMode(null)}>{tr('Отмена')}</button>
          </div>
        </div>
      )}
      {st.entries.length === 0 && <p className="ks-muted">{tr('Записей пока нет.')}</p>}
      {st.entries.map(e => (
        <ListRow key={e.id} title={`${day(e.created_at)} · ${SKIND[e.kind]}`}
          sub={[e.player_name && payerName(e), e.comment, e.voided ? tr('Отменено') : null].filter((x): x is string => !!x)}
          end={<span className="ks-btns"><Pill tone="neutral">{gel(e.amount)}</Pill>{e.kind === 'repayment' && !e.voided && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setMode('void'); setTarget(e); setCom(''); setMsg(null); }}>{tr('Отменить погашение')}</button>}</span>} />
      ))}
      {mode === 'void' && target && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Основание отмены')}<input value={com} maxLength={500} onChange={e => setCom(e.target.value)} /></label>
          {msg && <p role="alert" className="ks-muted">{msg}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !com.trim()} onClick={unrepay}>{tr('Отменить погашение')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => { setMode(null); setTarget(null); }}>{tr('Закрыть')}</button>
          </div>
        </div>
      )}
      {mode === null && msg && <p role="alert" className="ks-muted">{msg}</p>}
    </>
  );
}

// Возвраты без выдачи (этап 2а): держатель наличных выдает часть возврата одним действием; сервер сам распределяет сумму по платежам.
function Refunds({ bump, onChanged }: { bump: number; onChanged: () => void }) {
  const [reg, setReg] = useState<Registry | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState<RReturn | null>(null);
  const [amount, setAmount] = useState('');
  const [com, setCom] = useState('');
  const [voiding, setVoiding] = useState<RFunding | null>(null);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const lock = useRef(false);
  const token = useRef(0);
  const [local, setLocal] = useState(0);

  useEffect(() => {
    const my = ++token.current;
    setErr(false);
    void (async () => {
      try { const r = await call<Registry>(supabase.rpc('cash_refund_registry')); if (my === token.current) setReg(r); }
      catch { if (my === token.current) setErr(true); }
    })();
  }, [bump, local]);

  const act = async (fn: () => PromiseLike<{ error: { message: string } | null }>, done: () => void) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMsg(null);
    try {
      const r = await fn();
      if (r.error) setMsg(errText(r.error.message)); else { done(); setLocal(x => x + 1); onChanged(); }
    } catch { setMsg(errText('network')); } finally { lock.current = false; setBusy(false); }
  };

  if (err) return (
    <>
      <h2>{tr('Возвраты')}</h2>
      <p role="alert" className="ks-muted">{tr('Не удалось загрузить возвраты.')}</p>
      <div className="ks-btns"><button type="button" className="ks-btn secondary" onClick={() => setLocal(x => x + 1)}>{tr('Повторить')}</button></div>
    </>
  );
  if (!reg) return <><h2>{tr('Возвраты')}</h2><p className="ks-muted">{tr('Загрузка…')}</p></>;

  const amt = num(amount);
  const max = open ? Math.min(open.unfunded, reg.free) : 0;
  const badAmt = !(amt > 0) || amt > max + 1e-9;
  const issued = reg.fundings.filter(f => f.status === 'issued');
  const issue = () => {
    if (!open) return;
    const a = { p_type: open.type, p_id: open.id, p_amount: Math.round(amt * 100) / 100, p_comment: com.trim() || null };
    void act(() => supabase.rpc('cash_refund_issue', { ...a, p_request: ownerRequestKey(ISSUE_SCOPE, a) }), () => { clearOwnerRequestKey(ISSUE_SCOPE); setOpen(null); setAmount(''); setCom(''); });
  };
  const doVoid = () => {
    if (!voiding) return;
    const a = { p_funding_id: voiding.id, p_reason: why.trim() };
    void act(() => supabase.rpc('cash_refund_void', { ...a, p_request: ownerRequestKey(VOID_SCOPE, a) }), () => { clearOwnerRequestKey(VOID_SCOPE); setVoiding(null); setWhy(''); });
  };
  return (
    <>
      <h2>{tr('Возвраты')}</h2>
      <p className="ks-muted" role="note">{tr('Возврат наличными выдается из наличных на руках. Платеж и возврат в учете остаются, доходом выдача не считается.')}</p>
      <ListRow title={tr('Свободно для выдачи возвратов')} end={<Pill tone="neutral">{gel(reg.free)}</Pill>} />
      {reg.open_obligation !== null && <ListRow title={tr('Обязательство перед клубом')} sub={[tr('Выдано из ваших наличных сверх переданного клубу')]} end={<Pill tone="neutral">{gel(reg.open_obligation)}</Pill>} />}
      {reg.returns.length === 0 && <p className="ks-muted">{tr('Возвратов, ждущих выдачи, нет.')}</p>}
      {reg.returns.map(r => {
        const name = payerName(r);
        const fundable = r.class === 'A' && r.unfunded > 0;
        const sub = [tr('{d} · возврат {x}', { d: day(r.paid_on), x: gel(r.amount) }), r.funded > 0 ? tr('Выдано {x}', { x: gel(r.funded) }) : null, fundable ? tr('Осталось выдать {x}', { x: gel(r.unfunded) }) : tr('Нельзя выдать из наличных: решает владелец')].filter((x): x is string => !!x);
        return (
          <ListRow key={`${r.type}:${r.id}`} title={name} sub={sub}
            end={fundable ? <button type="button" className="ks-btn secondary" disabled={busy || reg.free <= 0} onClick={() => { setOpen(r); setAmount(String(Math.min(r.unfunded, reg.free))); setCom(''); setMsg(null); setVoiding(null); }}>{tr('Выдать')}</button> : undefined} />
        );
      })}
      {open && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Выдано, ₾: {name}', { name: payerName(open) })}
            <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
            {badAmt && <span className="ks-muted" role="alert">{tr('Сумма: больше нуля и не больше {x}', { x: gel(max) })}</span>}
          </label>
          <label className="field">{tr('Комментарий')}<input value={com} maxLength={500} onChange={e => setCom(e.target.value)} /></label>
          {msg && <p role="alert" className="ks-muted">{msg}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || badAmt} onClick={issue}>{tr('Подтвердить выдачу')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => setOpen(null)}>{tr('Отмена')}</button>
          </div>
        </div>
      )}
      <h2>{tr('Выданные возвраты')}</h2>
      {issued.length === 0 && <p className="ks-muted">{tr('Выдач пока нет.')}</p>}
      {issued.map(f => (
        <ListRow key={f.id} title={`${day(f.issued_at)} · ${gel(f.amount)}`} sub={[f.holder_kind === 'receiver' ? (f.holder_name ? tr('Из наличных владельца: {x}', { x: f.holder_name }) : tr('Из наличных владельца')) : tr('Из наличных администратора'), f.comment]}
          end={<button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setVoiding(f); setWhy(''); setMsg(null); setOpen(null); }}>{tr('Отменить выдачу')}</button>} />
      ))}
      {voiding && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Основание отмены')}<input value={why} maxLength={500} onChange={e => setWhy(e.target.value)} /></label>
          {msg && <p role="alert" className="ks-muted">{msg}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !why.trim()} onClick={doVoid}>{tr('Отменить выдачу')}</button>
            <button type="button" className="ks-btn secondary" onClick={() => setVoiding(null)}>{tr('Закрыть')}</button>
          </div>
        </div>
      )}
      {!open && !voiding && msg && <p role="alert" className="ks-muted">{msg}</p>}
      {reg.open_obligation !== null && <SettlementBlock bump={bump + local} onChanged={onChanged} />}
    </>
  );
}

export default function CashHandover() {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [bump, setBump] = useState(0);
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const token = useRef(0);
  const lock = useRef(false); // синхронная защита от двойного нажатия
  // администратор
  const [sel, setSel] = useState<Record<string, string>>({});
  const [comment, setComment] = useState('');
  // владелец
  const [openId, setOpenId] = useState<string | null>(null);
  const [actuals, setActuals] = useState<Record<string, string>>({});
  const [decisionComment, setDecisionComment] = useState('');
  const [assign, setAssign] = useState<{ type: string; id: string } | null>(null);
  const assignSelect = useRef<HTMLSelectElement>(null);
  const assignPanel = useRef<HTMLElement>(null);
  const assignTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!assign) return;
    assignPanel.current?.scrollIntoView?.({ block: 'nearest' });
    (assignSelect.current ?? assignPanel.current)?.focus({ preventScroll: true });
  }, [assign]);
  const [holder, setHolder] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    const my = ++token.current;
    setErr(null); setDenied(false);
    void (async () => {
      try {
        const role = await call<string>(supabase.rpc('cash_handover_role'));
        let next: Data;
        if (role === 'owner') {
          const [overview, pending, all] = await Promise.all([
            call<Overview>(supabase.rpc('cash_handover_owner_overview', { p_location: location || null })),
            call<Handover[]>(supabase.rpc('cash_handover_list', { p_status: 'pending' })),
            call<Handover[]>(supabase.rpc('cash_handover_list', { p_status: null })),
          ]);
          next = { role: 'owner', overview, pending, all };
        } else {
          const [balance, list] = await Promise.all([call<Balance>(supabase.rpc('cash_handover_my_balance')), call<Handover[]>(supabase.rpc('cash_handover_list', { p_status: null }))]);
          next = { role: 'admin', balance, list };
        }
        if (my === token.current) setData(next);
      } catch (e) {
        if (my !== token.current) return;
        if (e instanceof Denied && e.denied) setDenied(true); else setErr(tr('Не удалось загрузить данные. Остатки не показаны, чтобы не принять неполные данные за верные.'));
      }
    })();
  }, [bump, location]);

  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>, done: () => void) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setFormErr(null);
    try {
      const r = await fn();
      if (r.error) setFormErr(errText(r.error.message)); else { done(); setBump(b => b + 1); }
    } catch { setFormErr(errText('network')); } finally { lock.current = false; setBusy(false); }
  };

  if (denied) return <main className="page"><h1>{tr('Передача наличных')}</h1><p role="alert" className="ks-muted">{tr('Нет доступа к этому разделу.')}</p></main>;
  if (err) return (
    <main className="page">
      <h1>{tr('Передача наличных')}</h1>
      <p role="alert" className="ks-muted">{err}</p>
      <div className="ks-btns"><button type="button" className="ks-btn" onClick={() => setBump(b => b + 1)}>{tr('Повторить')}</button></div>
    </main>
  );
  if (!data) return <Loading title={tr('Передача наличных')} />;

  // ---------- администратор ----------
  if (data.role === 'admin') {
    const { balance, list } = data;
    const usable = balance.items.filter(i => !i.disputed && i.available > 0);
    const chosen = usable.filter(i => sel[`${i.type}:${i.id}`] !== undefined);
    const amountOf = (i: BItem) => num(sel[`${i.type}:${i.id}`] ?? '');
    const bad = (i: BItem) => !(amountOf(i) > 0) || amountOf(i) > i.available + 1e-9;
    const total = chosen.reduce((s, i) => s + (bad(i) ? 0 : amountOf(i)), 0);
    const toggle = (i: BItem) => setSel(s => { const k = `${i.type}:${i.id}`; const n = { ...s }; if (k in n) delete n[k]; else n[k] = String(i.available); return n; });
    const send = () => {
      const items = chosen.map(i => ({ type: i.type, id: i.id, amount: Math.round(amountOf(i) * 100) / 100 }));
      const a = { p_items: items, p_comment: comment.trim() || null };
      void run(() => supabase.rpc('cash_handover_create', { ...a, p_request: ownerRequestKey(KEY_SCOPE, a) }), () => { clearOwnerRequestKey(KEY_SCOPE); setSel({}); setComment(''); });
    };
    return (
      <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
        <h1>{tr('Передача наличных')}</h1>
        <p className="ks-muted" role="note">{tr('Передача идет непосредственно Диме и не считается доходом. Пока Дима не подтвердил, передача только резервирует сумму.')}</p>
        <ListRow title={tr('На руках')} sub={[tr('Подтвержденный остаток по вашим платежам')]} end={<Pill tone="neutral">{gel(balance.totals.unhanded)}</Pill>} />
        <ListRow title={tr('В ожидании подтверждения')} end={<Pill tone="neutral">{gel(balance.totals.reserved)}</Pill>} />
        <ListRow title={tr('Можно передать')} end={<Pill tone="neutral">{gel(balance.totals.available)}</Pill>} />
        <h2>{tr('Наличные платежи')}</h2>
        {balance.items.length === 0 && <EmptyState icon="box" title={tr('Наличных на руках нет')} />}
        {usable.length > 1 && <div className="ks-btns"><button type="button" className="ks-btn secondary" onClick={() => setSel(Object.fromEntries(usable.map(i => [`${i.type}:${i.id}`, String(i.available)])))}>{tr('Передать все')}</button></div>}
        {byPaidOn(balance.items).map(i => {
          const k = `${i.type}:${i.id}`;
          const name = payerName(i);
          const sub = [`${day(i.paid_on)} · ${KIND[i.type] ?? ''}`, i.disputed ? tr('Есть возврат: проверьте с владельцем') : tr('Доступно {x}', { x: gel(i.available) })];
          if (i.disputed || i.available <= 0) return <ListRow key={k} title={name} sub={i.available <= 0 && !i.disputed ? [sub[0], tr('Все в ожидании подтверждения')] : sub} end={<Pill tone="neutral">{gel(i.amount)}</Pill>} />;
          const on = k in sel;
          return (
            <div key={k}>
              <ListRow title={name} sub={sub} selected={on} onClick={() => toggle(i)} end={<Pill tone="neutral">{gel(i.amount)}</Pill>} />
              {on && (
                <label className="field">{tr('Сумма, ₾: {name}', { name })}
                  <input inputMode="decimal" value={sel[k]} onChange={e => setSel(s => ({ ...s, [k]: e.target.value }))} />
                  {bad(i) && <span className="ks-muted" role="alert">{tr('Сумма: больше нуля и не больше {x}', { x: gel(i.available) })}</span>}
                </label>
              )}
            </div>
          );
        })}
        {chosen.length > 0 && (
          <>
            <label className="field">{tr('Комментарий')}<input value={comment} maxLength={500} onChange={e => setComment(e.target.value)} /></label>
            <p>{tr('Итого к передаче: {x}', { x: gel(total) })}</p>
          </>
        )}
        {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
        <div className="ks-btns"><button type="button" className="ks-btn" disabled={busy || chosen.length === 0 || chosen.some(bad)} onClick={send}>{tr('Отправить Диме')}</button></div>
        <h2>{tr('Мои передачи')}</h2>
        {list.length === 0 && <EmptyState icon="box" title={tr('Передач пока нет')} />}
        {list.map(h => (
          <ListRow key={h.id} title={`${day(h.created_at)} · ${gel(h.declared_total)}`}
            sub={[STATUS[h.status], h.status === 'confirmed' ? tr('Подтверждено {x}', { x: gel(h.confirmed_total) }) : null, h.decision_comment ? tr('Комментарий Димы: {decision_comment}', { decision_comment: h.decision_comment }) : null].filter((x): x is string => !!x)}
            end={h.status === 'pending' ? <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { const a = { p_id: h.id }; void run(() => supabase.rpc('cash_handover_cancel', { ...a, p_request: ownerRequestKey(CANCEL_SCOPE, a) }), () => clearOwnerRequestKey(CANCEL_SCOPE)); }}>{tr('Отменить передачу')}</button> : undefined} />
        ))}
        <Refunds bump={bump} onChanged={() => setBump(b => b + 1)} />
      </main>
    );
  }

  // ---------- владелец ----------
  const { overview, pending, all } = data;
  const open = openId ? [...pending, ...all].find(h => h.id === openId) ?? null : null;
  if (open) {
    const a = (it: HItem) => actuals[it.id] ?? String(it.declared);
    const badA = (it: HItem) => !(num(a(it)) >= 0) || num(a(it)) > it.declared + 1e-9;
    const sum = open.items.reduce((s, it) => s + (badA(it) ? 0 : num(a(it))), 0);
    // Ключ привязан к передаче, решению, суммам и комментарию: повтор после сбоя с теми же данными идет с тем же ключом.
    const decideKey = (confirm: boolean) => ownerRequestKey(DECIDE_SCOPE, { id: open.id, confirm, c: decisionComment.trim(), acts: confirm ? open.items.map(it => [it.id, num(a(it))]) : null });
    const close = () => { setOpenId(null); setActuals({}); setDecisionComment(''); setFormErr(null); };
    return (
      <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
        <BackNav onBack={close} />
        <h1>{tr('Передача от {who}', { who: open.sender_name ?? tr('администратора') })}</h1>
        <p className="ks-muted">{day(open.created_at)} · {tr('заявлено {x}', { x: gel(open.declared_total) })}{open.comment ? ` · ${open.comment}` : ''}</p>
        {byPaidOn(open.items).map(it => (
          <div key={it.id}>
            <ListRow title={payerName(it)} sub={[`${day(it.paid_on)} · ${KIND[it.type] ?? ''}`, tr('Заявлено {x}', { x: gel(it.declared) })]} />
            <label className="field">{tr('Получено, ₾: {x}', { x: payerName(it) })}
              <input inputMode="decimal" value={a(it)} onChange={e => setActuals(s => ({ ...s, [it.id]: e.target.value }))} />
              {badA(it) && <span className="ks-muted" role="alert">{tr('От нуля до {x}', { x: gel(it.declared) })}</span>}
            </label>
          </div>
        ))}
        <p>{tr('Итого получено: {x}', { x: gel(sum) })}</p>
        <label className="field">{tr('Комментарий')}<input value={decisionComment} maxLength={500} onChange={e => setDecisionComment(e.target.value)} /></label>
        {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
        <div className="ks-btns">
          <button type="button" className="ks-btn" disabled={busy || open.status !== 'pending' || open.items.some(badA) || sum <= 0}
            onClick={() => void run(() => supabase.rpc('cash_handover_decide', { p_id: open.id, p_confirm: true, p_actuals: open.items.map(it => ({ item_id: it.id, amount: num(a(it)) })), p_comment: decisionComment.trim() || null, p_request: decideKey(true) }), () => { clearOwnerRequestKey(DECIDE_SCOPE); close(); })}>{tr('Подтвердить получение')}</button>
          <button type="button" className="ks-btn secondary" disabled={busy || open.status !== 'pending' || !decisionComment.trim()}
            onClick={() => void run(() => supabase.rpc('cash_handover_decide', { p_id: open.id, p_confirm: false, p_actuals: null, p_comment: decisionComment.trim(), p_request: decideKey(false) }), () => { clearOwnerRequestKey(DECIDE_SCOPE); close(); })}>{tr('Отклонить')}</button>
        </div>
      </main>
    );
  }
  const history = all.filter(h => h.status !== 'pending');
  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>{tr('Прием наличных')}</h1>
      <p className="ks-muted" role="note">{tr('Внутреннее движение денег: доходом не считается. Подтвердить получение можете только вы.')}</p>
      <label className="field">{tr('Локация')}
        <select value={location} onChange={e => setLocation(e.target.value)}>
          <option value="">{tr('Все')}</option>
          {overview.locations.map(l => <option key={l} value={l}>{l}</option>)}
        </select>
      </label>
      <h2>{tr('Ожидают подтверждения')}</h2>
      {pending.length === 0 && <EmptyState icon="box" title={tr('Ожидающих передач нет')} />}
      {pending.map(h => (
        <ListRow key={h.id} title={tr('{x} · {x2}', { x: h.sender_name ?? tr('Администратор'), x2: gel(h.declared_total) })} sub={[day(h.created_at), h.comment]} onClick={() => { setOpenId(h.id); setActuals({}); setDecisionComment(''); setFormErr(null); }} />
      ))}
      <h2>{tr('Остатки по администраторам')}</h2>
      {overview.holders.length === 0 && <EmptyState icon="box" title={tr('Наличных на руках нет')} />}
      {overview.holders.map(h => (
        <ListRow key={h.user_id} title={h.name} sub={[tr('На руках {x}', { x: gel(h.unhanded) }), tr('В ожидании {x}', { x: gel(h.reserved) }), h.disputed_count > 0 ? tr('Спорных платежей: {disputed_count}', { disputed_count: h.disputed_count }) : null].filter((x): x is string => !!x)} />
      ))}
      <h2>{tr('Ответственный не определен')}</h2>
      {overview.unattributed.length === 0 && <p className="ks-muted">{tr('Таких платежей нет.')}</p>}
      {byPaidOn(overview.unattributed).map(u => {
        const active = assign?.type === u.type && assign.id === u.id;
        return (
          <div key={`${u.type}:${u.id}`}>
            <ListRow title={payerName(u)} sub={[`${day(u.paid_on)} · ${KIND[u.type] ?? ''}${u.location ? ` · ${u.location}` : ''}`]}
              end={<span className="ks-btns"><Pill tone="neutral">{gel(u.amount)}</Pill><button type="button" className="ks-btn secondary" disabled={busy} aria-expanded={active} onClick={e => {
                assignTrigger.current = e.currentTarget;
                setAssign(active ? null : { type: u.type, id: u.id }); setHolder(''); setReason(''); setFormErr(null);
              }}>{tr('Назначить')}</button></span>} />
            {active && (
              <section ref={assignPanel} tabIndex={-1} className="ks-card" style={{ marginBottom: 10, padding: 14 }} aria-label={tr('Назначить ответственного')}>
                {overview.admins.length ? (
                  <>
                    <label className="field">{tr('Ответственный')}
                      <select ref={assignSelect} value={holder} onChange={e => setHolder(e.target.value)}>
                        <option value="">{tr('Выберите')}</option>
                        {overview.admins.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </label>
                    <label className="field">{tr('Основание')}<input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} /></label>
                  </>
                ) : <p className="ks-muted" role="status">{tr('Нет администраторов, которым можно назначить платеж.')}</p>}
                {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
                <div className="ks-btns">
                  {!!overview.admins.length && <button type="button" className="ks-btn" disabled={busy || !holder || !reason.trim()}
                    onClick={() => void run(() => supabase.rpc('cash_handover_assign', { p_type: u.type, p_id: u.id, p_holder: holder, p_reason: reason.trim() }), () => setAssign(null))}>{tr('Назначить ответственного')}</button>}
                  <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setAssign(null); assignTrigger.current?.focus(); }}>{tr('Отмена')}</button>
                </div>
              </section>
            )}
          </div>
        );
      })}
      <h2>{tr('История передач')}</h2>
      {history.length === 0 && <p className="ks-muted">{tr('Решенных передач пока нет.')}</p>}
      {history.map(h => (
        <ListRow key={h.id} title={tr('{x} · {x2}', { x: h.sender_name ?? tr('Администратор'), x2: gel(h.declared_total) })}
          sub={[`${day(h.created_at)} · ${STATUS[h.status]}`, h.status === 'confirmed' ? tr('Подтверждено {x}', { x: gel(h.confirmed_total) }) : null, h.decision_comment].filter((x): x is string => !!x)} onClick={() => { setOpenId(h.id); setActuals({}); }} />
      ))}
      <Refunds bump={bump} onChanged={() => setBump(b => b + 1)} />
    </main>
  );
}
