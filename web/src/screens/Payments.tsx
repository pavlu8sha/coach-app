import { useEffect, useState, type ReactNode } from 'react';
import { loadMyChildren } from '../lib/myChildren';
import { loadPayMode, type PayMode } from '../lib/payMode';
import { supabase } from '../lib/supabase';
import { currentUserId } from '../lib/auth';
import { useNavStore } from '../nav';
import { EmptyState, Pill, SkeletonRows } from '../ui/components';
import PaymentInfo from './PaymentInfo';
import { errMsg } from '../lib/coach';
import { locale, tr, trn } from '../i18n';

interface Kid { id: string; name: string; months: { month: string; sum: number }[]; pay?: PayMode | null }
interface Debt { player_id: string; month: string; tariff: number; paid: number; debt: number }
// match, event, club_event: с 0292 (взносы матчей и событий, мероприятия клуба), подписи как в «Все долги»
interface Due { player_id: string; kind: 'eq' | 'ind' | 'extra' | 'visit' | 'own_visit' | 'camp' | 'match' | 'event' | 'club_event'; title: string; on_date: string | null; due: number; paid: number; debt: number; confirmed_paid?: number | null; historical_paid?: number | null }
const KIND_NAME: Record<Due['kind'], string> = { eq: tr('Экипировка'), ind: tr('Индивидуальные и вратарские'), extra: tr('Дополнительные тренировки'), visit: tr('Доп. посещения'), own_visit: tr('Оплата за визит'), camp: tr('Сборы'), match: tr('Взносы матчей'), event: tr('Взносы событий'), club_event: tr('Мероприятия') };
const TYPES_WITH_PAYMENT_STATUS = new Set<Due['kind']>(['ind', 'extra', 'visit', 'own_visit', 'match', 'event']);
const confirmedPaid = (d: Due) => TYPES_WITH_PAYMENT_STATUS.has(d.kind) ? Number(d.confirmed_paid ?? 0) : d.paid;
const historicalPaid = (d: Due) => Number(d.historical_paid ?? 0);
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
const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ₾`;
const monthName = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const HISTORY_GROUPS = [
  ['subscription', 'Абонементы'], ['individual', 'Индивидуальные тренировки'], ['goalkeeper', 'Вратарские тренировки'],
  ['ind', 'Индивидуальные и вратарские'], ['extra', 'Дополнительные тренировки'], ['match', 'Матчи'],
  ['event', 'Турниры'], ['camp', 'Сборы'], ['club_event', 'Мероприятия'], ['eq', 'Экипировка'],
  ['visit', 'Доп. посещения'], ['own_visit', 'Оплата за визит'],
] as const;
type HistoryKind = typeof HISTORY_GROUPS[number][0];
type HistoryRow = { key: string; date: string | null; amount: number; label: ReactNode; badge?: ReactNode };

function paymentGroup(d: Due): HistoryKind {
  // RPC различает индивидуальное и вратарское занятие фиксированным заголовком.
  if (d.kind === 'ind' && d.title === 'Вратарская тренировка') return 'goalkeeper';
  if (d.kind === 'ind' && d.title === 'Индивидуальная тренировка') return 'individual';
  return d.kind;
}

// Оплаты ребенка по месяцам (внесенные суммы) и долг по абонементу (docs/DEBT_RULES.md), если администратор включил его показ.
export default function Payments() {
  const [kids, setKids] = useState<Kid[] | null>(null);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [dues, setDues] = useState<Due[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [debtError, setDebtError] = useState(false);
  const [reload, setReload] = useState(0);
  const navStore = useNavStore();
  // долг по экипировке: переход в «Профиль → Экипировка» (запись стека профиля, «Назад» возвращает в профиль)
  const openOrder = () => { navStore.push('profile', { screen: 'p.view', params: { v: 'equipment' } }); navStore.selectRoot('profile'); };

  useEffect(() => {
    setDebtError(false);
    setDebts([]);
    setDues([]);
    void (async () => {
      const who = await currentUserId();
      if (who.error !== undefined) return setError(who.error);
      const me = who.id;
      const links = await loadMyChildren();
      if (links.error) return setError(errMsg(links.error));
      const list: Kid[] = (links.kids ?? []).map(k => ({ id: k.player_id, name: k.full_name, months: [] }));
      if (list.length) {
        const pay = await supabase.from('payments').select('player_id, amount, paid_on, pay_month').in('player_id', list.map(k => k.id)).order('paid_on', { ascending: false }).limit(1000);
        if (pay.error) return setError(errMsg(pay.error));
        for (const k of list) {
          const byMonth = new Map<string, number>();
          for (const p of (pay.data ?? []) as { player_id: string; amount: number | string; paid_on: string; pay_month?: string | null }[]) {
            if (p.player_id !== k.id) continue;
            const month = p.pay_month ?? p.paid_on.slice(0, 7) + '-01';
            byMonth.set(month, (byMonth.get(month) ?? 0) + Number(p.amount));
          }
          k.months = [...byMonth.entries()].map(([month, sum]) => ({ month, sum })).sort((a, b) => (a.month < b.month ? 1 : -1));
        }
      }
      // Тип оплаты ребенка: сбой чтения не должен выглядеть как «оплаты за визит нет»
      let payFailed = false;
      for (const k of list) {
        try { k.pay = await loadPayMode(k.id); } catch { payFailed = true; }
      }
      setKids(list);
      // Долги загружаются отдельно от истории платежей. Ошибка не должна выглядеть как отсутствие задолженности.
      const d = await supabase.rpc('parent_debts');
      const o = await supabase.rpc('parent_dues_with_payment_status');
      if (!o.error) setDues(((o.data ?? []) as Due[]).map(x => ({ ...x, due: Number(x.due), paid: Number(x.paid), debt: Number(x.debt) })));
      if (!d.error) setDebts(((d.data ?? []) as Debt[]).map(r => ({ ...r, tariff: Number(r.tariff), paid: Number(r.paid), debt: Number(r.debt) })).filter(r => r.debt > 0));
      if (d.error || o.error || payFailed) setDebtError(true);
    })();
  }, [reload]);

  return (
    <main className="page">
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
          <button type="button" onClick={() => { setError(null); setReload(n => n + 1); }}>{tr('Повторить загрузку')}</button>
        </section>
      )}
      {kids.map(k => {
        const modeLine = payModeLine(k.pay, new Date().toLocaleDateString('en-CA'));
        // визиты за плату по месяцам занятия: число, начислено, внесено (parent_dues вида own_visit)
        const byMonth = new Map<string, { n: number; due: number; confirmed: number; historical: number; debt: number }>();
        for (const d of dues) {
          if (d.player_id !== k.id || d.kind !== 'own_visit' || !d.on_date) continue;
          const m = d.on_date.slice(0, 7) + '-01';
          const cur = byMonth.get(m) ?? { n: 0, due: 0, confirmed: 0, historical: 0, debt: 0 };
          byMonth.set(m, { n: cur.n + 1, due: cur.due + d.due, confirmed: cur.confirmed + confirmedPaid(d), historical: cur.historical + historicalPaid(d), debt: cur.debt + d.debt });
        }
        const visitMonths = [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
        const historicalRows = dues.filter(d => d.player_id === k.id && d.kind !== 'own_visit' && historicalPaid(d) > 0)
          .map((d, i) => ({ key: 'due' + i, title: d.title, date: d.on_date, amount: historicalPaid(d) }));
        for (const [month, visit] of visitMonths) {
          if (visit.historical > 0) historicalRows.push({ key: month, title: tr('Визиты · {x}', { x: monthName(month) }), date: null, amount: visit.historical });
        }
        const history = new Map<HistoryKind, HistoryRow[]>();
        const addRow = (kind: HistoryKind, row: HistoryRow) => {
          const rows = history.get(kind) ?? [];
          rows.push(row);
          history.set(kind, rows);
        };
        k.months.forEach(m => addRow('subscription', {
          key: m.month, date: m.month, amount: m.sum, label: tr('Абонемент · {x}', { x: monthName(m.month) }),
        }));
        dues.forEach((d, i) => {
          if (d.player_id !== k.id || confirmedPaid(d) <= 0 || d.kind === 'own_visit') return;
          addRow(paymentGroup(d), {
            key: String(i), date: d.on_date, amount: confirmedPaid(d), label: d.title + (d.on_date ? ` · ${fmt(d.on_date)}` : ''),
          });
        });
        const visitRows: HistoryRow[] = visitMonths.map(([m, v]) => ({
          key: m, date: m, amount: v.confirmed,
          label: <>{tr('Визиты · {x}', { x: monthName(m) })}<br /><span className="muted">{tr('{x}, начислено {x2}', { x: visitsWord(v.n), x2: gel(v.due) })}</span></>,
          badge: <Pill tone={v.debt === 0 ? 'success' : 'warning'} dot>{v.debt === 0 ? gel(v.confirmed) : tr('{x} из {x2}', { x: Number.isInteger(v.confirmed) ? v.confirmed : v.confirmed.toFixed(2), x2: gel(v.due) })}</Pill>,
        }));
        visitRows.filter(row => row.amount > 0).forEach(row => addRow('own_visit', row));
        const renderHistoryRow = (row: HistoryRow) => (
          <div className="ks-slot" key={row.key}>
            <span className="ks-slot-main">{row.label}</span>
            {row.badge ?? <Pill tone="success" dot>{gel(row.amount)}</Pill>}
          </div>
        );
        return (
        <section className="ks-card" key={k.id}>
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
          {visitRows.filter((row, i) => row.amount <= 0 && (visitMonths[i][1].debt > 0 || visitMonths[i][1].historical === 0)).map(renderHistoryRow)}
          {history.size ? (
            <div>
              <h3>{tr('Оплачено')}</h3>
              {HISTORY_GROUPS.map(([kind, title]) => {
                const rows = history.get(kind);
                if (!rows?.length) return null;
                const total = Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
                const sorted = [...rows].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
                return (
                  <details key={kind}>
                    <summary className="ks-slot ks-disclosure">
                      <span className="ks-slot-main"><b>{tr(title)}</b><span className="ks-muted">{rows.length} {trn(rows.length, ['запись', 'записи', 'записей'], ['entry', 'entries'])}</span></span>
                      <Pill tone="neutral">{gel(total)}</Pill>
                    </summary>
                    {sorted.map(renderHistoryRow)}
                  </details>
                );
              })}
            </div>
          ) : (
            <p className="muted">{tr('Платежей пока нет.')}</p>
          )}
          {historicalRows.length > 0 && (
            <details>
              <summary className="ks-slot ks-disclosure">
                <b className="ks-slot-main">{tr('Исторические отметки')}</b>
              </summary>
              <p className="muted">{tr('Отмечены как оплаченные раньше. Эти суммы не входят в подтвержденные оплаты.')}</p>
              {historicalRows.map(row => (
                <div className="ks-slot" key={row.key}>
                  <div className="ks-slot-main" style={{ minWidth: 0, wordBreak: 'normal', overflowWrap: 'anywhere' }}>
                    <div>{row.title}{row.date ? ` · ${fmt(row.date)}` : ''}</div>
                    <div className="muted">{tr('Старая отметка')} · {gel(row.amount)}</div>
                  </div>
                </div>
              ))}
            </details>
          )}
        </section>
        );
      })}
        </>
      )}
      <p className="muted note">{tr('Показаны внесенные суммы по месяцам. Если что-то не сходится, напишите администратору клуба.')}</p>
    </main>
  );
}
