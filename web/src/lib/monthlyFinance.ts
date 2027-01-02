// Shapes used by the monthly subscription screen and player card. No UI or data loading.
export type ClosureKind = 'discount' | 'forgiven' | 'paid_elsewhere';

export interface MonthlyPlayer { id: string; full_name: string }
export interface MonthlyPrice { group_id: string | null; amount: number; valid_from: string; valid_to: string | null }
export interface MonthlySubscription { player_id: string; discount: boolean; written_off: boolean; closed_kind?: ClosureKind | null; closed_reason?: string | null }

/** One pass per roster snapshot. Equal start dates keep the first row, like tariffFor. */
export function monthlyTariffs(prices: readonly MonthlyPrice[], month: string) {
  const latest = new Map<string | null, MonthlyPrice>();
  for (const price of prices) {
    if (price.valid_from > month || (price.valid_to && price.valid_to < month)) continue;
    const prev = latest.get(price.group_id);
    if (!prev || price.valid_from > prev.valid_from) latest.set(price.group_id, price);
  }
  return (group: string) => {
    const row = latest.get(group) ?? latest.get(null);
    return row ? Number(row.amount) : null;
  };
}

/** Цена абонемента на месяц: своя цена группы важнее общей, берется последняя из действующих (как tariff_for в базе). */
export function tariffFor(prices: readonly MonthlyPrice[], group: string, month: string): number | null {
  const ok = prices.filter(p => p.valid_from <= month && (!p.valid_to || p.valid_to >= month) && (p.group_id === group || p.group_id === null));
  ok.sort((a, b) => Number(b.group_id !== null) - Number(a.group_id !== null) || b.valid_from.localeCompare(a.valid_from));
  return ok[0] ? Number(ok[0].amount) : null;
}

/** За месяц внесена вся цена: отметка «Скидка» тогда не нужна. */
export const paidInFull = (got: number, tariff: number | null) => tariff !== null && tariff > 0 && got >= tariff;
