// Shapes used by the monthly subscription screen and player card. No UI or data loading.
export type ClosureKind = 'discount' | 'forgiven' | 'paid_elsewhere';

export interface MonthlyPlayer { id: string; full_name: string }
export interface MonthlyPrice { group_id: string | null; amount: number; valid_from: string; valid_to: string | null }
export interface MonthlySubscription { player_id: string; discount: boolean; written_off: boolean; closed_kind?: ClosureKind | null; closed_reason?: string | null }

/** Цена абонемента на месяц: своя цена группы важнее общей, берется последняя из действующих (как tariff_for в базе). */
export function tariffFor(prices: readonly MonthlyPrice[], group: string, month: string): number | null {
  const ok = prices.filter(p => p.valid_from <= month && (!p.valid_to || p.valid_to >= month) && (p.group_id === group || p.group_id === null));
  ok.sort((a, b) => Number(b.group_id !== null) - Number(a.group_id !== null) || b.valid_from.localeCompare(a.valid_from));
  return ok[0] ? Number(ok[0].amount) : null;
}

/** За месяц внесена вся цена: отметка «Скидка» тогда не нужна. */
export const paidInFull = (got: number, tariff: number | null) => tariff !== null && tariff > 0 && got >= tariff;
