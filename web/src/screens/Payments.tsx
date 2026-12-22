import { currencySign } from '../lib/currency';
import { watchLandscapePaymentSwipes } from '../lib/paymentLandscape';
import { useEffect, useRef, useState } from 'react';
import { loadMyChildren } from '../lib/myChildren';
import { loadPayMode, type PayMode } from '../lib/payMode';
import { supabase } from '../lib/supabase';
import { currentUserId } from '../lib/auth';
import { useNavStore } from '../nav';
import { EmptyState, Pill, SkeletonRows } from '../ui/components';
import PaymentInfo from './PaymentInfo';
import { errMsg } from '../lib/coach';
import { locale, tr } from '../i18n';

import ParentPaymentHistory from './ParentPaymentHistory';

interface Kid { id: string; name: string; months: { month: string; sum: number }[]; pay?: PayMode | null }
interface Debt { player_id: string; month: string; tariff: number; paid: number; debt: number }
// match, event, club_event: с 0292 (взносы матчей и событий, мероприятия клуба), подписи как в «Все долги»
interface Due { player_id: string; kind: 'eq' | 'ind' | 'extra' | 'visit' | 'own_visit' | 'camp' | 'match' | 'event' | 'club_event'; title: string; on_date: string | null; due: number; paid: number; debt: number; confirmed_paid?: number | null; historical_paid?: number | null; waived?: number | null }
interface PaymentSnapshot { userId: string; kids: Kid[]; debts: Debt[]; dues: Due[]; debtError: boolean }
const KIND_NAME: Record<Due['kind'], string> = { eq: tr('Экипировка'), ind: tr('Индивидуальные и вратарские'), extra: tr('Дополнительные тренировки'), visit: tr('Доп. посещения'), own_visit: tr('Оплата за визит'), camp: tr('Сборы'), match: tr('Взносы матчей'), event: tr('Взносы событий'), club_event: tr('Мероприятия') };
const TYPES_WITH_PAYMENT_STATUS = new Set<Due['kind']>(['ind', 'extra', 'visit', 'own_visit', 'match', 'event']);
const confirmedPaid = (d: Due) => TYPES_WITH_PAYMENT_STATUS.has(d.kind) ? Number(d.confirmed_paid ?? 0) : d.paid;
const historicalPaid = (d: Due) => Number(d.historical_paid ?? 0);
/** Закрыто без оплаты (#723, 0351): не деньги и не долг; до миграции колонки нет. */
const waivedSum = (d: Due) => Number(d.waived ?? 0);
const fmt = (iso: string | null) => (iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : '');

/** 1 визит, 2–4 визита, 5+ визитов. */
const visitsWord = (n: number) => tr('{n} {x}', { n, x: n % 10 === 1 && n % 100 !== 11 ? tr('визит') : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? tr('визита') : tr('визитов') });
/** Статус типа оплаты ребенка (0200, 0229); для ребенка на абонементе без периода строки нет. */
function payModeLine(pm: PayMode | null | undefined, today: string): string | null {
  if (!pm?.pay_mode_from) return null;
  const from = fmt(pm.pay_mode_from);
  const until = pm.pay_mode_until ?? null;
  if (pm.pay_mode === 'per_visit' && !until) return tr('Платит за визит с {from}', { from });
  if (until && until > today) return tr('Платит за визит до {x}, дальше абонемент', { x: fmt(until) });
  if (until) return tr('Платил за визит с {from} до {x}, дальше абонемент', { from, x: fmt(until) });
  return null;
}
const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`;
const monthName = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// Оплаты ребенка по месяцам (внесенные суммы) и долг по абонементу (docs/DEBT_RULES.md), если администратор включил его показ.
export default function Payments() {
  useEffect(watchLandscapePaymentSwipes, []);
  const [snapshot, setSnapshot] = useState<PaymentSnapshot | null>(null);
  const { kids, debts, dues, debtError } = snapshot ?? { kids: null, debts: [], dues: [], debtError: false };
  const [error, setError] = useState<string | null>(null);
  const [debtRetrying, setDebtRetrying] = useState(false);
  const debtRetryInFlight = useRef(false);
  const history = useRef<{ userId: string; monthsByChild: Map<string, Kid['months']> } | null>(null);
  const [reload, setReload] = useState(0);
  const navStore = useNavStore();
  // долг по экипировке: переход в «Профиль → Экипировка» (запись стека профиля, «Назад» возвращает в профиль)
  const openOrder = () => { navStore.push('profile', { screen: 'p.view', params: { v: 'equipment' } }); navStore.selectRoot('profile'); };

  const retryDebt = () => {
    if (debtRetryInFlight.current) return;
    debtRetryInFlight.current = true;
    setDebtRetrying(true);
    setReload(n => n + 1);
  };

  useEffect(() => {
    let live = true;
    const clearHistory = () => {
      history.current = null;
      setSnapshot(null);
    };
    const fail = (message: string) => {
      clearHistory();
      setError(message);
    };
    const load = async () => {
      const who = await currentUserId();
      if (!live) return;
      if (who.error !== undefined) return fail(who.error);
      const me = who.id;
      // An account change invalidates even an overlapping child ID; do not wait for link lookup.
      if (history.current && history.current.userId !== me) clearHistory();
      const links = await loadMyChildren();
      if (!live) return;
      if (links.error) return fail(errMsg(links.error));
      const list: Kid[] = (links.kids ?? []).map(k => ({ id: k.player_id, name: k.full_name, months: [] }));
      if (!list.length) {
        clearHistory();
        setSnapshot({ userId: me, kids: [], debts: [], dues: [], debtError: false });
        return;
      }

      const previous = history.current;
      const ids = new Set(list.map(k => k.id));
      // Повтор долга сохраняет видимую историю только для того же проверенного аккаунта и набора детей.
      const reused = debtRetryInFlight.current && previous?.userId === me && previous.monthsByChild.size === ids.size &&
        [...ids].every(id => previous.monthsByChild.has(id)) ? previous.monthsByChild : null;
      if (!reused) clearHistory();

      const [paymentResult, modeResult, debtResult, duesResult] = await Promise.allSettled([
        reused ? null : supabase.from('payments').select('player_id, amount, paid_on, pay_month').in('player_id', [...ids]).order('paid_on', { ascending: false }).limit(1000),
        Promise.allSettled(list.map(k => loadPayMode(k.id))),
        supabase.rpc('parent_debts'),
        supabase.rpc('parent_dues_with_payment_status'),
      ] as const);
      if (!live) return;

      if (paymentResult.status === 'rejected') return fail(errMsg(paymentResult.reason));
      const payment = paymentResult.value;
      if (payment?.error) return fail(errMsg(payment.error));
      const rows = (payment?.data ?? []) as { player_id: string; amount: number | string; paid_on: string; pay_month?: string | null }[];
      let payFailed = false;
      for (const [index, k] of list.entries()) {
        if (reused) {
          k.months = reused.get(k.id)!;
        } else {
          const byMonth = new Map<string, number>();
          for (const p of rows) {
            if (p.player_id !== k.id) continue;
            const month = p.pay_month ?? p.paid_on.slice(0, 7) + '-01';
            byMonth.set(month, (byMonth.get(month) ?? 0) + Number(p.amount));
          }
          k.months = [...byMonth.entries()].map(([month, sum]) => ({ month, sum })).sort((a, b) => (a.month < b.month ? 1 : -1));
        }
        const mode = modeResult.status === 'fulfilled' ? modeResult.value[index] : undefined;
        // Сбой чтения типа оплаты не означает, что оплаты за визит нет.
        if (mode?.status === 'fulfilled') k.pay = mode.value; else payFailed = true;
      }

      const d = debtResult.status === 'fulfilled' ? debtResult.value : null;
      const o = duesResult.status === 'fulfilled' ? duesResult.value : null;
      history.current = { userId: me, monthsByChild: new Map(list.map(k => [k.id, k.months])) };
      // Первый показ и повтор обновляют экран одним снимком, без промежуточных пустых сумм.
      setSnapshot({
        userId: me,
        kids: list,
        debts: d && !d.error ? ((d.data ?? []) as Debt[]).map(r => ({ ...r, tariff: Number(r.tariff), paid: Number(r.paid), debt: Number(r.debt) })).filter(r => r.debt > 0) : [],
        dues: o && !o.error ? ((o.data ?? []) as Due[]).map(x => ({ ...x, due: Number(x.due), paid: Number(x.paid), debt: Number(x.debt), waived: Number(x.waived ?? 0) })) : [],
        debtError: !d || !o || Boolean(d.error || o.error || payFailed),
      });
    };
    void load().catch(e => { if (live) fail(errMsg(e)); }).finally(() => {
      if (live && debtRetryInFlight.current) {
        debtRetryInFlight.current = false;
        setDebtRetrying(false);
      }
    });
    return () => { live = false; };
  }, [reload]);

  return (
    <main className="page ks-parent-payments">
      <h1>{tr('Оплата')}</h1>
      <PaymentInfo />
      {error ? (
        <EmptyState icon="alert" title={tr('Не удалось загрузить оплаты')} text={error} action={{ label: tr('Повторить'), run: () => { setError(null); setReload(n => n + 1); } }} />
      ) : !kids ? (
        <div role="status" aria-label={tr('Загрузка')}><SkeletonRows count={2} card /></div>
      ) : !kids.length ? (
        <p className="muted">{tr('Оплаты появятся, когда администратор подтвердит связь с ребенком.')}</p>
      ) : (
        <>
      {debtError && (
        <section className="ks-card" role="alert" aria-live="polite">
          <h2>{tr('Не удалось загрузить задолженность')}</h2>
          <p className="muted">{tr('История внесенных платежей показана ниже, но сведения о долгах могут быть неполными. Проверьте соединение и повторите загрузку.')}</p>
          <button type="button" className="ks-btn secondary" disabled={debtRetrying} aria-busy={debtRetrying} onClick={retryDebt}>
            {debtRetrying ? tr('Загрузка…') : tr('Повторить загрузку')}
          </button>
        </section>
      )}
      {kids.map(k => {
        const modeLine = payModeLine(k.pay, new Date().toLocaleDateString('en-CA'));
        // визиты за плату по месяцам занятия: число, начислено, внесено (parent_dues вида own_visit)
        const byMonth = new Map<string, { n: number; due: number; confirmed: number; historical: number; debt: number; waived: number }>();
        for (const d of dues) {
          if (d.player_id !== k.id || d.kind !== 'own_visit' || !d.on_date) continue;
          const m = d.on_date.slice(0, 7) + '-01';
          const cur = byMonth.get(m) ?? { n: 0, due: 0, confirmed: 0, historical: 0, debt: 0, waived: 0 };
          byMonth.set(m, { n: cur.n + 1, due: cur.due + d.due, confirmed: cur.confirmed + confirmedPaid(d), historical: cur.historical + historicalPaid(d), debt: cur.debt + d.debt, waived: cur.waived + waivedSum(d) });
        }
        const visitMonths = [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
        const otherDues = dues.filter(d => d.player_id === k.id && d.kind !== 'own_visit');
        const confirmed = otherDues.filter(d => confirmedPaid(d) > 0);
        // Группируем только для показа: одноименные записи сохраняем, визиты уже свернуты по месяцу.
        const historical = new Map<Due['kind'], { title: string; amount: number }[]>();
        const addMark = (kind: Due['kind'], title: string, amount: number) => {
          if (!(amount > 0)) return;
          const rows = historical.get(kind) ?? [];
          rows.push({ title, amount });
          historical.set(kind, rows);
        };
        for (const d of otherDues) addMark(d.kind, d.title, historicalPaid(d));
        for (const [m, v] of visitMonths) addMark('own_visit', tr('Визиты · {x}', { x: monthName(m) }), v.historical);
        const waivedDues = otherDues.filter(d => waivedSum(d) > 0);
        return (
        <section className="ks-card" key={JSON.stringify([snapshot?.userId, k.id])}>
          <h2>{k.name}</h2>
          {modeLine && <p className="muted">{modeLine}</p>}
          {(debts.some(d => d.player_id === k.id) || dues.some(d => d.player_id === k.id && d.debt > 0)) && (
            <div className="debt">
              <p>
                <strong>{tr('К оплате:')} {gel(debts.filter(d => d.player_id === k.id).reduce((s, d) => s + d.debt, 0) + dues.filter(d => d.player_id === k.id).reduce((s, d) => s + d.debt, 0))}</strong>
              </p>
              {debts.filter(d => d.player_id === k.id).map(d => (
                <div className="debt-row" key={d.month}>
                  <div className="ks-line">
                    <span>{monthName(d.month)}</span>
                    <b>{gel(d.debt)}</b>
                  </div>
                  <div className="debt-sub">{tr('внесено {x} из {x2}', { x: gel(d.paid), x2: gel(d.tariff) })}</div>
                </div>
              ))}
              {dues.filter(d => d.player_id === k.id && d.debt > 0).map((d, i) => (
                <div className="debt-row" key={d.kind + i}>
                  <div className="ks-line">
                    <span>{d.title}{d.on_date ? ` · ${fmt(d.on_date)}` : ''}</span>
                    <b>{gel(d.debt)}</b>
                  </div>
                  <div className="debt-sub">{tr('{x} · внесено {x2} из {x3}', { x: KIND_NAME[d.kind], x2: gel(confirmedPaid(d)), x3: gel(d.due) })}</div>
                  {d.kind === 'eq' && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={openOrder}>{tr('Открыть заказ')}</button>}
                </div>
              ))}
            </div>
          )}
          <ParentPaymentHistory player={k.id} name={k.name} />
          {(visitMonths.length > 0 || confirmed.length > 0 || waivedDues.length > 0 || k.months.length > 0 || historical.size > 0) && <details className="ks-history-summary">
            <summary className="ks-slot ks-disclosure"><b className="ks-slot-main">{tr('Сводка начислений')}</b></summary>
            <p className="muted">{tr('Итоги по начислениям, не отдельные платежи.')}</p>
            {visitMonths.map(([m, v]) => (
              <div className="ks-slot" key={`v${m}`}>
                <span className="ks-slot-main">{tr('Визиты · {x}', { x: monthName(m) })}<br /><span className="muted">{tr('{x}, начислено {x2}', { x: visitsWord(v.n), x2: gel(v.due) })}{v.waived > 0 ? tr(', закрыто без оплаты {x}', { x: gel(v.waived) }) : ''}</span></span>
                {(v.debt > 0 || (v.historical === 0 && v.waived === 0) || v.confirmed > 0) && <Pill tone={v.debt > 0 ? 'warning' : 'success'} dot>{v.debt === 0 ? gel(v.confirmed) : tr('{x} из {x2}', { x: Number.isInteger(v.confirmed) ? v.confirmed : v.confirmed.toFixed(2), x2: gel(v.due) })}</Pill>}
              </div>
            ))}
            {confirmed.length > 0 && (
              <div>
                <h3>{tr('Оплаты по другим видам')}</h3>
                {confirmed.map((d, i) => (
                  <div className="ks-slot" key={d.kind + i}>
                    <span>{d.title}{d.on_date ? ` · ${fmt(d.on_date)}` : ''}</span>
                    <Pill tone="success" dot>{gel(confirmedPaid(d))}</Pill>
                  </div>
                ))}
              </div>
            )}
            {waivedDues.length > 0 && (
              <div>
                <h3>{tr('Закрыто без оплаты')}</h3>
                {waivedDues.map((d, i) => (
                  <div className="ks-slot" key={d.kind + i}>
                    <span className="ks-slot-main">{d.title}{d.on_date ? ` · ${fmt(d.on_date)}` : ''}</span>
                    <Pill tone="success" dot>{tr('Закрыто без оплаты: {x}', { x: gel(waivedSum(d)) })}</Pill>
                  </div>
                ))}
              </div>
            )}
            {k.months.length > 0 && (
              <div>
                {k.months.map(m => (
                  <div className="ks-slot" key={m.month}>
                    <span>{tr('Абонемент · {x}', { x: monthName(m.month) })}</span>
                    <Pill tone="success" dot>{gel(m.sum)}</Pill>
                  </div>
                ))}
              </div>
            )}
            {historical.size > 0 && (
              <details className="ks-historical-marks">
                <summary className="ks-slot ks-disclosure"><b className="ks-slot-main">{tr('Исторические отметки')}</b></summary>
                <p className="muted">{tr('Это старые отметки об оплате, а не платежи. Эти суммы не входят в подтвержденные оплаты.')}</p>
                {Array.from(historical, ([kind, rows]) => (
                  <details key={kind}>
                    <summary className="ks-slot ks-disclosure"><b className="ks-slot-main">{KIND_NAME[kind] ?? tr('Прочее')}</b></summary>
                    {rows.map((row, i) => (
                      <div className="ks-slot" key={i}>
                        <span className="ks-slot-main">{row.title}</span>
                        <span className="ks-slot-end">{gel(row.amount)}</span>
                      </div>
                    ))}
                  </details>
                ))}
              </details>
            )}
          </details>}
        </section>
        );
      })}
        </>
      )}
      <p className="muted note">{tr('Показаны внесенные суммы по месяцам. Если что-то не сходится, напишите администратору клуба.')}</p>
    </main>
  );
}
