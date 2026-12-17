import { useEffect, useRef, useState } from 'react';
import { fmtDate } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { clearOwnerRequestKey, ownerRequestKey } from '../lib/ownerRequestKey';
import { BackNav } from '../ui/nav';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { Loading } from './Message';
import { gel } from './MonthPayments';

// Передача собранных наличных владельцу (#719, этап 1). Условия: docs/acceptance/cash-handover-719-2026-12-12.md (Н1–Н14).
// Права решает сервер (0284): администратор видит свои платежи и передачи, владелец (Дима) подтверждает, отклоняет и назначает ответственного.
// Ошибка любого источника показывает ошибку и «Повторить», а не нулевой или неполный остаток (Н12).
interface BItem { type: string; id: string; player_name: string | null; kind: string | null; paid_on: string | null; amount: number; confirmed: number; reserved: number; available: number; disputed: boolean }
interface Balance { items: BItem[]; totals: { unhanded: number; reserved: number; available: number; disputed_count: number } }
interface HItem { id: string; type: string; source_id: string; declared: number; confirmed: number | null; player_name: string | null; paid_on: string | null; kind: string | null }
interface Handover { id: string; status: 'pending' | 'confirmed' | 'rejected' | 'cancelled'; comment: string | null; created_at: string | null; decided_at: string | null; decision_comment: string | null; sender_name: string | null; declared_total: number; confirmed_total: number; items: HItem[] }
interface Overview {
  holders: { user_id: string; name: string; unhanded: number; reserved: number; available: number; disputed_count: number }[];
  unattributed: { type: string; id: string; player_name: string | null; kind: string | null; paid_on: string | null; amount: number; location: string | null }[];
  locations: string[]; admins: { id: string; name: string }[];
}
type Data = { role: 'admin'; balance: Balance; list: Handover[] } | { role: 'owner'; overview: Overview; pending: Handover[]; all: Handover[] };

const STATUS: Record<Handover['status'], string> = { pending: 'Ожидает подтверждения', confirmed: 'Подтверждена', rejected: 'Отклонена', cancelled: 'Отменена' };
const ERR: [string, string][] = [
  ['amount exceeds available', 'Остаток изменился: обновите экран и выберите платежи заново.'],
  ['payment disputed', 'По платежу есть возврат или отмена: его нельзя передать.'],
  ['not your payment', 'Платеж не числится за вами: обновите экран.'],
  ['request id reused', 'Данные изменились после неудачной попытки. Проверьте список передач и повторите.'],
  ['not pending', 'Передача уже решена: обновите экран.'],
  ['actual exceeds declared', 'Получено не может быть больше заявленного.'],
  ['zero confirmation', 'Все суммы нулевые: отклоните передачу с комментарием.'],
  ['comment required', 'Укажите комментарий.'],
  ['reason required', 'Укажите основание (до 500 символов).'],
  ['already attributed', 'У платежа уже есть автор записи: назначение не нужно.'],
  ['already assigned', 'Ответственный уже назначен: обновите экран.'],
  ['bad holder', 'Ответственным может быть администратор клуба.'],
  ['not found', 'Запись не найдена: обновите экран.'],
  ['owner cannot hand over', 'Владелец не создает передачи.'],
  ['amount exceeds unfunded', 'Сумма больше невыданной части возврата: обновите экран.'],
  ['insufficient free balance', 'Недостаточно свободных наличных для этой выдачи.'],
  ['return not supported', 'Этот возврат нельзя выдать из наличных.'],
  ['already voided', 'Выдача уже отменена: обновите экран.'],
  ['obligation settled', 'Обязательство перед клубом уже погашено: отмена невозможна.'],
  ['bad amount', 'Сумма: больше нуля, не больше свободного остатка.'],
  ['network', 'Нет связи. Попробуйте еще раз.'],
];
const errText = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] ?? 'Не получилось. Попробуйте еще раз.';
const forbidden = (e: { message: string; code?: string }) => e.code === '42501' || /forbidden/i.test(e.message);
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const day = (x: string | null | undefined) => (x ? fmtDate(x.slice(0, 10)) : '—');
const KIND: Record<string, string> = { payments: 'Абонемент', camp_payments: 'Сбор', match_payments: 'Матч', tournament_payments: 'Событие', service_payments: 'Услуга' };
const KEY_SCOPE = 'cash_handover';
const DECIDE_SCOPE = 'cash_handover_decide';
const CANCEL_SCOPE = 'cash_handover_cancel';
const ISSUE_SCOPE = 'cash_refund_issue';
const VOID_SCOPE = 'cash_refund_void';

class Denied extends Error { constructor(readonly denied: boolean) { super('cash'); } }

async function call<T>(p: PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<T> {
  const r = await p;
  if (r.error) throw new Denied(forbidden(r.error));
  return r.data as T;
}

interface RReturn { type: string; id: string; player_name: string | null; amount: number; funded: number; unfunded: number; class: string; reason: string | null; paid_on: string | null }
interface RFunding { id: string; refund_type: string; refund_id: string; holder_kind: 'admin' | 'receiver'; holder_name: string | null; amount: number; status: 'issued' | 'voided'; comment: string | null; issued_at: string | null; void_reason: string | null }
interface Registry { free: number; open_obligation: number | null; returns: RReturn[]; fundings: RFunding[] }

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
      <h2>Возвраты</h2>
      <p role="alert" className="ks-muted">Не удалось загрузить возвраты.</p>
      <div className="ks-btns"><button type="button" className="ks-btn secondary" onClick={() => setLocal(x => x + 1)}>Повторить</button></div>
    </>
  );
  if (!reg) return <><h2>Возвраты</h2><p className="ks-muted">Загрузка…</p></>;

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
      <h2>Возвраты</h2>
      <p className="ks-muted" role="note">Возврат наличными выдается из наличных на руках. Платеж и возврат в учете остаются, доходом выдача не считается.</p>
      <ListRow title="Свободно для выдачи возвратов" end={<Pill tone="neutral">{gel(reg.free)}</Pill>} />
      {reg.open_obligation !== null && <ListRow title="Обязательство перед клубом" sub={['Выдано из ваших наличных сверх переданного клубу']} end={<Pill tone="neutral">{gel(reg.open_obligation)}</Pill>} />}
      {reg.returns.length === 0 && <p className="ks-muted">Возвратов, ждущих выдачи, нет.</p>}
      {reg.returns.map(r => {
        const name = r.player_name ?? 'Игрок';
        const fundable = r.class === 'A' && r.unfunded > 0;
        const sub = [`${day(r.paid_on)} · возврат ${gel(r.amount)}`, r.funded > 0 ? `Выдано ${gel(r.funded)}` : null, fundable ? `Осталось выдать ${gel(r.unfunded)}` : 'Нельзя выдать из наличных: решает владелец'].filter((x): x is string => !!x);
        return (
          <ListRow key={`${r.type}:${r.id}`} title={name} sub={sub}
            end={fundable ? <button type="button" className="ks-btn secondary" disabled={busy || reg.free <= 0} onClick={() => { setOpen(r); setAmount(String(Math.min(r.unfunded, reg.free))); setCom(''); setMsg(null); setVoiding(null); }}>Выдать</button> : undefined} />
        );
      })}
      {open && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{`Выдано, ₾: ${open.player_name ?? 'Игрок'}`}
            <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
            {badAmt && <span className="ks-muted" role="alert">Сумма: больше нуля и не больше {gel(max)}</span>}
          </label>
          <label className="field">Комментарий<input value={com} maxLength={500} onChange={e => setCom(e.target.value)} /></label>
          {msg && <p role="alert" className="ks-muted">{msg}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || badAmt} onClick={issue}>Подтвердить выдачу</button>
            <button type="button" className="ks-btn secondary" onClick={() => setOpen(null)}>Отмена</button>
          </div>
        </div>
      )}
      <h2>Выданные возвраты</h2>
      {issued.length === 0 && <p className="ks-muted">Выдач пока нет.</p>}
      {issued.map(f => (
        <ListRow key={f.id} title={`${day(f.issued_at)} · ${gel(f.amount)}`} sub={[f.holder_kind === 'receiver' ? `Из наличных владельца${f.holder_name ? `: ${f.holder_name}` : ''}` : 'Из наличных администратора', f.comment]}
          end={<button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setVoiding(f); setWhy(''); setMsg(null); setOpen(null); }}>Отменить выдачу</button>} />
      ))}
      {voiding && (
        <div style={{ marginTop: 8 }}>
          <label className="field">Основание отмены<input value={why} maxLength={500} onChange={e => setWhy(e.target.value)} /></label>
          {msg && <p role="alert" className="ks-muted">{msg}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !why.trim()} onClick={doVoid}>Отменить выдачу</button>
            <button type="button" className="ks-btn secondary" onClick={() => setVoiding(null)}>Закрыть</button>
          </div>
        </div>
      )}
      {!open && !voiding && msg && <p role="alert" className="ks-muted">{msg}</p>}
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
        if (e instanceof Denied && e.denied) setDenied(true); else setErr('Не удалось загрузить данные. Остатки не показаны, чтобы не принять неполные данные за верные.');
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

  if (denied) return <main className="page"><h1>Передача наличных</h1><p role="alert" className="ks-muted">Нет доступа к этому разделу.</p></main>;
  if (err) return (
    <main className="page">
      <h1>Передача наличных</h1>
      <p role="alert" className="ks-muted">{err}</p>
      <div className="ks-btns"><button type="button" className="ks-btn" onClick={() => setBump(b => b + 1)}>Повторить</button></div>
    </main>
  );
  if (!data) return <Loading title="Передача наличных" />;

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
        <h1>Передача наличных</h1>
        <p className="ks-muted" role="note">Передача идет непосредственно Диме и не считается доходом. Пока Дима не подтвердил, передача только резервирует сумму.</p>
        <ListRow title="На руках" sub={['Подтвержденный остаток по вашим платежам']} end={<Pill tone="neutral">{gel(balance.totals.unhanded)}</Pill>} />
        <ListRow title="В ожидании подтверждения" end={<Pill tone="neutral">{gel(balance.totals.reserved)}</Pill>} />
        <ListRow title="Можно передать" end={<Pill tone="neutral">{gel(balance.totals.available)}</Pill>} />
        <h2>Наличные платежи</h2>
        {balance.items.length === 0 && <EmptyState icon="box" title="Наличных на руках нет" />}
        {usable.length > 1 && <div className="ks-btns"><button type="button" className="ks-btn secondary" onClick={() => setSel(Object.fromEntries(usable.map(i => [`${i.type}:${i.id}`, String(i.available)])))}>Передать все</button></div>}
        {balance.items.map(i => {
          const k = `${i.type}:${i.id}`;
          const name = i.player_name ?? 'Игрок';
          const sub = [`${day(i.paid_on)} · ${KIND[i.type] ?? ''}`, i.disputed ? 'Есть возврат: проверьте с владельцем' : `Доступно ${gel(i.available)}`];
          if (i.disputed || i.available <= 0) return <ListRow key={k} title={name} sub={i.available <= 0 && !i.disputed ? [sub[0], 'Все в ожидании подтверждения'] : sub} end={<Pill tone="neutral">{gel(i.amount)}</Pill>} />;
          const on = k in sel;
          return (
            <div key={k}>
              <ListRow title={name} sub={sub} selected={on} onClick={() => toggle(i)} end={<Pill tone="neutral">{gel(i.amount)}</Pill>} />
              {on && (
                <label className="field">{`Сумма, ₾: ${name}`}
                  <input inputMode="decimal" value={sel[k]} onChange={e => setSel(s => ({ ...s, [k]: e.target.value }))} />
                  {bad(i) && <span className="ks-muted" role="alert">Сумма: больше нуля и не больше {gel(i.available)}</span>}
                </label>
              )}
            </div>
          );
        })}
        {chosen.length > 0 && (
          <>
            <label className="field">Комментарий<input value={comment} maxLength={500} onChange={e => setComment(e.target.value)} /></label>
            <p>Итого к передаче: {gel(total)}</p>
          </>
        )}
        {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
        <div className="ks-btns"><button type="button" className="ks-btn" disabled={busy || chosen.length === 0 || chosen.some(bad)} onClick={send}>Отправить Диме</button></div>
        <h2>Мои передачи</h2>
        {list.length === 0 && <EmptyState icon="box" title="Передач пока нет" />}
        {list.map(h => (
          <ListRow key={h.id} title={`${day(h.created_at)} · ${gel(h.declared_total)}`}
            sub={[STATUS[h.status], h.status === 'confirmed' ? `Подтверждено ${gel(h.confirmed_total)}` : null, h.decision_comment ? `Комментарий Димы: ${h.decision_comment}` : null].filter((x): x is string => !!x)}
            end={h.status === 'pending' ? <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { const a = { p_id: h.id }; void run(() => supabase.rpc('cash_handover_cancel', { ...a, p_request: ownerRequestKey(CANCEL_SCOPE, a) }), () => clearOwnerRequestKey(CANCEL_SCOPE)); }}>Отменить передачу</button> : undefined} />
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
        <h1>Передача от {open.sender_name ?? 'администратора'}</h1>
        <p className="ks-muted">{day(open.created_at)} · заявлено {gel(open.declared_total)}{open.comment ? ` · ${open.comment}` : ''}</p>
        {open.items.map(it => (
          <div key={it.id}>
            <ListRow title={it.player_name ?? 'Игрок'} sub={[`${day(it.paid_on)} · ${KIND[it.type] ?? ''}`, `Заявлено ${gel(it.declared)}`]} />
            <label className="field">{`Получено, ₾: ${it.player_name ?? 'Игрок'}`}
              <input inputMode="decimal" value={a(it)} onChange={e => setActuals(s => ({ ...s, [it.id]: e.target.value }))} />
              {badA(it) && <span className="ks-muted" role="alert">От нуля до {gel(it.declared)}</span>}
            </label>
          </div>
        ))}
        <p>Итого получено: {gel(sum)}</p>
        <label className="field">Комментарий<input value={decisionComment} maxLength={500} onChange={e => setDecisionComment(e.target.value)} /></label>
        {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
        <div className="ks-btns">
          <button type="button" className="ks-btn" disabled={busy || open.status !== 'pending' || open.items.some(badA) || sum <= 0}
            onClick={() => void run(() => supabase.rpc('cash_handover_decide', { p_id: open.id, p_confirm: true, p_actuals: open.items.map(it => ({ item_id: it.id, amount: num(a(it)) })), p_comment: decisionComment.trim() || null, p_request: decideKey(true) }), () => { clearOwnerRequestKey(DECIDE_SCOPE); close(); })}>Подтвердить получение</button>
          <button type="button" className="ks-btn secondary" disabled={busy || open.status !== 'pending' || !decisionComment.trim()}
            onClick={() => void run(() => supabase.rpc('cash_handover_decide', { p_id: open.id, p_confirm: false, p_actuals: null, p_comment: decisionComment.trim(), p_request: decideKey(false) }), () => { clearOwnerRequestKey(DECIDE_SCOPE); close(); })}>Отклонить</button>
        </div>
      </main>
    );
  }
  const history = all.filter(h => h.status !== 'pending');
  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px calc(88px + var(--ks-safe-b))' }}>
      <h1>Передача наличных</h1>
      <p className="ks-muted" role="note">Внутреннее движение денег: доходом не считается. Подтвердить получение можете только вы.</p>
      <label className="field">Локация
        <select value={location} onChange={e => setLocation(e.target.value)}>
          <option value="">Все</option>
          {overview.locations.map(l => <option key={l} value={l}>{l}</option>)}
        </select>
      </label>
      <h2>Ожидают подтверждения</h2>
      {pending.length === 0 && <EmptyState icon="box" title="Ожидающих передач нет" />}
      {pending.map(h => (
        <ListRow key={h.id} title={`${h.sender_name ?? 'Администратор'} · ${gel(h.declared_total)}`} sub={[day(h.created_at), h.comment]} onClick={() => { setOpenId(h.id); setActuals({}); setDecisionComment(''); setFormErr(null); }} />
      ))}
      <h2>Остатки по администраторам</h2>
      {overview.holders.length === 0 && <EmptyState icon="box" title="Наличных на руках нет" />}
      {overview.holders.map(h => (
        <ListRow key={h.user_id} title={h.name} sub={[`На руках ${gel(h.unhanded)}`, `В ожидании ${gel(h.reserved)}`, h.disputed_count > 0 ? `Спорных платежей: ${h.disputed_count}` : null].filter((x): x is string => !!x)} />
      ))}
      <h2>Ответственный не определен</h2>
      {overview.unattributed.length === 0 && <p className="ks-muted">Таких платежей нет.</p>}
      {overview.unattributed.map(u => (
        <ListRow key={`${u.type}:${u.id}`} title={u.player_name ?? 'Игрок'} sub={[`${day(u.paid_on)} · ${KIND[u.type] ?? ''}${u.location ? ` · ${u.location}` : ''}`]}
          end={<span className="ks-btns"><Pill tone="neutral">{gel(u.amount)}</Pill><button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setAssign({ type: u.type, id: u.id }); setHolder(''); setReason(''); setFormErr(null); }}>Назначить</button></span>} />
      ))}
      {assign && (
        <div style={{ marginTop: 8 }}>
          <label className="field">Ответственный
            <select value={holder} onChange={e => setHolder(e.target.value)}>
              <option value="">Выберите</option>
              {overview.admins.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label className="field">Основание<input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} /></label>
          {formErr && <p role="alert" className="ks-muted">{formErr}</p>}
          <div className="ks-btns">
            <button type="button" className="ks-btn" disabled={busy || !holder || !reason.trim()}
              onClick={() => void run(() => supabase.rpc('cash_handover_assign', { p_type: assign.type, p_id: assign.id, p_holder: holder, p_reason: reason.trim() }), () => setAssign(null))}>Назначить ответственного</button>
            <button type="button" className="ks-btn secondary" onClick={() => setAssign(null)}>Отмена</button>
          </div>
        </div>
      )}
      <h2>История передач</h2>
      {history.length === 0 && <p className="ks-muted">Решенных передач пока нет.</p>}
      {history.map(h => (
        <ListRow key={h.id} title={`${h.sender_name ?? 'Администратор'} · ${gel(h.declared_total)}`}
          sub={[`${day(h.created_at)} · ${STATUS[h.status]}`, h.status === 'confirmed' ? `Подтверждено ${gel(h.confirmed_total)}` : null, h.decision_comment].filter((x): x is string => !!x)} onClick={() => { setOpenId(h.id); setActuals({}); }} />
      ))}
      <Refunds bump={bump} onChanged={() => setBump(b => b + 1)} />
    </main>
  );
}
