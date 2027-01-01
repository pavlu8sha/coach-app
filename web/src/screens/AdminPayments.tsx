import { currencySign, maxAmount } from '../lib/currency';
import { PAYMENT_CORRECTION } from '../lib/paymentMethods';
import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { useEffect, useState } from 'react';
import { today, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { PaymentIncomeBranch } from '../ui/PaymentIncomeBranch';
import { usePaymentIntakeBranch } from '../ui/PaymentIntakeBranch';
import { addPayment, paymentError, DUPLICATE_PAYMENT_NOTE } from '../lib/paymentAdd';
import { EmptyState, ListRow, Pill, SearchInput } from '../ui/components';
import { Failure, Loading } from './Message';
import { useConfirm } from '../ui/ConfirmSheet';
import { tr } from '../i18n';

interface Player { id: string; full_name: string; groups: { name: string } | null }
interface Pay { id: string; amount: number; paid_on: string; method: string | null }

const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`;
const fmt = (iso: string) => iso.split('-').reverse().join('.');
// ошибку исправляют записью с минусом («Исправление»). Расчет долга берет платежи по месяцу даты платежа.
export default function AdminPayments() {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Player[]>([]);
  const [open, setOpen] = useState<Player | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    let live = true; // ответ на прежний запрос не показываем
    const t = setTimeout(() => {
      void supabase.from('players').select('id, full_name, groups(name)').ilike('full_name', `%${q.trim()}%`).order('full_name').limit(15).then(r => {
        if (live && !r.error) setFound((r.data ?? []) as unknown as Player[]);
      });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  if (open) return <PlayerPayments player={open} onBack={() => setOpen(null)} />;
  return (
    <main className="page">
      <h1>{tr('Платежи')}</h1>
      <SearchInput label={tr('Найти игрока')} placeholder={tr('Фамилия или имя (от 2 букв)')} value={q} onChange={setQ} suggestions={found.map(f => f.full_name)} />
      <div style={{ height: 12 }} />
      {q.trim().length >= 2 && found.length === 0 ? (
        <EmptyState icon="search" title={tr('Никого не найдено')} text={tr('Проверьте написание.')} />
      ) : (
        found.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} sub={[p.groups?.name ?? tr('без группы')]} onClick={() => setOpen(p)} />)
      )}
    </main>
  );
}

function PlayerPayments({ player, onBack }: { player: Player; onBack: () => void }) {
  const intake = usePaymentIntakeBranch(player.id);
  const { ask, dialog: confirmDialog } = useConfirm();
  const [pays, setPays] = useState<Pay[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [undo, setUndo] = useState<Pay | null>(null);

  useEffect(() => {
    void (async () => {
      const r = await supabase.from('payments').select('id, amount, paid_on, method').eq('player_id', player.id).order('paid_on', { ascending: false }).limit(60);
      if (r.error) return setError(errMsg(r.error));
      setPays(((r.data ?? []) as Pay[]).map(p => ({ ...p, amount: Number(p.amount) })));
    })();
  }, [player.id, reload]);

  const num = Number(amount.replace(',', '.'));
  const problem = (): string | null => {
    if (!amount.trim() || !Number.isFinite(num) || num === 0) return tr('Введите сумму (не ноль).');
    if (Math.abs(num) > maxAmount()) return tr('Сумма слишком большая.');
    if (date > today()) return tr('Дата платежа не может быть в будущем.');
    if (!method) return tr('Выберите способ оплаты.');
    return null;
  };
  const askAdd = async () => {
    const p = problem();
    if (p) return setMsg({ ok: false, text: p });
    const selected = await intake.resolve();
    if (!selected) return setMsg({ ok: false, text: intake.problem });
    if (!(await ask({ title: tr('Записать платеж?'), lines: [[tr('Игрок'), player.full_name], [tr('Сумма'), gel(num)], [tr('Дата'), fmt(date)], [tr('Способ'), tr(method)], selected.detail], note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'), confirmLabel: tr('Записать платеж') }))) return;
    await add({ amount: num, paid_on: date, method }, selected.branch);
  };
  const add = async (row: { amount: number; paid_on: string; method: string }, branch?: string | null) => {
    setBusy(true);
    setMsg(null);
    const r = await addPayment({ player_id: player.id, amount: row.amount, paid_on: row.paid_on, method: row.method }, { branch });
    setBusy(false);
   
    setUndo(null);
    if (r.error) return setMsg({ ok: false, text: paymentError(r.error) });
    setAmount('');
    setMsg({ ok: true, text: r.warning ?? (r.duplicate ? tr(DUPLICATE_PAYMENT_NOTE) : tr('Платеж записан.')) });
    setReload(n => n + 1);
  };

  if (error) return <Failure title={tr('Не удалось загрузить платежи')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!pays) return <Loading />;
  const total = pays.reduce((s, p) => s + p.amount, 0);

  return (
    <main className="page">
      <button type="button" className="ks-back" onClick={onBack}>
        <span className="ks-chev back" aria-hidden="true" />
        {tr('Платежи')}
      </button>
      <h1 style={{ overflowWrap: 'anywhere' }}>{player.full_name}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>{player.groups?.name ?? tr('без группы')}{tr(' · в списке ниже: {x}', { x: gel(total) })}</p>

      <h3>{tr('Внести платеж')}</h3>
      <div className="ks-card">
        <label className="ks-label" htmlFor="pay-amount">{tr('Сумма, ₾ (минус — исправление)')}</label>
        <input id="pay-amount" className="ks-input" inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setMsg(null); }} placeholder={tr('Например: 165')} />
        <label className="ks-label" htmlFor="pay-date">{tr('Дата платежа')}</label>
        <input id="pay-date" className="ks-input" type="date" value={date} onChange={e => { setDate(e.target.value); }} />
        <label className="ks-label" htmlFor="pay-method">{tr('Способ')}</label>
        <select id="pay-method" className="ks-select" value={method} onChange={e => setMethod(e.target.value)}>
          <option value="">{tr('Выберите способ')}</option>
          <PaymentMethodOptions />
        </select>
        {intake.field}
        {date && <PaymentIncomeBranch playerId={player.id} kind="sub" target={`${date.slice(0, 7)}-01`} paidOn={date} />}
        {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
        <button type="button" className="ks-btn" onClick={() => void askAdd()}>{tr('Внести платеж')}</button>
      </div>

      <h3>{tr('Платежи игрока')}</h3>
      {pays.length === 0 ? (
        <p className="muted">{tr('Платежей пока нет.')}</p>
      ) : (
        pays.map(p => (
          <div className="ks-card" key={p.id}>
            <div className="ks-line">
              <span>{fmt(p.paid_on)}{p.method ? ` · ${tr(p.method)}` : ''}</span>
              <Pill tone={p.amount < 0 ? 'danger' : 'success'}>{gel(p.amount)}</Pill>
            </div>
            {undo?.id === p.id ? (
              <div style={{ marginTop: 8 }}>
                <p style={{ marginBottom: 8 }}>{tr('Записать исправление {x} (отменить этот платеж)?', { x: gel(-p.amount) })}</p>
                <button type="button" className="ks-btn" disabled={busy} onClick={() => void add({ amount: -p.amount, paid_on: p.paid_on, method: PAYMENT_CORRECTION })}>{tr('Записать исправление')}</button>
                <div style={{ height: 8 }} />
                <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => setUndo(null)}>{tr('Не нужно')}</button>
              </div>
            ) : (
              <button type="button" className="ks-back" onClick={() => setUndo(p)}>{tr('Исправить (записать с минусом)')}</button>
            )}
          </div>
        ))
      )}
      {confirmDialog}
    </main>
  );
}
