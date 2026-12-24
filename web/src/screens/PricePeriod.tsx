import { currencySign, maxAmount } from '../lib/currency';
import { clubDay } from '../lib/clubTime';
import { useEffect, useState } from 'react';
import { canonicalLocation } from '../lib/branches';
import { supabase } from '../lib/supabase';
import { genericKnown, userError } from '../lib/userError';
import { useDirtyGuard } from '../nav';
import { BackNav } from '../ui/nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { Failure, Loading } from './Message';
import { lang, tr, trn } from '../i18n';

// Цена абонемента на период: несколько групп, месяцы «с» и «по», потом прежняя цена возвращается сама
// (0439, docs/PRICE_PERIOD_ACCEPTANCE.md). Режим экрана «Цены»: закрывается через BackNav. Права и пересчет решает база.
interface Group { id: string; name: string; location: string | null; has_subscription: boolean | null }
interface Price { id: string; group_id: string | null; kind: string; amount: number; valid_from: string; valid_to: string | null }
interface PreviewGroup { group_id: string; name: string; players: number; price: number | null; after: number | null; same: boolean; conflict: string | null }
interface Payer { name: string; group: string; month: string; paid: number; debt_now: number; debt_after: number; over: number }
interface Preview { groups: PreviewGroup[]; update: number; closed: number; manual: number; payers: Payer[] }
interface Result { groups: number; rows: number }
interface Period { key: string; ids: string[]; names: string[]; amount: number; from: string; to: string }

const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)}\u00a0${currencySign()}`;
const monthLabel = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString(lang() === 'en' ? 'en' : 'ru', { month: 'long', year: 'numeric' }).replace(/\sг\.$/, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const thisMonth = () => clubDay().slice(0, 7);
const rangeLabel = (from: string, to: string) => (from.slice(0, 7) === to.slice(0, 7) ? monthLabel(from) : `${monthLabel(from)} – ${monthLabel(to)}`);
const subs = (n: number) => trn(n, ['абонемент', 'абонемента', 'абонементов'], ['subscription', 'subscriptions']);
const playersWord = (n: number) => trn(n, ['игрок', 'игрока', 'игроков'], ['player', 'players']);
const hasSubscription = (g: Group) => g.has_subscription ?? g.name.toLowerCase() !== 'индивидуальные / вратарские';

const known = (m: string): string | null => {
  const conflict = m.match(/price period conflict: (.+)/);
  if (conflict) return tr('Внутри этого периода уже есть своя цена: {x}. Отмените ее или выберите другие месяцы.', { x: conflict[1] });
  if (m.includes('price period in the past')) return tr('Цену можно задать с текущего или будущего месяца: прошлые месяцы остаются по своей цене.');
  if (m.includes('invalid price period')) return tr('Проверьте месяцы: «по» не раньше «с», период не больше 12 месяцев.');
  if (m.includes('invalid price amount')) return tr('Цена — число от 0 до {n}.', { n: maxAmount() });
  if (m.includes('group has no subscription')) return tr('В одной из выбранных групп нет абонемента.');
  return genericKnown(m);
};
const errText = (e: unknown) => userError(e, known);

export default function PricePeriod({ onBack, onSaved }: { onBack: () => void; onSaved: () => void }) {
  const { ask, dialog: confirmDialog } = useConfirm();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [prices, setPrices] = useState<Price[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState(thisMonth());
  const [to, setTo] = useState(thisMonth());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    void (async () => {
      const [g, p] = await Promise.all([
        supabase.from('groups').select('id, name, location, has_subscription').order('name'),
        supabase.from('prices').select('id, group_id, kind, amount, valid_from, valid_to').order('valid_from', { ascending: false }),
      ]);
      if (off) return;
      const err = g.error ?? p.error;
      if (err) return setLoadError(errText(err));
      setGroups(((g.data ?? []) as Group[]).filter(hasSubscription));
      setPrices(((p.data ?? []) as Price[]).map(x => ({ ...x, amount: Number(x.amount) })));
    })();
    return () => { off = true; };
  }, [reload]);

  useDirtyGuard(!done && (picked.length > 0 || amount.trim() !== ''));

  const byLocation = new Map<string, Group[]>();
  for (const g of groups ?? []) {
    const key = g.location ? canonicalLocation(g.location) : tr('Без филиала');
    byLocation.set(key, [...(byLocation.get(key) ?? []), g]);
  }
  // Одна цена на одни месяцы у нескольких групп показывается одной карточкой
  const periods: Period[] = [];
  for (const p of prices) {
    if (p.kind !== 'subscription' || !p.group_id || !p.valid_to || p.valid_to.slice(0, 7) < thisMonth()) continue;
    const key = `${p.valid_from}|${p.valid_to}|${p.amount}`;
    const name = groups?.find(g => g.id === p.group_id)?.name ?? tr('группа');
    const one = periods.find(x => x.key === key);
    if (one) { one.ids.push(p.id); one.names.push(name); } else periods.push({ key, ids: [p.id], names: [name], amount: p.amount, from: p.valid_from, to: p.valid_to });
  }

  const num = Number(amount.replace(',', '.'));
  const args = () => ({ gids: picked, m_from: `${from}-01`, m_to: `${to}-01`, amt: Math.round(num * 100) / 100 });
  const toggle = (id: string) => { setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id])); setError(null); };
  const pickLocation = (list: Group[]) => {
    const ids = list.map(g => g.id);
    setPicked(p => (ids.every(i => p.includes(i)) ? p.filter(i => !ids.includes(i)) : [...new Set([...p, ...ids])]));
    setError(null);
  };

  const check = async () => {
    if (!picked.length) return setError(tr('Выберите хотя бы одну группу.'));
    if (!amount.trim() || !Number.isFinite(num) || num < 0 || num > maxAmount()) return setError(tr('Цена — число от 0 до {n}.', { n: maxAmount() }));
    if (!from || !to) return setError(tr('Укажите месяцы.'));
    if (from < thisMonth()) return setError(tr('Цену можно задать с текущего или будущего месяца: прошлые месяцы остаются по своей цене.'));
    if (to < from) return setError(tr('Конец периода раньше начала.'));
    setBusy(true);
    setError(null);
    const r = await supabase.rpc('price_period_preview', args());
    setBusy(false);
    if (r.error) return setError(errText(r.error));
    setPreview(r.data as Preview);
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await supabase.rpc('price_period_set', args());
    setBusy(false);
    if (r.error) return setError(errText(r.error));
    const s = r.data as Result;
    setDone(s.groups === 0
      ? tr('Эта цена уже была сохранена, ничего не изменилось.')
      : tr('Цена сохранена. Групп: {g}, пересчитано абонементов: {n}.', { g: s.groups, n: s.rows }));
    onSaved();
  };
  const cancel = async (p: Period) => {
    const started = p.from.slice(0, 7) < thisMonth();
    if (!(await ask({
      title: tr('Отменить цену на период?'),
      lines: [[tr('Группы'), p.names.join(', ')], [tr('Период'), rangeLabel(p.from, p.to)], [tr('Сумма'), gel(p.amount)]],
      note: (started ? tr('Прошлые месяцы останутся по этой цене, с текущего месяца вернется прежняя.') : tr('Вернется прежняя цена.')) + ' ' + tr('Абонементы без оплаты пересчитаются обратно, оплаченные не изменятся.'),
      confirmLabel: tr('Отменить цену'), cancelLabel: tr('Не отменять'), danger: true,
    }))) return;
    setBusy(true);
    setError(null);
    const r = await supabase.rpc('price_period_cancel', { ids: p.ids });
    setBusy(false);
    if (r.error) return setError(errText(r.error));
    setDone(tr('Цена на период отменена. Пересчитано абонементов: {n}.', { n: (r.data as Result).rows }));
    onSaved();
  };

  if (loadError) return <><BackNav onBack={onBack} /><Failure title={tr('Не удалось загрузить цены')} text={loadError} onRetry={() => { setLoadError(null); setReload(n => n + 1); }} /></>;
  if (!groups) return <><BackNav onBack={onBack} /><Loading title={tr('Цена на период')} /></>;

  if (done) {
    return (
      <main className="page">
        <BackNav onBack={onBack} />
        <h1>{tr('Цена на период')}</h1>
        <p className="ks-ok" role="status">{done}</p>
        <button type="button" className="ks-btn" onClick={onBack}>{tr('Готово')}</button>
      </main>
    );
  }

  if (preview) {
    const conflict = preview.groups.some(g => g.conflict);
    const allSame = preview.groups.every(g => g.same);
    const over = preview.payers.filter(p => p.over > 0).length;
    return (
      <main className="page">
        <BackNav onBack={() => { setPreview(null); setError(null); }} />
        <h1>{tr('Проверьте цену')}</h1>
        <div className="ks-card">
          <div className="ks-line"><b>{rangeLabel(from, to)}</b><b>{gel(args().amt)}</b></div>
          {preview.groups.map(g => (
            <p key={g.group_id} style={{ marginTop: 8 }}>
              <b>{g.name}</b>{`: ${g.players} ${playersWord(g.players)}. `}
              {g.same ? tr('Эта цена уже сохранена.')
                : g.conflict ? <span className="error">{tr('У группы уже есть своя цена ({x}): отмените ее или выберите другие месяцы.', { x: monthLabel(g.conflict) })}</span>
                : tr('Сейчас {a}, после периода {b}.', { a: g.price === null ? tr('не задана') : gel(Number(g.price)), b: g.after === null ? tr('не задана') : gel(Number(g.after)) })}
            </p>
          ))}
        </div>
        <div className="ks-card">
          <p>{tr('Пересчитается без оплаты: {n} {x}.', { n: preview.update, x: subs(preview.update) })}</p>
          {preview.closed > 0 && <p>{tr('Со скидкой или закрытые, не изменятся: {n}.', { n: preview.closed })}</p>}
          {preview.manual > 0 && <p>{tr('С ручной суммой, не изменятся: {n}. Долг в «Должниках» считается по новой цене группы.', { n: preview.manual })}</p>}
        </div>
        {preview.payers.length > 0 && (
          <div className="ks-card">
            <h2>{tr('Уже платили за эти месяцы: {n}', { n: preview.payers.length })}</h2>
            {over > 0 && <p>{tr('Внесли больше новой цены: {n}. Деньги сами не возвращаются и не переносятся.', { n: over })}</p>}
            {preview.payers.map(p => (
              <p key={`${p.name}|${p.group}|${p.month}`} style={{ marginTop: 8 }}>
                <b>{p.name}</b>{` · ${p.group}${from === to ? '' : ` · ${monthLabel(p.month)}`}. `}
                {tr('Внесено {x}', { x: gel(Number(p.paid)) })}
                {p.over > 0 ? ', ' + tr('сверх цены {x}', { x: gel(Number(p.over)) })
                  : Number(p.debt_now) !== Number(p.debt_after) ? ', ' + tr('долг был {a}, станет {b}', { a: gel(Number(p.debt_now)), b: gel(Number(p.debt_after)) })
                  : Number(p.debt_after) > 0 ? ', ' + tr('долг {x}', { x: gel(Number(p.debt_after)) }) : ''}
              </p>
            ))}
          </div>
        )}
        <p className="muted">{tr('Родителям сообщение не отправляется.')}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="ks-btns" style={{ display: 'grid', gap: 8 }}>
          <button type="button" className="ks-btn" disabled={busy || conflict || allSame} onClick={() => void save()}>{tr('Сохранить цену')}</button>
          <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => { setPreview(null); setError(null); }}>{tr('Изменить')}</button>
        </div>
      </main>
    );
  }

  return (
    <main className="page">
      <BackNav onBack={onBack} />
      <h1>{tr('Цена на период')}</h1>
      {periods.length > 0 && <h2 className="ks-sub">{tr('Сейчас заданы')}</h2>}
      {periods.map(p => (
        <div className="ks-card" key={p.key}>
          <div className="ks-line"><b>{rangeLabel(p.from, p.to)}</b><b>{gel(p.amount)}</b></div>
          <p className="muted">{p.names.join(', ')}</p>
          <button type="button" className="ks-link" disabled={busy} aria-label={tr('Отменить цену: {x}', { x: `${rangeLabel(p.from, p.to)}, ${gel(p.amount)}` })} onClick={() => void cancel(p)}>{tr('Отменить цену')}</button>
        </div>
      ))}
      {periods.length > 0 && <h2 className="ks-sub">{tr('Новая цена')}</h2>}
      <div className="ks-card">
        <p className="muted" style={{ marginBottom: 10 }}>{tr('Цена абонемента действует только в выбранные месяцы, потом прежняя вернется сама.')}</p>
        {[...byLocation.entries()].map(([loc, list]) => (
          <fieldset key={loc} style={{ border: 0, padding: 0, margin: '0 0 8px' }}>
            <legend><b>{loc}</b></legend>
            <button type="button" className="ks-link" onClick={() => pickLocation(list)}>{list.every(g => picked.includes(g.id)) ? tr('Снять выбор: {loc}', { loc }) : tr('Выбрать все: {loc}', { loc })}</button>
            {list.map(g => (
              <label className="ks-check" key={g.id}>
                <input type="checkbox" checked={picked.includes(g.id)} onChange={() => toggle(g.id)} />
                <span>{g.name}</span>
              </label>
            ))}
          </fieldset>
        ))}
        <label className="ks-field-label" htmlFor="pp-amount">{tr('Цена, ₾')}</label>
        <input id="pp-amount" className="ks-input" inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setError(null); }} placeholder={tr('Например: 100')} />
        <label className="ks-field-label" htmlFor="pp-from">{tr('С месяца')}</label>
        <input id="pp-from" className="ks-input" type="month" value={from} onChange={e => { const v = e.target.value; setFrom(v); if (to < v) setTo(v); setError(null); }} />
        <label className="ks-field-label" htmlFor="pp-to">{tr('По месяц включительно')}</label>
        <input id="pp-to" className="ks-input" type="month" value={to} onChange={e => { setTo(e.target.value); setError(null); }} />
        {error && <p className="error" role="alert">{error}</p>}
        <div style={{ height: 10 }} />
        <button type="button" className="ks-btn" disabled={busy} onClick={() => void check()}>{tr('Проверить')}</button>
      </div>
      {confirmDialog}
    </main>
  );
}
