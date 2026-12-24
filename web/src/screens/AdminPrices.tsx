import { currencySign, maxAmount } from '../lib/currency';
import { useGroupOrder } from '../lib/groupOrder';
import { useMemo, useEffect, useState } from 'react';
import { useDirtyGuard } from '../nav';
import { errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { Pill } from '../ui/components';
import { Failure, Loading } from './Message';
import { useConfirm } from '../ui/ConfirmSheet';
import { tr } from '../i18n';
import PricePeriod from './PricePeriod';

interface Price { id: string; group_id: string | null; kind: string; amount: number; valid_from: string; valid_to: string | null }
interface Group { id: string; name: string }

const KINDS: Record<string, string> = { subscription: tr('Абонемент'), individual: tr('Индивидуальное занятие') };
const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`;
const monthLabel = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString('ru', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const thisMonth = () => new Date().toLocaleDateString('en-CA').slice(0, 7);

// Для администратора: цены абонемента и индивидуального занятия по месяцам. Новая цена действует с выбранного месяца, прошлые
// месяцы остаются по своей цене (как в старом приложении): добавлять можно с текущего месяца, удалять только будущие.
export default function AdminPrices() {
  const { sortGroups } = useGroupOrder();
  const { ask, dialog: confirmDialog } = useConfirm();
  const [prices, setPrices] = useState<Price[] | null>(null);
  const [rawGroups, setGroups] = useState<Group[]>([]);
  const groups = useMemo(() => sortGroups(rawGroups), [rawGroups, sortGroups]);
  const [clubId, setClubId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [kind, setKind] = useState('subscription');
  const [group, setGroup] = useState('');
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState(thisMonth());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [period, setPeriod] = useState(false);

  useEffect(() => {
    void (async () => {
      const [p, g, c] = await Promise.all([
        supabase.from('prices').select('id, group_id, kind, amount, valid_from, valid_to').order('valid_from', { ascending: false }),
        supabase.from('groups').select('id, name').order('name'),
        supabase.from('clubs').select('id').limit(1),
      ]);
      const err = p.error ?? g.error ?? c.error;
      if (err) return setError(errMsg(err));
      setPrices(((p.data ?? []) as Price[]).map(x => ({ ...x, amount: Number(x.amount) })));
      setGroups((g.data ?? []) as Group[]);
      setClubId(((c.data ?? []) as { id: string }[])[0]?.id ?? null);
    })();
  }, [reload]);

  useDirtyGuard(amount.trim() !== '');
  const gname = (id: string | null) => (id ? groups.find(g => g.id === id)?.name ?? tr('группа') : tr('все группы'));
  const add = async () => {
    const num = Number(amount.replace(',', '.'));
    if (!amount.trim() || !Number.isFinite(num) || num < 0 || num > maxAmount()) return setMsg({ ok: false, text: tr('Цена — число от 0 до {n}.', { n: maxAmount() }) });
    if (from < thisMonth()) return setMsg({ ok: false, text: tr('Цену можно задать с текущего или будущего месяца: прошлые месяцы остаются по своей цене.') });
    const gid = kind === 'subscription' && group ? group : null;
    const validFrom = `${from}-01`;
    if ((prices ?? []).some(p => p.kind === kind && p.group_id === gid && p.valid_from === validFrom)) return setMsg({ ok: false, text: tr('Такая цена на этот месяц уже есть: удалите ее (если она будущая) и добавьте заново.') });
    if (!clubId) return setMsg({ ok: false, text: tr('Не найден клуб.') });
    setBusy(true);
    setMsg(null);
    const r = await supabase.from('prices').insert({ club_id: clubId, group_id: gid, kind, amount: Math.round(num * 100) / 100, valid_from: validFrom });
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: errMsg(r.error) });
    setAmount('');
    setMsg({ ok: true, text: tr('Цена добавлена.') });
    setReload(n => n + 1);
  };
  const remove = async (p: Price) => {
    if (!(await ask({ title: tr('Удалить цену?'), lines: [[tr('Сумма'), gel(p.amount)], [tr('Действует с'), monthLabel(p.valid_from)]], note: tr('Отменить нельзя.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    const r = await supabase.from('prices').delete().eq('id', p.id);
    if (r.error) return setMsg({ ok: false, text: errMsg(r.error) });
    setReload(n => n + 1);
  };

  if (period) return <PricePeriod onBack={() => setPeriod(false)} onSaved={() => setReload(n => n + 1)} />;
  if (error) return <Failure title={tr('Не удалось загрузить цены')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!prices) return <Loading title={tr('Цены')} />;

  return (
    <main className="page">
      <h1>{tr('Цены')}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>{tr('Цена действует с выбранного месяца; прошлые месяцы остаются по своей цене. Своя цена группы важнее общей. По ним считается долг в «Должниках» и у родителей.')}</p>
      <button type="button" className="ks-btn secondary" style={{ marginBottom: 12 }} onClick={() => setPeriod(true)}>{tr('Цена на период')}</button>
      <h2 className="ks-sub">{tr('Новая цена')}</h2>
      <div className="ks-card">
        <label className="ks-field-label" htmlFor="pr-kind">{tr('Что')}</label>
        <select id="pr-kind" className="ks-select" value={kind} onChange={e => setKind(e.target.value)}>
          {Object.entries(KINDS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        {kind === 'subscription' && (
          <>
            <label className="ks-field-label" htmlFor="pr-group">{tr('Группа')}</label>
            <select id="pr-group" className="ks-select" value={group} onChange={e => setGroup(e.target.value)}>
              <option value="">{tr('Все группы')}</option>
              {groups.map(g => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </>
        )}
        <label className="ks-field-label" htmlFor="pr-amount">{tr('Цена, ₾')}</label>
        <input id="pr-amount" className="ks-input" inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setMsg(null); }} placeholder={tr('Например: 170')} />
        <label className="ks-field-label" htmlFor="pr-from">{tr('С месяца')}</label>
        <input id="pr-from" className="ks-input" type="month" value={from} onChange={e => setFrom(e.target.value)} />
        {msg && <p className={msg.ok ? 'ks-ok' : 'error'}>{msg.text}</p>}
        <div style={{ height: 10 }} />
        <button type="button" className="ks-btn" disabled={busy} onClick={() => void add()}>{tr('Добавить цену')}</button>
      </div>

      <h2 className="ks-sub">{tr('Действующие и будущие цены')}</h2>
      {prices.map(p => {
        const future = p.valid_from.slice(0, 7) > thisMonth();
        return (
          <div className="ks-card" key={p.id}>
            <div className="ks-line">
              <b>{KINDS[p.kind] ?? p.kind}{p.kind === 'subscription' ? ` · ${gname(p.group_id)}` : ''}</b>
              <Pill tone="primary">{gel(p.amount)}</Pill>
            </div>
            <div className="ks-muted" style={{ fontSize: 13 }}>{tr('с {x}', { x: monthLabel(p.valid_from) })}{p.valid_to ? tr(' по {x}', { x: monthLabel(p.valid_to) }) : ''}{future ? tr(' · еще не действует') : ''}</div>
            {/* цену на период отменяет «Цена на период»: она возвращает и суммы абонементов, простое удаление их бы не вернуло */}
            {future && !(p.kind === 'subscription' && p.group_id && p.valid_to) && <button type="button" className="ks-back" onClick={() => void remove(p)}>{tr('Удалить будущую цену')}</button>}
          </div>
        );
      })}
      {confirmDialog}
    </main>
  );
}
