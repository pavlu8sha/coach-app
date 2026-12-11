import { useEffect, useMemo, useState } from 'react';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { hasSubscription, today, errMsg } from '../lib/coach';
import { DEBT_START } from '../lib/debtSeason';
import { supabase } from '../lib/supabase';
import { addPayment, paymentError, DUPLICATE_PAYMENT_NOTE } from '../lib/paymentAdd';
import { EmptyState, ListRow, Pill } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import { closureFlags, useClosure, type ClosureKind } from '../ui/ClosureSheet';
import { Failure, Loading } from './Message';
import { useNavState } from '../nav';
import { useClubSettings } from '../lib/clubSettings';
import { nextMonthDueFor } from '../lib/nextMonth';

interface Row { group_name: string; player_id: string; full_name: string; tariff: number; paid: number; debt: number }
interface Disc { id: string; player_id: string; players: { full_name: string } | null }

const METHODS = ['Наличные', 'Перевод'];
const DEFAULT_TPL = 'Добрый день\nУ вас не оплачен абонемент за {месяц}';
const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ₾`;
const monthIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
const monthName = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString('ru', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
// С N-го числа (по умолчанию с 22-го) в списке и следующий месяц: он считается долгом, а не оплатой «вперед» (0230)
const monthsList = (withNext = false) => {
  const out: string[] = [];
  const now = new Date();
  for (let d = new Date(now.getFullYear(), now.getMonth() + (withNext ? 1 : 0), 1); monthIso(d) >= DEBT_START; d.setMonth(d.getMonth() - 1)) out.push(monthIso(d));
  return out;
};

// Для администратора: должники по абонементу за месяц, скидки и включение показа долга родителям (docs/DEBT_RULES.md).
// Месяц по умолчанию зависит от порога payments.nextMonthDay: пока настройки не загружены, экран не открываем (иначе при пороге не 22 мелькал бы декабрь).
export default function Debtors() {
  const settings = useClubSettings();
  if (!settings.loaded) return <Loading title="Должники" bar />;
  return <DebtorsView withNext={nextMonthDueFor(settings.values)} />;
}

function DebtorsView({ withNext }: { withNext: boolean }) {
  const months = useMemo(() => monthsList(withNext), [withNext]);
  const [month, setMonth] = useNavState('db.month', months[0] ?? DEBT_START);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [discs, setDiscs] = useState<Disc[]>([]);
  const [offs, setOffs] = useState<Disc[]>([]);
  const [clubId, setClubId] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [missing, setMissing] = useState<number | null>(null); // у скольких активных игроков нет строки абонемента за месяц (0128)
  const [busy, setBusy] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  const { askClosure, closureDialog } = useClosure();
  const [msg, setMsg] = useState<string | null>(null);
  const [gname, setGname] = useNavState('db.group', ''); // фильтр по группе (название, на диск не пишем)
  const [payKey, setPayKey] = useState<string | null>(null); // строка с открытой формой оплаты
  const [tpl, setTpl] = useState(() => { try { return localStorage.getItem('debtTpl') || DEFAULT_TPL; } catch { return DEFAULT_TPL; } });

  useEffect(() => {
    void (async () => {
      const d = await supabase.rpc('debtors', { m: month });
      if (d.error) return setError(d.error.message.includes('Could not find the function') ? 'Функция расчета долга еще не установлена в базе (миграция 0023).' : errMsg(d.error));
      const s = await supabase.from('subscriptions').select('id, player_id, players(full_name)').eq('month', month).eq('discount', true);
      if (s.error) return setError(errMsg(s.error));
      const mi = await supabase.rpc('subscription_month_missing', { m: month });
      setMissing(mi.error ? null : Number(mi.data ?? 0)); // до миграции 0128 счетчик просто не показываем
      const c = await supabase.from('clubs').select('id').limit(1);
      if (c.error) return setError(errMsg(c.error));
      const cid = ((c.data ?? []) as { id: string }[])[0]?.id ?? null;
      if (cid) {
        const st = await supabase.from('club_settings').select('value').eq('club_id', cid).eq('key', 'parent_debt_enabled').maybeSingle();
        if (st.error) return setError(errMsg(st.error));
        setEnabled((st.data as { value: string } | null)?.value === 'true');
      }
      const w = await supabase.from('subscriptions').select('id, player_id, players(full_name)').eq('month', month).eq('written_off', true);
      if (w.error) return setError(w.error.message.includes('written_off') ? 'Списание долга еще не установлено в базе (миграция 0032).' : errMsg(w.error));
      setOffs((w.data ?? []) as unknown as Disc[]);
      setClubId(cid);
      // как в «Оплатах за месяц»: в текущем и будущих месяцах группа берется из карточки игрока; переведенный в индивидуальные абонементом не должен
      let moved = new Set<string>();
      if (month >= monthIso(new Date())) {
        const g = await supabase.from('groups').select('id, name');
        const pl = await supabase.from('players').select('id, group_id').eq('status', 'active').limit(1000);
        if (g.error) return setError(errMsg(g.error));
        if (pl.error) return setError(errMsg(pl.error));
        const ind = new Set(((g.data ?? []) as { id: string; name: string }[]).filter(x => !hasSubscription(x.name)).map(x => x.id));
        moved = new Set(((pl.data ?? []) as { id: string; group_id: string | null }[]).filter(x => x.group_id && ind.has(x.group_id)).map(x => x.id));
      }
      setRows(((d.data ?? []) as Row[]).filter(r => !moved.has(r.player_id)).map(r => ({ ...r, tariff: Number(r.tariff), paid: Number(r.paid), debt: Number(r.debt) })));
      setDiscs((s.data ?? []) as unknown as Disc[]);
    })();
  }, [month, reload]);

  const setFlag = async (playerId: string, field: 'discount' | 'written_off', on: boolean) => {
    setBusy(playerId);
    setMsg(null);
    const r = await supabase.from('subscriptions').upsert({ player_id: playerId, month, [field]: on }, { onConflict: 'player_id,month' });
    setBusy(null);
    if (r.error) return setMsg(errMsg(r.error));
    setReload(n => n + 1);
  };
  const setDiscount = (playerId: string, on: boolean) => setFlag(playerId, 'discount', on);
  // Закрытие без оплаты: вид и причина обязательны (#260), деньги не записываются.
  const closeDebt = async (r: { player_id: string; full_name: string; debt: number }, defaultKind: ClosureKind) => {
    const a = await askClosure({ title: defaultKind === 'forgiven' ? 'Списать долг' : 'Закрыть без оплаты', lines: [['Игрок', r.full_name], ['Долг за месяц', gel(r.debt)], ['Месяц', monthName(month)]], defaultKind });
    if (!a) return;
    setBusy(r.player_id);
    setMsg(null);
    const res = await supabase.from('subscriptions').upsert({ player_id: r.player_id, month, ...closureFlags(a.kind), closed_kind: a.kind, closed_reason: a.reason }, { onConflict: 'player_id,month' });
    setBusy(null);
    if (res.error) return setMsg(errMsg(res.error));
    setReload(n => n + 1);
  };
  const writeOff = (r: { player_id: string; full_name: string; debt: number }) => closeDebt(r, 'forgiven');
  const changeTpl = (v: string) => { setTpl(v); try { localStorage.setItem('debtTpl', v); } catch { /* без сохранения шаблон работает на этом экране */ } };
  const textFor = (name: string) => tpl.replace(/\{месяц\}/g, monthName(month).split(' ')[0].toLowerCase()).replace(/\{имя\}/g, name);
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setMsg(`Скопировано: ${what}.`);
    } catch {
      setMsg('Не удалось скопировать: выделите текст вручную.');
    }
  };
  const createMonth = async () => {
    if (!(await ask({ title: 'Создать абонементы?', lines: [['Месяц', monthName(month)]], note: 'Строка абонемента появится у активных игроков, у которых ее еще нет. Уже созданные не изменятся.', confirmLabel: 'Создать' }))) return;
    setBusy('month');
    setMsg(null);
    const r = await supabase.rpc('create_subscription_month', { m: month });
    setBusy(null);
    if (r.error) return setMsg(r.error.message.includes('Could not find the function') ? 'Функция еще не установлена в базе (миграция 0032).' : r.error.message.includes('out of range') ? 'Для этого месяца абонементы создать нельзя.' : errMsg(r.error));
    setMsg(`Создано абонементов: ${r.data ?? 0}. Уже существующие не менялись.`);
    setReload(n => n + 1);
  };
  const toggleEnabled = async () => {
    if (!clubId) return;
    setBusy('flag');
    setMsg(null);
    const r = await supabase.from('club_settings').upsert({ club_id: clubId, key: 'parent_debt_enabled', scope: '', value: enabled ? 'false' : 'true' }, { onConflict: 'club_id,key,scope' });
    setBusy(null);
    if (r.error) return setMsg(errMsg(r.error));
    setEnabled(!enabled);
  };

  if (error) return <Failure title="Не удалось загрузить должников" text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!rows) return <Loading title="Должники" bar />;

  const allGroups = [...new Set(rows.map(r => r.group_name))];
  const shown = rows.filter(r => !gname || r.group_name === gname);
  const groups = [...new Set(shown.map(r => r.group_name))];
  const total = shown.reduce((s, r) => s + r.debt, 0);
  return (
    <main className="page">
      <h1>Должники</h1>
      <select className="ks-select" aria-label="Месяц" value={month} onChange={e => { setRows(null); setMonth(e.target.value); }}>
        {months.map(m => (
          <option key={m} value={m}>{monthName(m)}</option>
        ))}
      </select>
      <details className="ks-card ks-details" style={{ marginTop: 0, paddingTop: 0 }}>
        <summary>Показ родителям, абонементы на месяц, текст сообщения</summary>
      <div className="ks-card">
        <b>Показ долга родителям: {enabled ? 'включен' : 'выключен'}</b>
        <p className="ks-muted" style={{ margin: '6px 0 10px' }}>
          Включение откроет родителям рассчитанные долги. Перед включением проверьте в Coach App скидки, суммы и этот список должников: у детей со скидкой иначе покажется неверный долг.
        </p>
        <button type="button" className="ks-btn secondary" disabled={busy === 'flag' || enabled === null} onClick={() => void toggleEnabled()}>
          {enabled ? 'Выключить показ родителям' : 'Включить показ родителям'}
        </button>
      </div>
      <div className="ks-card">
        <b>Абонементы на {monthName(month).toLowerCase()}: подготовка к долгам</b>
        <p className="ks-muted" style={{ margin: '6px 0 10px' }}>
          Оплатить абонемент можно и без этой кнопки. Она нужна, чтобы по окончании месяца неплательщик остался в долге: прошлый месяц считается долгом только у игроков со строкой абонемента. Строки создаются сами 1-го числа каждого месяца; кнопка запасная (например, если игрока добавили посреди месяца). Повторное нажатие безопасно: уже созданное не меняется, дублей не будет.
        </p>
        {missing !== null && (
          <p className="ks-muted" style={{ margin: '0 0 10px' }}>
            {missing === 0 ? 'Все готово: у всех активных игроков строка за этот месяц уже есть.' : `Строки нет у ${missing} активных игроков: нажмите кнопку, чтобы создать.`}
          </p>
        )}
        <button type="button" className="ks-btn secondary" disabled={busy === 'month'} onClick={() => void createMonth()}>Создать абонементы на месяц</button>
      </div>
      {msg && <p className={/^(Создано|Скопировано|Платеж записан|Этот платеж уже был записан)/.test(msg) ? 'muted' : 'error'}>{msg}</p>}
      <div className="ks-card">
        <b>Текст сообщения родителям</b>
        <p className="ks-muted" style={{ margin: '6px 0' }}>{'{месяц}'} и {'{имя}'} подставятся сами. Шаблон запоминается на этом устройстве.</p>
        <ExpandableTextarea label="Текст сообщения" rows={3} value={tpl} onChange={changeTpl} />
        <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={() => void copy(textFor(''), 'текст сообщения')}>Скопировать текст</button>
      </div>
      </details>
      {allGroups.length > 1 && (
        <select className="ks-select" aria-label="Группа" value={gname} onChange={e => setGname(e.target.value)}>
          <option value="">Все группы</option>
          {allGroups.map(g => <option key={g} value={g}>{g}</option>)}
        </select>
      )}
      <p className="muted" style={{ margin: '4px 0 10px' }}>{shown.length > 0 ? `Должны: ${shown.length}, всего ${gel(total)}` : ''}</p>
      {shown.length === 0 ? (
        <EmptyState icon="users" title="Должников нет" text="За этот месяц у активных игроков нет неоплаченных абонементов." />
      ) : (
        groups.map(g => (
          <section key={g}>
            <h3>{g}</h3>
            {shown.filter(r => r.group_name === g).map(r => (
              <div className="ks-card" key={r.player_id}>
                <div className="ks-line">
                  <b style={{ overflowWrap: 'anywhere' }}>{r.full_name}</b>
                  <Pill tone="danger" dot>{gel(r.debt)}</Pill>
                </div>
                <div className="ks-muted" style={{ fontSize: 13 }}>Внесено {gel(r.paid)} из {gel(r.tariff)}</div>
                <button type="button" className="ks-btn" style={{ marginTop: 8 }} onClick={() => setPayKey(payKey === r.player_id ? null : r.player_id)}>{payKey === r.player_id ? 'Свернуть' : 'Принять оплату'}</button>
                {payKey === r.player_id && <PayInline playerId={r.player_id} month={month} debt={r.debt} onSaved={dup => { setPayKey(null); setMsg(dup ? DUPLICATE_PAYMENT_NOTE : 'Платеж записан.'); setRows(null); setReload(n => n + 1); }} />}
                <div className="ks-actions" style={{ flexWrap: 'wrap', marginTop: 8, marginBottom: 0 }}>
                <button type="button" className="ks-btn secondary sm" onClick={() => void copy(textFor(r.full_name), `сообщение для ${r.full_name}`)}>Скопировать сообщение</button>
                <button type="button" className="ks-btn secondary sm" disabled={busy === r.player_id} onClick={() => void closeDebt(r, 'discount')}>
                  Закрыть без оплаты
                </button>
                <button type="button" className="ks-btn secondary sm" disabled={busy === r.player_id} onClick={() => void writeOff(r)}>
                  Списать долг
                </button>
                </div>
              </div>
            ))}
          </section>
        ))
      )}
      {discs.length > 0 && (
        <>
          <h3>Со скидкой за месяц</h3>
          {discs.map(d => (
            <ListRow key={d.id} avatar={d.players?.full_name ?? '—'} title={d.players?.full_name ?? 'Игрок'} sub={['Если за месяц что-то внесено, долга нет']} end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} disabled={busy === d.player_id} onClick={() => void setDiscount(d.player_id, false)}>Снять</button>} />
          ))}
        </>
      )}
      {offs.length > 0 && (
        <>
          <h3>Долг списан</h3>
          {offs.map(d => (
            <ListRow key={d.id} avatar={d.players?.full_name ?? '—'} title={d.players?.full_name ?? 'Игрок'} sub={['Не показывается ни в списке, ни родителю']} end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} disabled={busy === d.player_id} onClick={() => void setFlag(d.player_id, 'written_off', false)}>Вернуть</button>} />
          ))}
        </>
      )}
      {dialog}
      {closureDialog}
    </main>
  );
}

// Платеж прямо из строки должника: сумма по умолчанию — долг (меньше — частичный, останется остаток); дата в выбранном месяце.
function PayInline({ playerId, month, debt, onSaved }: { playerId: string; month: string; debt: number; onSaved: (duplicate?: boolean) => void }) {
  const [amount, setAmount] = useState(String(debt));
  const [method, setMethod] = useState('');
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const num = Number(amount.replace(',', '.'));
  const nextMonth = () => { const [y, m] = month.split('-').map(Number); return monthIso(new Date(y, m, 1)); };
  const save = async () => {
    if (!method) return setErr('Выберите способ оплаты.');
    if (!Number.isFinite(num) || num <= 0 || num > 100000) return setErr('Введите сумму больше нуля.');
    if (date > today()) return setErr('Дата платежа не может быть в будущем.');
    setBusy(true);
    setErr(null);
    const r = await addPayment({ player_id: playerId, amount: num, paid_on: date, for_month: month, method });
    setBusy(false);
    if (r.error) return setErr(paymentError(r.error));
    onSaved(r.duplicate);
  };
  return (
    <div style={{ marginTop: 8 }}>
      <label className="field">Сумма, ₾ (меньше долга — частичный платеж, останется остаток)<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <div className="two">
        <label className="field">Дата<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></label>
        <label className="field">Способ<select value={method} onChange={e => setMethod(e.target.value)}><option value="">Выберите способ</option>{METHODS.map(m => <option key={m}>{m}</option>)}</select></label>
      </div>
      {err && <p className="error">{err}</p>}
      <button type="button" className="ks-btn" disabled={busy} onClick={() => void save()}>Записать платеж</button>
    </div>
  );
}
