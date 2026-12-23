import { currencySign, maxAmount } from '../lib/currency';
import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { monthPaymentPages } from '../lib/monthPaymentPages';
import { tbilisiToday } from '../lib/campAttention';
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
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}${frac ? `.${frac}` : ''} ${currencySign()}`;
};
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

/** За месяц внесена вся цена: отметка «Скидка» тогда не нужна. */
export const paidInFull = (got: number, tariff: number | null) => tariff !== null && tariff > 0 && got >= tariff;

interface Pl extends Player { group_id: string }

/** Кто числится в списке месяца. Прошедший месяц: только игроки, у которых за него есть абонемент или платеж (в листе месяца есть строка у всех, кто платит или должен), иначе пришедший в октябре висел бы должником за сентябрь. Текущий и будущие месяцы: все активные. Если за прошедший месяц данных нет вовсе, показываем всех. */
export function inMonth<T extends { id: string }>(all: T[], month: string, current: string, withSub: Set<string>, withPay: Set<string>): T[] {
  if (month >= current || (!withSub.size && !withPay.size)) return all;
  return all.filter(p => withSub.has(p.id) || withPay.has(p.id));
}

// «Оплаты»: весь клуб за месяц — итоги плиткой, группы раскрываются списком игроков (как в старом приложении). Журнал платежей только добавляется.
export default function MonthPayments() {
  const { sortGroups } = useGroupOrder();
  const localDate = tbilisiToday();
  const currentMonth = localDate.slice(0, 7) + '-01';
  const months = useMemo(() => {
    const out: string[] = [];
    const now = new Date(currentMonth + 'T12:00:00');
    // следующий месяц тоже доступен: родители платят вперед
    for (let d = new Date(now.getFullYear(), now.getMonth() + 1, 1); monthIso(d) >= DEBT_START; d.setMonth(d.getMonth() - 1)) out.push(monthIso(d));
    return out;
  }, [currentMonth]);
  // Месяц, выбранный администратором, хранится в навигации (возвращается при «Назад» и смене вкладок).
  // Пока он не выбран, с заданного числа (по умолчанию с 22-го) экран открывается на следующем месяце.
  const [pickedMonth, setPickedMonth] = useNavState<string | null>('mp.month', null);
  const settings = useClubSettings();
  // Месяц по умолчанию считается сразу по настройке, без промежуточного кадра с текущим месяцем.
  const autoMonth = settings.loaded && Number(localDate.slice(-2)) >= settingNumber(settings.values, 'payments.nextMonthDay') ? nextMonth(currentMonth) : currentMonth;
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
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [noMode, setNoMode] = useState(false); // режим оплаты («за визит») не загрузился: суммы долга не рассчитываются (#701)
  const [reload, setReload] = useState(0);
  const requestKey = `${month}|${currentMonth}|${reload}`;
  const [note, setNote] = useState<string | null>(null);
  const [openId, setOpenId] = useNavState<string | null>('mp.open', null);
  const [q, setQ] = useNavState('mp.q', ''); // поиск на диск не пишем: в нем могут быть имена детей
  const [onlyDebt, setOnlyDebt] = useNavState('mp.debt', false, { persist: { kind: 'bool' } });

  useEffect(() => {
    if (!settings.loaded) return;
    let alive = true;
    setPlayers(null);
    setError(null);
    const activeRequest = () => alive;
    const exact = { count: 'exact' } as const;
    void (async () => {
      const [g, prices, pl, pay, sb] = await Promise.all([
        monthPaymentPages((a, b) => supabase.from('groups').select('id, name, has_subscription', exact)
          .order('name').order('id').range(a, b), activeRequest),
        monthPaymentPages((a, b) => supabase.from('prices').select('id, group_id, amount, valid_from, valid_to', exact)
          .eq('kind', 'subscription').order('id').range(a, b), activeRequest),
        monthPaymentPages((a, b) => supabase.from('players').select('id, full_name, group_id', exact)
          .eq('status', 'active').order('id').range(a, b), activeRequest),
        monthPaymentPages((a, b) => supabase.from('payments').select('id, player_id, amount', exact)
          .eq('pay_month', month).order('id').range(a, b), activeRequest),
        monthPaymentPages((a, b) => supabase.from('subscriptions').select('id, player_id, discount, written_off, group_id, closed_kind, closed_reason', exact)
          .eq('month', month).order('id').range(a, b), activeRequest),
      ]);
      if (!alive) return;
      const groups = (g as Group[]).filter(groupHasSubscription);
      const ok = new Set(groups.map(x => x.id));
      const m = new Map<string, number>();
      pay.forEach(x => m.set(x.player_id, (m.get(x.player_id) ?? 0) + Number(x.amount)));
      const withSub = new Set(sb.map(x => x.player_id));
      const withPay = new Set([...m].filter(([, v]) => v > 0).map(([k]) => k));
      // деньги ушедших игроков остаются в итогах месяца: добираем неактивных, у которых за месяц есть платежи
      // группа игрока в месяце — из абонемента этого месяца (перешел в другую группу позже — в прошедших месяцах остается в прежней; текущий и будущие — по нынешней группе)
      const past = month < currentMonth;
      const subGroup = new Map(sb.filter(x => past && x.group_id).map(x => [x.player_id, x.group_id as string]));
      const inGroup = (x: Pl): Pl => ({ ...x, group_id: subGroup.get(x.id) ?? x.group_id });
      // 0200: игрок «Платит за визит» в этом месяце не в списке абонементов (оплата по визитам), если за месяц у него нет платежей; ошибка чтения колонок (нет миграции) = как раньше
      // 0229: после возврата на абонемент период «за визит» тоже учитывается (pay_mode_until); без миграции колонки нет — читаем только per_visit
      let modeFailed = false;
      const modeError = () => { modeFailed = true; return []; };
      const legacyMode = <T extends { id: string }>(a: number, page: { data: T[] | null; error: { message?: string; code?: string } | null; count: number | null }) =>
        a === 0 && isMissingColumn(page.error) ? { data: [] as T[], error: null, count: 0 } : page;
      const pmA = await monthPaymentPages(async (a, b) => legacyMode(a, await supabase.from('players').select('id, pay_mode, pay_mode_from', exact)
        .eq('pay_mode', 'per_visit').order('id').range(a, b)), activeRequest).catch(modeError);
      const pmB = await monthPaymentPages(async (a, b) => legacyMode(a, await supabase.from('players').select('id, pay_mode, pay_mode_from, pay_mode_until', exact)
        .gt('pay_mode_until', '1900-01-01').order('id').range(a, b)), activeRequest).catch(modeError);
      const pmRows = [...pmA, ...pmB] as (PayMode & { id: string })[];
      const perVisit = new Set(pmRows.filter(x => perVisitMonth(x, month) && (m.get(x.id) ?? 0) <= 0).map(x => x.id));
      const active = pl.map(inGroup).filter(x => ok.has(x.group_id) && !perVisit.has(x.id));
      const have = new Set(pl.map((x: Pl) => x.id));
      const gone = [...withPay].filter(id => !have.has(id));
      // Ограничиваем длину URL со списком UUID, в том числе при массовом уходе игроков.
      const extra: Pl[] = [];
      for (let i = 0; i < gone.length; i += 80) {
        const ids = gone.slice(i, i + 80);
        const ex = await monthPaymentPages((a, b) => supabase.from('players').select('id, full_name, group_id', exact)
          .in('id', ids).order('id').range(a, b), activeRequest);
        if (ex.length !== ids.length || ex.some(x => !ids.includes(x.id))) throw new Error('incomplete report');
        extra.push(...ex.map(inGroup).filter(x => ok.has(x.group_id)));
      }
      if (!alive) return;
      setGroups(groups);
      setPrices(prices.map(x => ({ ...x, amount: Number(x.amount) })));
      setPaid(m);
      setSubs(new Map(sb.map(x => [x.player_id, x])));
      setNoMode(modeFailed);
      setLoadedKey(requestKey);
      setPlayers(inMonth([...active, ...extra].sort((a, b) => a.full_name.localeCompare(b.full_name)), month, currentMonth, withSub, withPay));
    })().catch(e => {
      if (!alive) return;
      alive = false;
      setError({ key: requestKey, text: errMsg(e) });
    });
    return () => { alive = false; };
  }, [month, currentMonth, reload, settings.loaded, requestKey]);

  if (error?.key === requestKey) return <Failure title={tr('Не удалось загрузить оплаты')} text={error.text} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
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
      {!players || loadedKey !== requestKey || !settings.loaded ? <Loading /> : (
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
                  <Row key={`${p.id}|${gotOf(p)}|${month}`} player={p} month={month} tariff={tariffOf(p)} got={gotOf(p)} sub={subs.get(p.id)} paidUp={done(p)} uncalc={noMode} open={openId === p.id} onOpen={() => setOpenId(openId === p.id ? null : p.id)} onSaved={n => { setPlayers(null); setNote(n ?? null); setOpenId(null); setReload(x => x + 1); }} />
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
    if (!amount.trim() || !Number.isFinite(num) || num === 0 || Math.abs(num) > maxAmount()) return setErr(tr('Введите сумму (не ноль).'));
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
  // Скидку оформили по прежней цене, а цена месяца снизилась до внесенного: месяц оплачен полностью, скидки нет (Б9)
  const staleDiscount = !uncalc && !!sub?.discount && !sub.written_off && (sub.closed_kind ?? 'discount') === 'discount' && paidInFull(got, tariff);
  const closure = sub && (sub.written_off || sub.discount) && !staleDiscount ? CLOSURE_LABELS[sub.closed_kind ?? (sub.written_off ? 'forgiven' : 'discount')] : null;
  return (
    <div className="ks-card">
      {/* имя и фамилия в одну строку; длинный бейдж («Оплачено вне приложения · …») переносится внутри себя справа, а не сдвигает имя (#706, #1044) */}
      <div className="ks-line pin-end ks-pay-head">
        <b title={title ?? player.full_name}>{title ?? player.full_name}</b>
        <Pill tone={uncalc || (advance && !paidUp) ? 'neutral' : paidUp ? 'success' : 'danger'} dot>{closure ? `${closure}${got > 0 ? ` · ${gel(got).replace(/ (\S+)$/, '\u00a0$1')}` : ''}` : `${gel(got)}${tariff !== null && !uncalc ? tr(' из {x}', { x: gel(tariff) }) : ''}`}</Pill>
      </div>
      {closure && sub?.closed_reason && sub.closed_reason !== LEGACY_REASON && <p className="ks-muted" style={{ fontSize: 13, margin: '4px 0 0' }}>{tr('Причина: {closed_reason}', { closed_reason: sub.closed_reason })}</p>}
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
            <label className="field">{tr('Способ')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option><PaymentMethodOptions /></select></label>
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
