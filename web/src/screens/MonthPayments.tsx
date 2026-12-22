import { useEffect, useMemo, useRef, useState } from 'react';
import { useGroupOrder } from '../lib/groupOrder';
import { groupHasSubscription, today, errMsg } from '../lib/coach';
import { settingNumber, settingNumberError, useClubSettings } from '../lib/clubSettings';
import { BAR_COLOR, payBarTone } from '../lib/seasonStats';
import { isMissingColumn, perVisitMonth, type PayMode } from '../lib/payMode';
import { DEBT_START } from '../lib/debtSeason';
import { supabase } from '../lib/supabase';
import { usePaymentIntakeBranch } from '../ui/PaymentIntakeBranch';
import { addPayment, paymentError, DUPLICATE_PAYMENT_NOTE } from '../lib/paymentAdd';
import { EmptyState, Pill, SearchInput, SwitchRow } from '../ui/components';
import { CLOSURE_LABELS, closureFlags, useClosure, type ClosureKind } from '../ui/ClosureSheet';
import { Failure, Loading } from './Message';
import { useNavState } from '../nav';
import { tr } from '../i18n';

interface Group { id: string; name: string; has_subscription?: boolean | null }
export interface Player { id: string; full_name: string }
interface Price { group_id: string | null; amount: number; valid_from: string; valid_to: string | null }
// Заглушка миграции 0100 для закрытий, сделанных до появления причины: настоящей причины нет, не показываем
const LEGACY_REASON = tr('до 02.11.2026');
export interface Sub { player_id: string; discount: boolean; written_off: boolean; closed_kind?: ClosureKind | null; closed_reason?: string | null }

// Сумма с пробелом между тысячами: «23 038 ₾».
export const gel = (n: number) => {
  const [whole, frac] = (Number.isInteger(n) ? String(n) : n.toFixed(2)).split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}${frac ? `.${frac}` : ''} ₾`;
};
const METHODS = [tr('Наличные'), tr('Перевод')];
export const monthIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
export const monthName = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString('ru', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const nextMonth = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  return monthIso(new Date(y, m, 1));
};
/** Цена абонемента на месяц: своя цена группы важнее общей, берется последняя из действующих (как tariff_for в базе). */
export function tariffFor(prices: Price[], group: string, month: string): number | null {
  const ok = prices.filter(p => p.valid_from <= month && (!p.valid_to || p.valid_to >= month) && (p.group_id === group || p.group_id === null));
  ok.sort((a, b) => Number(b.group_id !== null) - Number(a.group_id !== null) || b.valid_from.localeCompare(a.valid_from));
  return ok[0] ? Number(ok[0].amount) : null;
}

interface Pl extends Player { group_id: string }

/** Кто числится в списке месяца. Прошедший месяц: только игроки, у которых за него есть абонемент или платеж (в листе месяца есть строка у всех, кто платит или должен), иначе пришедший в октябре висел бы должником за сентябрь. Текущий и будущие месяцы: все активные. Если за прошедший месяц данных нет вовсе, показываем всех. */
export function inMonth<T extends { id: string }>(all: T[], month: string, current: string, withSub: Set<string>, withPay: Set<string>): T[] {
  if (month >= current || (!withSub.size && !withPay.size)) return all;
  return all.filter(p => withSub.has(p.id) || withPay.has(p.id));
}

// «Оплаты»: весь клуб за месяц — итоги плиткой, группы раскрываются списком игроков (как в старом приложении). Журнал платежей только добавляется.
export default function MonthPayments() {
  const { sortGroups } = useGroupOrder();
  const months = useMemo(() => {
    const out: string[] = [];
    const now = new Date();
    // следующий месяц тоже доступен: родители платят вперед
    for (let d = new Date(now.getFullYear(), now.getMonth() + 1, 1); monthIso(d) >= DEBT_START; d.setMonth(d.getMonth() - 1)) out.push(monthIso(d));
    return out;
  }, []);
  // Месяц, выбранный администратором, хранится в навигации (возвращается при «Назад» и смене вкладок).
  // Пока он не выбран, с заданного числа (по умолчанию с 22-го) экран открывается на следующем месяце.
  const [pickedMonth, setPickedMonth] = useNavState<string | null>('mp.month', null);
  const settings = useClubSettings();
  // Месяц по умолчанию считается сразу по настройке, без промежуточного кадра с текущим месяцем.
  const autoMonth = settings.loaded && new Date().getDate() >= settingNumber(settings.values, 'payments.nextMonthDay') ? nextMonth(monthIso(new Date())) : monthIso(new Date());
  const month = pickedMonth ?? autoMonth;
  const nextDayError = settingNumberError(settings.values, 'payments.nextMonthDay');
  // полоса оплаты группы красится по доле оплативших так же, как посещаемость в статистике (те же пороги клуба)
  const lowPct = settingNumber(settings.values, 'stats.lowPct');
  const highPct = settingNumber(settings.values, 'stats.highPct');
  const pctBad = Boolean(settingNumberError(settings.values, 'stats.lowPct') || settingNumberError(settings.values, 'stats.highPct')) || highPct < lowPct;
  const [groups, setGroups] = useState<Group[]>([]);
  const [prices, setPrices] = useState<Price[]>([]);
  const [players, setPlayers] = useState<Pl[] | null>(null);
  const [paid, setPaid] = useState<Map<string, number>>(new Map());
  const [subs, setSubs] = useState<Map<string, Sub>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [noMode, setNoMode] = useState(false); // режим оплаты («за визит») не загрузился: суммы долга не рассчитываются (#701)
  const [reload, setReload] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [openId, setOpenId] = useNavState<string | null>('mp.open', null);
  const [q, setQ] = useNavState('mp.q', ''); // поиск на диск не пишем: в нем могут быть имена детей
  const [onlyDebt, setOnlyDebt] = useNavState('mp.debt', false, { persist: { kind: 'bool' } });

  useEffect(() => {
    void (async () => {
      const g = await supabase.from('groups').select('id, name, has_subscription').order('name');
      const p = await supabase.from('prices').select('group_id, amount, valid_from, valid_to').eq('kind', 'subscription');
      if (g.error || p.error) return setError(errMsg((g.error ?? p.error)!));
      // группы без абонемента (признак has_subscription, а пока его нет — индивидуальные и вратарские по названию) платят за занятия
      const gs = ((g.data ?? []) as Group[]).filter(groupHasSubscription);
      setGroups(gs);
      setPrices(((p.data ?? []) as Price[]).map(x => ({ ...x, amount: Number(x.amount) })));
    })();
  }, []);

  useEffect(() => {
    if (!groups.length || !settings.loaded) return; // месяц по умолчанию зависит от настройки клуба: не грузим за месяц, который сразу сменится
    let alive = true; // ответ за прежний месяц не должен попасть под заголовок нового
    setPlayers(null);
    void (async () => {
      const pl = await supabase.from('players').select('id, full_name, group_id').eq('status', 'active').order('full_name').limit(1000);
      const pay = await supabase.from('payments').select('player_id, amount').eq('pay_month', month).limit(5000);
      const sb = await supabase.from('subscriptions').select('player_id, discount, written_off, group_id, closed_kind, closed_reason').eq('month', month).limit(5000);
      if (pl.error) return alive ? setError(errMsg(pl.error)) : undefined;
      if (pay.error) return alive ? setError(errMsg(pay.error)) : undefined;
      if (sb.error) return alive ? setError(errMsg(sb.error)) : undefined;
      const ok = new Set(groups.map(x => x.id));
      const m = new Map<string, number>();
      ((pay.data ?? []) as { player_id: string; amount: number }[]).forEach(x => m.set(x.player_id, (m.get(x.player_id) ?? 0) + Number(x.amount)));
      if (!alive) return;
      setPaid(m);
      setSubs(new Map(((sb.data ?? []) as Sub[]).map(x => [x.player_id, x])));
      const withSub = new Set(((sb.data ?? []) as Sub[]).map(x => x.player_id));
      const withPay = new Set([...m].filter(([, v]) => v > 0).map(([k]) => k));
      // деньги ушедших игроков остаются в итогах месяца: добираем неактивных, у которых за месяц есть платежи
      // группа игрока в месяце — из абонемента этого месяца (перешел в другую группу позже — в прошедших месяцах остается в прежней; текущий и будущие — по нынешней группе)
      const past = month < monthIso(new Date());
      const subGroup = new Map(((sb.data ?? []) as (Sub & { group_id: string | null })[]).filter(x => past && x.group_id).map(x => [x.player_id, x.group_id as string]));
      const inGroup = (x: Pl): Pl => ({ ...x, group_id: subGroup.get(x.id) ?? x.group_id });
      // 0200: игрок «Платит за визит» в этом месяце не в списке абонементов (оплата по визитам), если за месяц у него нет платежей; ошибка чтения колонок (нет миграции) = как раньше
      // 0229: после возврата на абонемент период «за визит» тоже учитывается (pay_mode_until); без миграции колонки нет — читаем только per_visit
      const pmA = await supabase.from('players').select('id, pay_mode, pay_mode_from').eq('pay_mode', 'per_visit').limit(1000);
      const pmB = await supabase.from('players').select('id, pay_mode, pay_mode_from, pay_mode_until').gt('pay_mode_until', '1900-01-01').limit(1000);
      // сбой чтения не равен «игроков за визит нет»: список остается, суммы долга не показываются (#701)
      const modeFailed = (!!pmA.error && !isMissingColumn(pmA.error)) || (!!pmB.error && !isMissingColumn(pmB.error));
      const pmRows = [...(pmA.error ? [] : (pmA.data ?? [])), ...(pmB.error ? [] : (pmB.data ?? []))] as (PayMode & { id: string })[];
      const perVisit = new Set(pmRows.filter(x => perVisitMonth(x, month) && (m.get(x.id) ?? 0) <= 0).map(x => x.id));
      const active = ((pl.data ?? []) as Pl[]).map(inGroup).filter(x => ok.has(x.group_id) && !perVisit.has(x.id));
      const have = new Set((pl.data ?? []).map((x: Pl) => x.id));
      const gone = [...withPay].filter(id => !have.has(id));
      let extra: Pl[] = [];
      if (gone.length) {
        const ex = await supabase.from('players').select('id, full_name, group_id').in('id', gone).limit(1000);
        if (ex.error) return alive ? setError(errMsg(ex.error)) : undefined;
        extra = ((ex.data ?? []) as Pl[]).map(inGroup).filter(x => ok.has(x.group_id));
      }
      if (!alive) return;
      setNoMode(modeFailed);
      setPlayers(inMonth([...active, ...extra].sort((a, b) => a.full_name.localeCompare(b.full_name)), month, monthIso(new Date()), withSub, withPay));
    })();
    return () => { alive = false; };
  }, [groups, month, reload, settings.loaded]);

  if (error) return <Failure title={tr('Не удалось загрузить оплаты')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const tariffOf = (p: Pl) => tariffFor(prices, p.group_id, month);
  const gotOf = (p: Pl) => paid.get(p.id) ?? 0;
  const done = (p: Pl) => {
    const s = subs.get(p.id);
    const t = tariffOf(p);
    return !!s?.written_off || !!s?.discount || (t !== null && gotOf(p) >= t);
  };
  const all = players ?? [];
  const onlyDebtNow = onlyDebt && !noMode; // при недостоверном расчете фильтр по долгу не применяется
  const total = all.reduce((s, p) => s + gotOf(p), 0);
  const expected = all.reduce((s, p) => s + (tariffOf(p) ?? 0), 0);
  const nPaid = all.filter(done).length;
  const needle = q.trim().toLowerCase();

  // Пока настройки не загружены и месяц не выбран вручную, выбор месяца не показываем: иначе мелькал бы текущий месяц, а затем следующий.
  if (!pickedMonth && !settings.loaded) return <Loading title={tr('Оплаты за месяц')} bar />;

  return (
    <main className="page">
      <h1>{tr('Оплаты за месяц')}</h1>
      {nextDayError && <p className="error">{tr('Настройка «С какого числа предлагать следующий месяц» недопустима: {nextDayError} Пока открыт текущий месяц.', { nextDayError })}</p>}
      <div className="ks-pair">
        <select className="ks-select" aria-label={tr('Месяц')} value={month} onChange={e => { setPlayers(null); setOpenId(null); setPickedMonth(e.target.value); }}>
          {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
        <SwitchRow id="md" label={tr('Только должники')} checked={onlyDebt} onChange={setOnlyDebt} />
      </div>
      <SearchInput value={q} onChange={setQ} placeholder={tr('Поиск по ФИ')} label={tr('Поиск по ФИ')} />
      {note && <p className="ks-muted" role="status">{tr(note)}</p>}
      {!players ? <Loading /> : (
        <>
          {noMode && (
            <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
              <b>{tr('Не рассчитано')}</b>
              <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Не удалось загрузить данные, необходимые для расчета задолженности. Сумма долга временно недоступна.')}</p>
              <button type="button" className="ks-btn secondary" onClick={() => { setPlayers(null); setReload(n => n + 1); }}>{tr('Повторить загрузку')}</button>
            </div>
          )}
          <div className="ks-tiles" style={{ margin: '12px 0' }}>
            <div className="ks-tile"><b>{tr('Внесено')}</b>{gel(total)}</div>
            <div className="ks-tile"><b>{tr('Ожидается по тарифам')}</b>{noMode ? tr('Не рассчитано') : gel(expected)}</div>
            <div className="ks-tile"><b>{tr('Оплатили')}</b>{noMode ? tr('Не рассчитано') : tr('{nPaid} из {allN}', { nPaid, allN: all.length })}</div>
            <div className="ks-tile"><b>{tr('Должников')}</b>{noMode ? tr('Не рассчитано') : all.length - nPaid}</div>
          </div>
          {sortGroups(groups).map(g => {
            const gp = all.filter(x => x.group_id === g.id);
            const shown = gp.filter(x => (!onlyDebtNow || !done(x)) && (!needle || x.full_name.toLowerCase().includes(needle)));
            if (!shown.length) return null;
            const gDone = gp.filter(done).length;
            const gTotal = gp.reduce((s, x) => s + gotOf(x), 0);
            const gExp = gp.reduce((s, x) => s + (tariffOf(x) ?? 0), 0);
            const gPct = gp.length ? Math.round((gDone * 100) / gp.length) : 0;
            const gTone = payBarTone(gPct, lowPct, highPct, noMode, pctBad);
            return (
              <details className="ks-group" key={g.id} open={onlyDebt || !!needle}>
                <summary>
                  <div className="ks-line"><b>{g.name}</b><span className="muted">{noMode ? tr('{n} игр.', { n: gp.length }) : tr('{a} из {b}', { a: gDone, b: gp.length })}</span></div>
                  <div className="ks-bar" aria-hidden="true" data-tone={gTone}><i style={{ width: `${gPct}%`, background: BAR_COLOR[gTone] }} /></div>
                  <p className="muted" style={{ fontSize: 13 }}>{noMode ? tr('внесено {x}', { x: gel(gTotal) }) : tr('внесено {x} из {y}', { x: gel(gTotal), y: gel(gExp) })}</p>
                </summary>
                {shown.map(p => (
                  <Row key={`${p.id}|${gotOf(p)}|${month}`} player={p} month={month} tariff={tariffOf(p)} got={gotOf(p)} sub={subs.get(p.id)} paidUp={done(p)} uncalc={noMode} open={openId === p.id} onOpen={() => setOpenId(openId === p.id ? null : p.id)} onSaved={n => { setNote(n ?? null); setOpenId(null); setReload(x => x + 1); }} />
                ))}
              </details>
            );
          })}
          {all.length > 0 && !all.some(x => (!onlyDebtNow || !done(x)) && (!needle || x.full_name.toLowerCase().includes(needle))) && (
            <EmptyState icon="users" title={tr('Ничего не найдено')} text={tr('Измените запрос или сбросьте фильтр.')} />
          )}
        </>
      )}
    </main>
  );
}

export function Row({ player, title, month, tariff, got, sub, paidUp, uncalc = false, advance = false, open, onOpen, onSaved }: { player: Player; title?: string; month: string; tariff: number | null; got: number; sub?: Sub; paidUp: boolean; uncalc?: boolean; advance?: boolean; open: boolean; onOpen: () => void; onSaved: (note?: string) => void }) {
  const intake = usePaymentIntakeBranch(open && !uncalc ? player.id : null);
  const [amount, setAmount] = useState(String(Math.max((tariff ?? 0) - got, 0) || ''));
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const num = Number(amount.replace(',', '.'));
  const { askClosure, closureDialog } = useClosure();
  const discount = async () => {
    const a = await askClosure({ title: tr('Закрыть месяц без оплаты'), lines: [[tr('Игрок'), player.full_name], [tr('Месяц'), monthName(month)]] });
    if (!a) return;
    setBusy(true);
    setErr(null);
    const r = await supabase.from('subscriptions').upsert({ player_id: player.id, month, ...closureFlags(a.kind), closed_kind: a.kind, closed_reason: a.reason }, { onConflict: 'player_id,month' });
    setBusy(false);
    if (r.error) return setErr(errMsg(r.error));
    onSaved();
  };
  const save = async () => {
    if (!method) return setErr(tr('Выберите способ оплаты.'));
    if (!amount.trim() || !Number.isFinite(num) || num === 0 || Math.abs(num) > 100000) return setErr(tr('Введите сумму (не ноль).'));
    if (date > today()) return setErr(tr('Дата платежа не может быть в будущем.'));
    const selected = await intake.resolve();
    if (!selected) return setErr(intake.problem);
    setBusy(true);
    setErr(null);
    const r = await addPayment({ player_id: player.id, amount: num, paid_on: date, for_month: month, method }, { branch: selected.branch });
    setBusy(false);
    if (r.error) return setErr(paymentError(r.error));
    onSaved(r.warning ?? (r.duplicate ? DUPLICATE_PAYMENT_NOTE : undefined));
  };
  return (
    <div className="ks-card">
      {/* имя и фамилия в одну строку; длинный бейдж («Скидка · внесено …») переносится внутри себя справа, а не сдвигает имя (#706, #1044) */}
      <div className="ks-line pin-end ks-pay-head">
        <b title={title ?? player.full_name}>{title ?? player.full_name}</b>
        <Pill tone={uncalc || (advance && !paidUp) ? 'neutral' : paidUp ? 'success' : 'danger'} dot>{sub?.written_off || sub?.discount ? `${CLOSURE_LABELS[sub.closed_kind ?? (sub.written_off ? 'forgiven' : 'discount')]}${got > 0 ? tr(' · внесено {x}', { x: gel(got) }) : ''}` : `${gel(got)}${tariff !== null && !uncalc ? tr(' из {x}', { x: gel(tariff) }) : ''}`}</Pill>
      </div>
      {(sub?.discount || sub?.written_off) && sub.closed_reason && sub.closed_reason !== LEGACY_REASON && <p className="ks-muted" style={{ fontSize: 13, margin: '4px 0 0' }}>{tr('Причина: {closed_reason}', { closed_reason: sub.closed_reason })}</p>}
      {uncalc && <p className="ks-muted" style={{ fontSize: 13, margin: '8px 0 0' }}>{tr('Режим оплаты не загружен: платеж и закрытие месяца недоступны, пока не выполнена повторная загрузка.')}</p>}
      {!uncalc && <button type="button" className={paidUp && !open ? 'ks-btn secondary sm' : 'ks-btn secondary'} style={{ marginTop: 8 }} onClick={onOpen}>{open ? tr('Свернуть') : tr('Внести платеж')}</button>}
      {!paidUp && !uncalc && (
        <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} onClick={() => void discount()}>{tr('Закрыть без оплаты')}</button>
      )}
      {open && !uncalc && (
        <div style={{ marginTop: 8 }}>
          <label className="field">{tr('Сумма, ₾ (минус — исправление)')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <div className="two">
            <label className="field">{tr('Дата')}<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></label>
            <label className="field">{tr('Способ')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option>{METHODS.map(m => <option key={m}>{m}</option>)}</select></label>
          </div>
          {intake.field}
          {err && <p className="error">{err}</p>}
          <button type="button" className="ks-btn" disabled={busy} onClick={() => void save()}>{tr('Записать платеж')}</button>
          <p className="ks-muted" style={{ fontSize: 13, marginTop: 6 }}>{tr('Запись нельзя изменить или удалить: ошибку исправляют записью с минусом.')}</p>
        </div>
      )}
      {closureDialog}
    </div>
  );
}
