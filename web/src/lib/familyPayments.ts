export interface Debt { player_id: string; month: string; tariff: number; paid: number; debt: number }
// match, event, club_event: с 0292 (взносы матчей и событий, мероприятия клуба), подписи как в «Все долги»
export interface Due { player_id: string; kind: 'eq' | 'ind' | 'extra' | 'visit' | 'own_visit' | 'camp' | 'match' | 'event' | 'club_event'; title: string; on_date: string | null; due: number; paid: number; debt: number; confirmed_paid?: number | null; historical_paid?: number | null; waived?: number | null }
const TYPES_WITH_PAYMENT_STATUS = new Set<Due['kind']>(['ind', 'extra', 'visit', 'own_visit', 'match', 'event']);
export const confirmedPaid = (d: Due) => TYPES_WITH_PAYMENT_STATUS.has(d.kind) ? Number(d.confirmed_paid ?? 0) : d.paid;
export const historicalPaid = (d: Due) => Number(d.historical_paid ?? 0);
/** Закрыто без оплаты (#723, 0351): не деньги и не долг; до миграции колонки нет. */
export const waivedSum = (d: Due) => Number(d.waived ?? 0);

function byPlayer<T extends { player_id: string }>(rows: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.player_id);
    if (group) group.push(row);
    else groups.set(row.player_id, [row]);
  }
  return groups;
}

// Group the current snapshot only. An empty bucket never confirms a zero balance.
export function familyPayments(debts: readonly Debt[], dues: readonly Due[]) {
  const subscriptions = byPlayer(debts);
  const charges = byPlayer(dues);
  return (id: string) => summarize(subscriptions.get(id) ?? [], charges.get(id) ?? []);
}

function summarize(debts: Debt[], dues: Due[]) {
  const outstanding = dues.filter(d => d.debt > 0);
  const hasDebt = debts.length > 0 || outstanding.length > 0;
  const total = debts.reduce((sum, d) => sum + d.debt, 0) + dues.reduce((sum, d) => sum + d.debt, 0);
  // визиты за плату по месяцам занятия: число, начислено, внесено (parent_dues вида own_visit)
  const byMonth = new Map<string, { n: number; due: number; confirmed: number; historical: number; debt: number; waived: number }>();
  for (const d of dues) {
    if (d.kind !== 'own_visit' || !d.on_date) continue;
    const m = d.on_date.slice(0, 7) + '-01';
    const cur = byMonth.get(m) ?? { n: 0, due: 0, confirmed: 0, historical: 0, debt: 0, waived: 0 };
    byMonth.set(m, { n: cur.n + 1, due: cur.due + d.due, confirmed: cur.confirmed + confirmedPaid(d), historical: cur.historical + historicalPaid(d), debt: cur.debt + d.debt, waived: cur.waived + waivedSum(d) });
  }
  const visitMonths = [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const otherDues = dues.filter(d => d.kind !== 'own_visit');
  const confirmed = otherDues.filter(d => confirmedPaid(d) > 0);
  const waivedDues = otherDues.filter(d => waivedSum(d) > 0);
  return { debts, outstanding, total, hasDebt, visitMonths, otherDues, confirmed, waivedDues };
}
